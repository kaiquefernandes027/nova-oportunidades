import { BadRequestException, Body, Controller, Get, Injectable, Module, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { CatalogQuery } from '../catalog/catalog';
import { Database } from '../core/database';
import { activity, ensureTransition, idParam, lockProvider, must, phonePattern } from '../core/domain';
import { text, uuid } from '../core/http';
import { Prisma } from '../generated/prisma/client';

export const phone = z.string().transform((value) => value.replace(/\D/g, '')).pipe(
  z.string().regex(phonePattern, 'Informe o telefone com código do país 55 e DDD.'));
class WorkerDto extends createZodDto(z.strictObject({
  summary: text(0, 1000), experience: text(0, 1800), availability: text(0, 160),
  privatePhone: phone.nullable().default(null),
})) {}
class ContractorDto extends createZodDto(z.strictObject({
  type: z.enum(['INDIVIDUAL', 'BUSINESS']), publicName: text(2, 120),
})) {}
class ProviderDto extends createZodDto(z.strictObject({
  displayName: text(2, 100), bio: text(20, 2500), availability: text(3, 180), qualifications: text(0, 1200),
  indicativePrice: text(1, 100).nullable().default(null), phone: phone.nullable().default(null),
  publicContactOptIn: z.boolean().default(false), categoryIds: z.array(uuid).min(1).max(10),
  neighborhoodIds: z.array(uuid).min(1).max(20),
})) {}

const publicFields = {
  id: true, displayName: true, bio: true, availability: true, qualifications: true, indicativePrice: true, publishedAt: true,
  phone: true, publicContactOptIn: true,
  categories: { select: { category: { select: { id: true, name: true } } } },
  areas: { select: { neighborhood: { select: { id: true, name: true } } } },
  media: { where: { status: 'READY', purpose: 'PORTFOLIO' }, select: { id: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ProviderProfileSelect;

type PublicRow = Prisma.ProviderProfileGetPayload<{ select: typeof publicFields }>;
const serialize = ({ phone: number, publicContactOptIn, ...item }: PublicRow) =>
  ({ ...item, publicPhone: publicContactOptIn ? number : null });

@Injectable()
class ProfilesService {
  constructor(private readonly db: Database) {}

  async mine(userId: string) {
    const [worker, contractor, provider] = await Promise.all([
      this.db.workerProfile.findUnique({ where: { userId } }),
      this.db.contractorProfile.findUnique({ where: { userId } }),
      this.db.providerProfile.findUnique({ where: { userId }, include: {
        categories: true, areas: true, media: { where: { status: 'READY' }, select: { id: true } },
        moderation: { orderBy: { createdAt: 'desc' }, take: 1, select: { action: true, reason: true } },
      } }),
    ]);
    return { worker, contractor, provider };
  }

  async saveWorker(userId: string, data: WorkerDto) {
    return this.db.$transaction(async (tx) => {
      await activity(tx, userId);
      return tx.workerProfile.upsert({ where: { userId }, create: { ...data, userId }, update: data });
    });
  }

  async saveContractor(userId: string, data: ContractorDto) {
    return this.db.$transaction(async (tx) => {
      await tx.userRole.upsert({
        where: { userId_role: { userId, role: data.type } }, create: { userId, role: data.type }, update: {},
      });
      await activity(tx, userId);
      return tx.contractorProfile.upsert({ where: { userId }, create: { ...data, userId }, update: data });
    });
  }

  async saveProvider(userId: string, input: ProviderDto) {
    const { categoryIds, neighborhoodIds, ...profile } = input;
    if (profile.publicContactOptIn && !profile.phone) throw new BadRequestException('Informe um telefone para publicar o WhatsApp.');
    const categories = [...new Set(categoryIds)];
    const areas = [...new Set(neighborhoodIds)];
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      const categoryCount = await tx.category.count({ where: { id: { in: categories }, active: true } });
      const areaCount = await tx.neighborhood.count({ where: { id: { in: areas }, active: true } });
      const existing = await tx.providerProfile.findUnique({ where: { userId }, select: { id: true } });
      if (categoryCount !== categories.length || areaCount !== areas.length) throw new BadRequestException('Selecione categorias e bairros ativos.');
      const current = existing && await lockProvider(tx, existing.id);
      ensureTransition(current?.status !== 'SUSPENDED', 'O perfil está suspenso e precisa de revisão.');
      const review = current?.status === 'PENDING_REVIEW' || current?.status === 'PUBLISHED';
      const profileFields = {
        ...profile, status: review ? 'PENDING_REVIEW' as const : 'DRAFT' as const, submittedAt: review ? new Date() : null,
        categories: { create: categories.map((categoryId) => ({ categoryId })) },
        areas: { create: areas.map((neighborhoodId) => ({ neighborhoodId })) },
      };
      const updated = await tx.providerProfile.upsert({
        where: { userId }, create: { userId, ...profileFields },
        update: { ...profileFields, categories: { deleteMany: {}, ...profileFields.categories }, areas: { deleteMany: {}, ...profileFields.areas } },
      });
      await tx.userRole.upsert({ where: { userId_role: { userId, role: 'PROVIDER' } }, create: { userId, role: 'PROVIDER' }, update: {} });
      await activity(tx, userId);
      return updated;
    });
  }

  async changeProvider(userId: string, publish: boolean) {
    return this.db.$transaction(async (tx) => {
      const current = must(await tx.providerProfile.findUnique({ where: { userId }, select: { id: true } }));
      const row = await lockProvider(tx, current.id);
      ensureTransition(publish ? row.status === 'DRAFT' : ['PUBLISHED', 'PENDING_REVIEW'].includes(row.status));
      await activity(tx, userId);
      return tx.providerProfile.update({
        where: { id: row.id }, data: { status: publish ? 'PENDING_REVIEW' : 'DRAFT', submittedAt: publish ? new Date() : null },
      });
    });
  }

  async list(q: CatalogQuery) {
    const filters = [Prisma.sql`p.status = 'PUBLISHED' AND u.status = 'ACTIVE'`];
    if (q.categoryId) filters.push(Prisma.sql`EXISTS (SELECT 1 FROM "ProviderCategory" c WHERE c."providerId" = p.id AND c."categoryId" = ${q.categoryId}::uuid)`);
    if (q.neighborhoodId) filters.push(Prisma.sql`EXISTS (SELECT 1 FROM "ProviderArea" a WHERE a."providerId" = p.id AND a."neighborhoodId" = ${q.neighborhoodId}::uuid)`);
    if (q.availability) filters.push(Prisma.sql`unaccent(p.availability) ILIKE '%' || unaccent(${q.availability}) || '%'`);
    if (q.since) filters.push(Prisma.sql`p."publishedAt" >= ${q.since}`);
    const search = q.q ? Prisma.sql`websearch_to_tsquery('portuguese', unaccent(${q.q}))` : null;
    if (search) filters.push(Prisma.sql`p."searchVector" @@ ${search}`);
    const order = q.sort === 'relevance' && search
      ? Prisma.sql`ts_rank(p."searchVector", ${search}) DESC, p."publishedAt" DESC, p.id` : Prisma.sql`p."publishedAt" DESC, p.id`;
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM "ProviderProfile" p JOIN "User" u ON p."userId" = u.id
      WHERE ${Prisma.join(filters, ' AND ')} ORDER BY ${order}
      LIMIT ${q.limit + 1} OFFSET ${(q.page - 1) * q.limit}
    `;
    const ids = rows.slice(0, q.limit).map(({ id }) => id);
    const items = await this.db.providerProfile.findMany({
      where: { id: { in: ids }, status: 'PUBLISHED', user: { status: 'ACTIVE' } }, select: publicFields,
    });
    const byId = new Map(items.map((item) => [item.id, serialize(item)]));
    return { items: ids.flatMap((id) => byId.get(id) ?? []), page: q.page, hasNext: rows.length > q.limit };
  }

  async detail(id: string) {
    return serialize(must(await this.db.providerProfile.findFirst({
      where: { id, status: 'PUBLISHED', user: { status: 'ACTIVE' } }, select: publicFields,
    })));
  }
}

@Controller()
@ApiTags('Perfis')
class ProfilesController {
  constructor(private readonly service: ProfilesService) {}
  @Get('providers')
  list(@Query() q: CatalogQuery) { return this.service.list(q); }
  @Get('providers/:id')
  detail(@Param('id', idParam) id: string) { return this.service.detail(id); }

  @Get('me/profiles')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  mine(@CurrentAccount() account: Account) { return this.service.mine(account.id); }

  @Get('me/worker-profile')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  async worker(@CurrentAccount() account: Account) { return (await this.service.mine(account.id)).worker; }

  @Put('me/worker-profile')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  saveWorker(@CurrentAccount() account: Account, @Body() data: WorkerDto) { return this.service.saveWorker(account.id, data); }

  @Put('me/contractor-profile')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  saveContractor(@CurrentAccount() account: Account, @Body() data: ContractorDto) { return this.service.saveContractor(account.id, data); }

  @Put('me/provider-profile')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  saveProvider(@CurrentAccount() account: Account, @Body() data: ProviderDto) { return this.service.saveProvider(account.id, data); }

  @Post('me/provider-profile/submit')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  submit(@CurrentAccount() account: Account) { return this.service.changeProvider(account.id, true); }

  @Post('me/provider-profile/deactivate')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  deactivate(@CurrentAccount() account: Account) { return this.service.changeProvider(account.id, false); }
}

@Module({ controllers: [ProfilesController], providers: [ProfilesService] })
export class ProfilesModule {}


