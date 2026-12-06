import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, Module, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentAccount, hasRole, SessionGuard, type Account } from '../auth/session.guard';
import { CatalogQuery } from '../catalog/catalog';
import { Database } from '../core/database';
import { activity, closePendingApplications, day, ensureTransition, idParam, lockOpportunity, must, notify, visibleOpportunity, type Tx } from '../core/domain';
import { Prisma, type Opportunity } from '../generated/prisma/client';
import { OpportunityDto, RenewDto, type OpportunityInput } from './opportunity.dto';
import { prepareOpportunity, validateDeadline } from './opportunity.rules';

const publicFields = {
  id: true, title: true, description: true, type: true, contractType: true, requirements: true, schedule: true,
  benefits: true, payMin: true, payMax: true, payUnit: true, payDisclosure: true, positions: true,
  startAt: true, endAt: true, expiresAt: true, publishedAt: true, status: true, updatedAt: true,
  sourceName: true, sourcePublishedAt: true, sourceUrl: true, applicationChannel: true,
  category: { select: { id: true, name: true } }, neighborhood: { select: { id: true, name: true, locality: true } },
  author: { select: { contractor: { select: { publicName: true } } } },
} satisfies Prisma.OpportunitySelect;

@Injectable()
export class OpportunitiesService {
  constructor(private readonly db: Database) {}

  async list(q: CatalogQuery) {
    const filters = [
      Prisma.sql`o.status = 'PUBLISHED' AND o."expiresAt" > now() AND u.status = 'ACTIVE'`,
    ];
    if (q.type) filters.push(Prisma.sql`o.type = ${q.type}::"OpportunityType"`);
    if (q.categoryId) filters.push(Prisma.sql`o."categoryId" = ${q.categoryId}::uuid`);
    if (q.neighborhoodId) filters.push(Prisma.sql`o."neighborhoodId" = ${q.neighborhoodId}::uuid`);
    if (q.since) filters.push(Prisma.sql`o."publishedAt" >= ${q.since}`);
    if (q.deadline) filters.push(Prisma.sql`o."expiresAt" <= ${q.deadline}`);
    if (q.availability) filters.push(Prisma.sql`unaccent(coalesce(o.schedule, '')) ILIKE '%' || unaccent(${q.availability}) || '%'`);
    if (q.payUnit) filters.push(Prisma.sql`o."payUnit" = ${q.payUnit}::"PayUnit"`);
    if (q.payMin) filters.push(Prisma.sql`o."payMax" >= ${q.payMin}::numeric`);
    if (q.payMax) filters.push(Prisma.sql`o."payMin" <= ${q.payMax}::numeric`);
    const search = q.q ? Prisma.sql`websearch_to_tsquery('portuguese', unaccent(${q.q}))` : null;
    if (search) filters.push(Prisma.sql`o."searchVector" @@ ${search}`);
    const order = q.sort === 'deadline' ? Prisma.sql`o."expiresAt" ASC, o.id`
      : q.sort === 'relevance' && search ? Prisma.sql`ts_rank(o."searchVector", ${search}) DESC, o."publishedAt" DESC, o.id`
        : Prisma.sql`o."publishedAt" DESC, o.id`;
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT o.id FROM "Opportunity" o JOIN "User" u ON u.id = o."authorId"
      WHERE ${Prisma.join(filters, ' AND ')} ORDER BY ${order}
      LIMIT ${q.limit + 1} OFFSET ${(q.page - 1) * q.limit}
    `;
    const ids = rows.slice(0, q.limit).map(({ id }) => id);
    const items = await this.db.opportunity.findMany({
      where: { id: { in: ids }, status: 'PUBLISHED', author: { status: 'ACTIVE' }, expiresAt: { gt: new Date() } }, select: publicFields,
    });
    const byId = new Map(items.map((item) => [item.id, item]));
    return { items: ids.flatMap((id) => byId.get(id) ?? []), page: q.page, hasNext: rows.length > q.limit };
  }

  async detail(id: string) {
    const row = must(await this.db.opportunity.findFirst({
      where: { id, status: { in: visibleOpportunity }, publishedAt: { not: null }, author: { status: 'ACTIVE' } }, select: publicFields,
    }));
    if (row.status === 'PUBLISHED' && row.expiresAt <= new Date()) row.status = 'EXPIRED';
    if (row.status !== 'PUBLISHED') row.sourceUrl = null;
    return row;
  }

  own(userId: string) {
    return this.db.opportunity.findMany({
      where: { authorId: userId }, include: {
        category: true, neighborhood: true, _count: { select: { applications: true } },
        moderation: { orderBy: { createdAt: 'desc' }, take: 1, select: { action: true, reason: true } },
      }, orderBy: { updatedAt: 'desc' },
    });
  }

  async ownOne(userId: string, id: string) {
    return must(await this.db.opportunity.findFirst({ where: { id, authorId: userId } }));
  }

  private async authorize(tx: Tx, account: Account, input: OpportunityInput) {
    const profile = await tx.contractorProfile.findUnique({ where: { userId: account.id } });
    if (!profile || !hasRole(account, 'INDIVIDUAL', 'BUSINESS')) throw new ForbiddenException('Configure seu perfil de contratante primeiro.');
    if (input.type === 'JOB' && profile.type !== 'BUSINESS') {
      throw new ForbiddenException('Vagas exigem perfil empresarial. Pessoas físicas podem publicar bicos.');
    }
    const category = await tx.category.findFirst({ where: { id: input.categoryId, active: true } });
    const neighborhood = await tx.neighborhood.findFirst({ where: { id: input.neighborhoodId, active: true } });
    if (!category || !neighborhood) throw new BadRequestException('Selecione categoria e bairro ativos.');
  }

  async create(account: Account, input: OpportunityInput) {
    const data = prepareOpportunity(input, new Date());
    return this.db.$transaction(async (tx) => {
      await this.authorize(tx, account, input);
      const row = await tx.opportunity.create({ data: { ...data, authorId: account.id } });
      await activity(tx, account.id);
      return row;
    });
  }

  async edit(account: Account, id: string, input: OpportunityInput) {
    const data = prepareOpportunity(input, new Date());
    return this.db.$transaction(async (tx) => {
      const row = await lockOpportunity(tx, id);
      if (row.authorId !== account.id) throw new NotFoundException();
      ensureTransition(['DRAFT', 'REJECTED', 'PUBLISHED', 'PENDING_REVIEW', 'EXPIRED'].includes(row.status));
      await this.authorize(tx, account, input);
      const hasApplications = await tx.application.count({ where: { opportunityId: id } });
      ensureTransition(!hasApplications || (data.type === row.type && data.applicationChannel === row.applicationChannel),
        'A modalidade e o canal são definitivos após a primeira candidatura.');
      const status = row.publishedAt || row.status === 'PENDING_REVIEW' ? 'PENDING_REVIEW' : 'DRAFT';
      await activity(tx, account.id);
      return tx.opportunity.update({ where: { id }, data: {
        ...data, status, submittedAt: status === 'PENDING_REVIEW' ? new Date() : null, remindedAt: null,
      } });
    });
  }

  async change(account: Account, id: string, action: 'submit' | 'close' | 'renew', date?: Date) {
    return this.db.$transaction(async (tx) => {
      const row = await lockOpportunity(tx, id);
      if (row.authorId !== account.id) throw new NotFoundException();
      const now = new Date();
      let data: Prisma.OpportunityUpdateInput;
      if (action === 'submit') {
        ensureTransition(row.status === 'DRAFT', 'Ajuste o anúncio antes de enviar para revisão.');
        validateDeadline(row, now);
        data = { status: 'PENDING_REVIEW', submittedAt: now };
      } else if (action === 'renew' && date) {
        ensureTransition(row.status === 'PUBLISHED' || row.status === 'EXPIRED');
        validateDeadline({ ...row, expiresAt: date }, now);
        data = { status: 'PUBLISHED', expiresAt: date, remindedAt: null };
      } else {
        ensureTransition(row.status === 'PUBLISHED' && row.expiresAt > now);
        data = { status: 'CLOSED' };
        await closePendingApplications(tx, id);
      }
      await activity(tx, account.id);
      return tx.opportunity.update({ where: { id }, data });
    });
  }
}

export async function announcePublication(tx: Tx, row: Opportunity) {
  const subscribers = await tx.categoryAlert.findMany({
    where: { categoryId: row.categoryId, userId: { not: row.authorId }, user: { status: 'ACTIVE' } }, select: { userId: true },
  });
  await tx.notification.createMany({ data: subscribers.map(({ userId }) => ({
    userId, type: 'CATEGORY_ALERT', title: 'Nova oportunidade na categoria que você acompanha.',
    path: '/oportunidades/' + row.id, entityId: row.id,
  })) });
}

@Injectable()
export class OpportunityJobs {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  constructor(private readonly db: Database) {}

  onModuleInit() {
    void this.run();
    this.timer = setInterval(() => void this.run(), 60_000);
  }
  onModuleDestroy() { clearInterval(this.timer); }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date();
      const rows = await this.db.opportunity.findMany({
        where: { status: 'PUBLISHED', OR: [
          { expiresAt: { lte: now } }, { expiresAt: { lte: new Date(now.getTime() + day) }, remindedAt: null },
        ] }, take: 250, orderBy: { expiresAt: 'asc' }, select: { id: true },
      });
      for (const { id } of rows) {
        await this.db.$transaction(async (tx) => {
          const row = await lockOpportunity(tx, id);
          if (row.status !== 'PUBLISHED') return;
          if (row.expiresAt <= now) {
            await tx.opportunity.update({ where: { id }, data: { status: 'EXPIRED' } });
            await closePendingApplications(tx, id);
          } else if (!row.remindedAt && row.expiresAt.getTime() <= now.getTime() + day) {
            await tx.opportunity.update({ where: { id }, data: { remindedAt: now } });
            await notify(tx, row.authorId, 'DEADLINE', 'Sua oportunidade vence nas próximas 24 horas.', '/painel/oportunidades', id);
          }
        });
      }
    } catch {
      new Logger(OpportunityJobs.name).error('Falha na rotina de expiração. A próxima execução tentará novamente.');
    } finally { this.running = false; }
  }
}

@ApiTags('Oportunidades')
@Controller()
class OpportunitiesController {
  constructor(private readonly service: OpportunitiesService) {}

  @Get('opportunities')
  list(@Query() query: CatalogQuery) { return this.service.list(query); }

  @Get('opportunities/:id')
  detail(@Param('id', idParam) id: string) { return this.service.detail(id); }

  @Get('me/opportunities')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  own(@CurrentAccount() account: Account) { return this.service.own(account.id); }

  @Get('me/opportunities/:id')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  ownOne(@CurrentAccount() account: Account, @Param('id', idParam) id: string) { return this.service.ownOne(account.id, id); }

  @Post('opportunities')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  create(@CurrentAccount() account: Account, @Body() input: OpportunityDto) { return this.service.create(account, input); }

  @Patch('opportunities/:id')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  edit(@CurrentAccount() account: Account, @Param('id', idParam) id: string, @Body() input: OpportunityDto) { return this.service.edit(account, id, input); }

  @Post('opportunities/:id/submit')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  submit(@CurrentAccount() account: Account, @Param('id', idParam) id: string) { return this.service.change(account, id, 'submit'); }

  @Post('opportunities/:id/close')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  close(@CurrentAccount() account: Account, @Param('id', idParam) id: string) { return this.service.change(account, id, 'close'); }

  @Post('opportunities/:id/renew')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  renew(@CurrentAccount() account: Account, @Param('id', idParam) id: string, @Body() input: RenewDto) {
    return this.service.change(account, id, 'renew', input.expiresAt);
  }
}

@Module({ controllers: [OpportunitiesController], providers: [OpportunitiesService, OpportunityJobs] })
export class OpportunitiesModule {}



