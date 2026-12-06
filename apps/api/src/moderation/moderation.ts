import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, Roles, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, audit, closePendingApplications, ensureTransition, idParam, lockOpportunity, lockProvider, must, notify } from '../core/domain';
import { text, uuid } from '../core/http';
import type { PublicationStatus } from '../generated/prisma/client';
import { ReviewRequestDto } from '../opportunities/opportunity.dto';
import { announcePublication } from '../opportunities/opportunities';

const target = z.discriminatedUnion('type', [
  z.object({ type: z.literal('OPPORTUNITY'), id: uuid }), z.object({ type: z.literal('PROVIDER'), id: uuid }),
]);
class ReportDto extends createZodDto(z.strictObject({
  target, reason: z.enum(['FRAUD', 'FEE', 'DISCRIMINATION', 'ABUSE', 'CLOSED', 'INCORRECT', 'OTHER']),
  description: text(10, 2000), evidenceId: uuid.optional(),
})) {}
class DecisionDto extends createZodDto(z.strictObject({
  target, action: z.enum(['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'SUSPEND', 'RESTORE']), reason: text(5, 1200),
})) {}
class ResolveDto extends createZodDto(z.strictObject({
  status: z.enum(['RESOLVED', 'DISMISSED']), reason: text(5, 1200),
})) {}
const statuses = {
  APPROVE: { from: ['PENDING_REVIEW'], to: 'PUBLISHED' },
  REJECT: { from: ['PENDING_REVIEW'], to: 'REJECTED' },
  REQUEST_CHANGES: { from: ['PENDING_REVIEW'], to: 'REJECTED' },
  SUSPEND: { from: ['PUBLISHED', 'PENDING_REVIEW', 'CLOSED', 'EXPIRED'], to: 'SUSPENDED' },
  RESTORE: { from: ['SUSPENDED'], to: 'PUBLISHED' },
} satisfies Record<string, { from: PublicationStatus[]; to: PublicationStatus }>;
const desc = { createdAt: 'desc' } as const;
const selectTarget = ({ id, type }: z.infer<typeof target>) => type === 'OPPORTUNITY' ? { opportunityId: id } : { providerId: id };

@Injectable()
class ModerationService {
  constructor(private readonly db: Database) {}

  report(user: Account, input: ReportDto) {
    return this.db.$transaction(async (tx) => {
      const ids = selectTarget(input.target);
      if (ids.opportunityId) {
        must(await tx.opportunity.findFirst({ where: {
          id: ids.opportunityId, status: { in: ['PUBLISHED', 'EXPIRED', 'CLOSED'] }, publishedAt: { not: null },
          author: { status: 'ACTIVE' },
        } }));
      } else {
        must(await tx.providerProfile.findFirst({ where: { id: ids.providerId, status: 'PUBLISHED', user: { status: 'ACTIVE' } } }));
      }
      const report = await tx.report.create({ data: { ...ids, reporterId: user.id, reason: input.reason, description: input.description } });
      if (input.evidenceId) {
        const attached = await tx.media.updateMany({ where: {
          id: input.evidenceId, ownerId: user.id, purpose: 'EVIDENCE', reportId: null, status: 'READY',
        }, data: { reportId: report.id } });
        if (!attached.count) throw new BadRequestException('Evidência inválida ou indisponível.');
      }
      await activity(tx, user.id);
      return { id: report.id, status: report.status };
    });
  }

  async queue() {
    const status = { in: ['PENDING_REVIEW', 'SUSPENDED'] as PublicationStatus[] };
    const [opportunities, providers] = await Promise.all([
      this.db.opportunity.findMany({ where: { status, author: { status: 'ACTIVE' } }, orderBy: { submittedAt: 'asc' },
        include: { category: true, neighborhood: true, moderation: { orderBy: desc, take: 1, select: { action: true, reason: true } } } }),
      this.db.providerProfile.findMany({ where: { status, user: { status: 'ACTIVE' } }, orderBy: { submittedAt: 'asc' }, select: {
        id: true, displayName: true, bio: true, availability: true, qualifications: true, indicativePrice: true, status: true,
        publicContactOptIn: true, media: { where: { status: 'READY' }, select: { id: true } },
        moderation: { orderBy: desc, take: 1, select: { action: true, reason: true } },
      } }),
    ]);
    return { opportunities, providers };
  }

  decide(actor: Account, input: DecisionDto) {
    return this.db.$transaction(async (tx) => {
      const { action, reason, target: item } = input;
      const decision: { from: PublicationStatus[]; to: PublicationStatus } = statuses[action];
      const now = new Date();
      let ownerId: string;
      let status = decision.to;
      if (item.type === 'OPPORTUNITY') {
        const row = await lockOpportunity(tx, item.id);
        ownerId = row.authorId;
        ensureTransition(decision.from.includes(row.status));
        if (status === 'PUBLISHED') {
          if (action === 'APPROVE') ensureTransition(row.expiresAt > now, 'O prazo venceu. Solicite ajuste ao responsável.');
          if (action === 'RESTORE') {
            const last = await tx.moderationAction.findFirst({
              where: { opportunityId: row.id, action: { startsWith: 'SUSPEND_' } }, orderBy: desc,
            });
            if (last?.action === 'SUSPEND_PENDING_REVIEW') status = row.expiresAt > now ? 'PENDING_REVIEW' : 'REJECTED';
            else if (last?.action === 'SUSPEND_CLOSED') status = 'CLOSED';
            else if (last?.action === 'SUSPEND_EXPIRED') status = 'EXPIRED';
            else if (row.expiresAt <= now) {
              status = row.publishedAt ? 'EXPIRED' : 'REJECTED';
              if (row.publishedAt) {
                await closePendingApplications(tx, row.id);
              }
            }
          }
        }
        const updated = await tx.opportunity.update({ where: { id: item.id }, data: {
          status, publishedAt: status === 'PUBLISHED' ? row.publishedAt ?? now : row.publishedAt,
        } });
        if (status === 'PUBLISHED' && !row.publishedAt) await announcePublication(tx, updated);
        await tx.moderationAction.create({ data: {
          ...selectTarget(item), actorId: actor.id, action: action === 'SUSPEND' ? 'SUSPEND_' + row.status : action, reason,
        } });
      } else {
        const row = await lockProvider(tx, item.id);
        ownerId = row.userId;
        ensureTransition(decision.from.includes(row.status));
        if (action === 'RESTORE') {
          const last = await tx.moderationAction.findFirst({ where: { providerId: row.id, action: { startsWith: 'SUSPEND_' } }, orderBy: desc });
          if (last?.action === 'SUSPEND_PENDING_REVIEW') status = 'PENDING_REVIEW';
        }
        await tx.providerProfile.update({ where: { id: item.id }, data: {
          status, publishedAt: status === 'PUBLISHED' ? row.publishedAt ?? now : row.publishedAt,
        } });
        await tx.moderationAction.create({ data: { ...selectTarget(item), actorId: actor.id, action: action === 'SUSPEND' ? 'SUSPEND_' + row.status : action, reason } });
      }
      await audit(tx, actor.id, action, item.type, item.id);
      await notify(tx, ownerId, 'REVIEW', 'A moderação atualizou a situação do seu conteúdo.',
        item.type === 'OPPORTUNITY' ? '/painel/oportunidades' : '/painel/perfil', item.id);
      return { id: item.id, status };
    });
  }

  appeal(user: Account, type: 'OPPORTUNITY' | 'PROVIDER', id: string, reason: string) {
    return this.db.$transaction(async (tx) => {
      const row = type === 'OPPORTUNITY' ? await lockOpportunity(tx, id) : await lockProvider(tx, id);
      if (('authorId' in row ? row.authorId : row.userId) !== user.id) throw new NotFoundException();
      ensureTransition(['REJECTED', 'SUSPENDED'].includes(row.status));
      const ids = selectTarget({ type, id });
      const last = await tx.moderationAction.findFirst({ where: ids, orderBy: desc });
      ensureTransition(last?.action !== 'APPEAL', 'Já existe uma solicitação de revisão em andamento.');
      await tx.moderationAction.create({ data: { ...ids, actorId: user.id, action: 'APPEAL', reason } });
      if (row.status === 'REJECTED') {
        const data = { status: 'PENDING_REVIEW' as const, submittedAt: new Date() };
        if (type === 'OPPORTUNITY') await tx.opportunity.update({ where: { id }, data });
        else await tx.providerProfile.update({ where: { id }, data });
      }
      return { message: 'Solicitação de revisão registrada.' };
    });
  }

  async reports() {
    const reports = await this.db.report.findMany({ orderBy: desc, include: {
      evidence: { where: { status: 'READY' }, select: { id: true } },
      opportunity: { select: { title: true, status: true } }, provider: { select: { displayName: true, status: true } },
    } });
    return reports.sort((a, b) => Number(b.status === 'OPEN') - Number(a.status === 'OPEN') ||
      Number(['FRAUD', 'FEE', 'ABUSE'].includes(b.reason)) - Number(['FRAUD', 'FEE', 'ABUSE'].includes(a.reason)));
  }

  resolve(actor: Account, id: string, input: ResolveDto) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.report.findUnique({ where: { id } }));
      const updated = await tx.report.updateMany({ where: { id, status: 'OPEN' },
        data: { status: input.status, resolution: input.reason } });
      ensureTransition(!!updated.count);
      await audit(tx, actor.id, input.status, 'REPORT', id);
      await notify(tx, row.reporterId, 'REPORT', 'A moderação analisou a sua denúncia.', '/painel/notificacoes', id);
      return { id, status: input.status };
    });
  }
}

@Controller()
@ApiTags('Denúncias e moderação')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class ModerationController {
  constructor(private readonly service: ModerationService) {}
  @Post('reports')
  report(@CurrentAccount() user: Account, @Body() data: ReportDto) { return this.service.report(user, data); }

  @Post('opportunities/:id/appeal')
  appealOpportunity(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: ReviewRequestDto) {
    return this.service.appeal(user, 'OPPORTUNITY', id, data.reason);
  }

  @Post('providers/:id/appeal')
  appealProvider(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: ReviewRequestDto) {
    return this.service.appeal(user, 'PROVIDER', id, data.reason);
  }

  @Get('admin/review-queue')
  @Roles('ADMIN', 'MODERATOR')
  queue() { return this.service.queue(); }

  @Post('admin/moderation-actions')
  @Roles('ADMIN', 'MODERATOR')
  decide(@CurrentAccount() actor: Account, @Body() data: DecisionDto) { return this.service.decide(actor, data); }

  @Get('admin/reports')
  @Roles('ADMIN', 'MODERATOR')
  reports() { return this.service.reports(); }

  @Patch('admin/reports/:id')
  @Roles('ADMIN', 'MODERATOR')
  resolve(@CurrentAccount() actor: Account, @Param('id', idParam) id: string, @Body() data: ResolveDto) {
    return this.service.resolve(actor, id, data);
  }
}

@Module({ controllers: [ModerationController], providers: [ModerationService] })
export class ModerationModule {}


