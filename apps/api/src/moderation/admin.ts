import { BadRequestException, Body, Controller, Get, Module, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, Roles, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { audit, ensureTransition, idParam, must, notify } from '../core/domain';
import { slug, text } from '../core/http';

class UserDto extends createZodDto(z.strictObject({
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(), moderator: z.boolean().optional(),
}).refine((data) => data.status !== undefined || data.moderator !== undefined)) {}
class CategoryDto extends createZodDto(z.strictObject({ name: text(2, 90), active: z.boolean().default(true) })) {}
class PrivacyDecisionDto extends createZodDto(z.strictObject({
  status: z.enum(['FULFILLED', 'DENIED']), resolution: text(10, 2000),
})) {}

@Controller('admin')
@ApiTags('Administração')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Roles('ADMIN')
class AdminController {
  constructor(private readonly db: Database) {}

  @Get('metrics')
  async metrics() {
    const rows = await this.db.$queryRaw<Array<{
      activeUsers: number; activeOpportunities: number; publishedProviders: number;
      applicationRate: number | null; firstInterestHours: number | null; budgetRequests: number; budgetAcceptance: number | null;
      declaredOutcomes: number; mutualOutcomes: number; moderationHours: number | null; reportRate: number | null; retention: number | null;
    }>>`
      WITH first_interest AS (
        SELECT o.id, min(a."createdAt") AS first, o."publishedAt" AS publication
        FROM "Opportunity" o LEFT JOIN "Application" a ON a."opportunityId" = o.id
        WHERE o."publishedAt" >= now() - interval '30 days' AND o."applicationChannel" = 'INTERNAL' GROUP BY o.id
      ), outcome_count AS (
        SELECT coalesce("applicationId", "serviceRequestId") AS key, count(*) FILTER (WHERE result) AS positive
        FROM "Outcome" GROUP BY coalesce("applicationId", "serviceRequestId")
      ), cohort AS (
        SELECT id, ("createdAt" AT TIME ZONE 'America/Campo_Grande')::date AS day FROM "User"
        WHERE "createdAt" < now() - interval '31 days' AND "createdAt" >= now() - interval '61 days'
      )
      SELECT
        (SELECT count(DISTINCT "userId")::int FROM "Activity" WHERE day >= (now() AT TIME ZONE 'America/Campo_Grande')::date - 6) AS "activeUsers",
        (SELECT count(*)::int FROM "Opportunity" o JOIN "User" u ON o."authorId" = u.id WHERE o.status = 'PUBLISHED' AND o."expiresAt" > now() AND u.status = 'ACTIVE') AS "activeOpportunities",
        (SELECT count(*)::int FROM "ProviderProfile" p JOIN "User" u ON p."userId" = u.id WHERE p.status = 'PUBLISHED' AND u.status = 'ACTIVE') AS "publishedProviders",
        (SELECT avg((first IS NOT NULL)::int)::float FROM first_interest) AS "applicationRate",
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first - publication)) / 3600) FROM first_interest WHERE first IS NOT NULL) AS "firstInterestHours",
        (SELECT count(*)::int FROM "ServiceRequest" WHERE "createdAt" >= now() - interval '30 days') AS "budgetRequests",
        (SELECT avg((status IN ('ACCEPTED', 'COMPLETED_REPORTED'))::int)::float FROM "ServiceRequest"
          WHERE status IN ('ACCEPTED', 'DECLINED', 'COMPLETED_REPORTED') AND "createdAt" >= now() - interval '30 days') AS "budgetAcceptance",
        (SELECT count(*)::int FROM outcome_count WHERE positive > 0) AS "declaredOutcomes",
        (SELECT count(*)::int FROM outcome_count WHERE positive > 1) AS "mutualOutcomes",
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY hours) FROM (
          SELECT extract(epoch FROM (m."createdAt" - s."submittedAt")) / 3600 AS hours
          FROM "ModerationAction" m JOIN "Opportunity" s ON m."opportunityId" = s.id
          WHERE m.action IN ('APPROVE', 'REJECT', 'REQUEST_CHANGES') AND m."createdAt" >= s."submittedAt"
            AND m."createdAt" >= now() - interval '30 days'
        ) review) AS "moderationHours",
        (SELECT avg((EXISTS (SELECT 1 FROM "Report" r WHERE r."opportunityId" = o.id))::int)::float
          FROM "Opportunity" o WHERE o."publishedAt" >= now() - interval '30 days') AS "reportRate",
        (SELECT avg((EXISTS (SELECT 1 FROM "Activity" a WHERE a."userId" = c.id AND a.day BETWEEN c.day + 24 AND c.day + 30))::int)::float FROM cohort c) AS retention
    `;
    return rows[0];
  }

  @Get('users')
  users() {
    return this.db.user.findMany({
      where: { status: { not: 'DELETED' } }, take: 200, orderBy: { createdAt: 'desc' },
      select: { id: true, displayName: true, email: true, status: true, roles: { select: { role: true } } },
    });
  }

  @Patch('users/:id')
  changeUser(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: UserDto) {
    if (id === user.id) throw new BadRequestException('Use outra conta administrativa para alterar suas permissões.');
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
      const record = must(await tx.user.findFirst({ where: { id, status: { not: 'DELETED' } }, include: { roles: true } }));
      ensureTransition(!record.roles.some((row) => row.role === 'ADMIN'), 'Contas administrativas são gerenciadas pela operação.');
      if (data.status) {
        await tx.user.update({ where: { id }, data: { status: data.status } });
        if (data.status === 'SUSPENDED') await tx.refreshSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await audit(tx, user.id, data.status, 'USER', id);
      }
      if (data.moderator !== undefined) {
        if (data.moderator) await tx.userRole.upsert({
          where: { userId_role: { userId: id, role: 'MODERATOR' } }, create: { userId: id, role: 'MODERATOR' }, update: {},
        });
        else await tx.userRole.deleteMany({ where: { userId: id, role: 'MODERATOR' } });
        await audit(tx, user.id, data.moderator ? 'GRANT_MODERATOR' : 'REVOKE_MODERATOR', 'USER', id);
      }
      return { id };
    });
  }

  @Get('categories')
  categories() { return this.db.category.findMany({ orderBy: { name: 'asc' } }); }

  @Post('categories')
  category(@CurrentAccount() user: Account, @Body() data: CategoryDto) {
    const key = slug(data.name);
    if (!key) throw new BadRequestException('Informe um nome válido.');
    return this.db.$transaction(async (tx) => {
      ensureTransition(!await tx.category.count({ where: { slug: key } }), 'Já existe uma categoria com esse nome.');
      const row = await tx.category.create({ data: { ...data, slug: key } });
      await audit(tx, user.id, 'CREATE', 'CATEGORY', row.id);
      return row;
    });
  }

  @Patch('categories/:id')
  changeCategory(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: CategoryDto) {
    const key = slug(data.name);
    if (!key) throw new BadRequestException('Informe um nome válido.');
    return this.db.$transaction(async (tx) => {
      must(await tx.category.findUnique({ where: { id } }));
      ensureTransition(!await tx.category.count({ where: { slug: key, id: { not: id } } }), 'Já existe uma categoria com esse nome.');
      const row = await tx.category.update({ where: { id }, data: { ...data, slug: key } });
      await audit(tx, user.id, 'UPDATE', 'CATEGORY', id);
      return row;
    });
  }

  @Get('audit')
  audit() {
    return this.db.auditLog.findMany({
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, actorId: true, action: true, entityType: true, entityId: true, createdAt: true },
    });
  }

  @Get('privacy-requests')
  privacy() {
    return this.db.privacyRequest.findMany({ orderBy: { createdAt: 'desc' }, include: {
      user: { select: { email: true, displayName: true } },
    } });
  }

  @Patch('privacy-requests/:id')
  decidePrivacy(@CurrentAccount() actor: Account, @Param('id', idParam) id: string, @Body() input: PrivacyDecisionDto) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.privacyRequest.findUnique({ where: { id } }));
      const updated = await tx.privacyRequest.updateMany({ where: { id, status: 'OPEN' }, data: input });
      ensureTransition(!!updated.count);
      if (row.type === 'DELETION' && input.status === 'FULFILLED') {
        if (row.userId === actor.id) throw new BadRequestException('Outra pessoa deve processar esta solicitação.');
        await tx.user.update({ where: { id: row.userId }, data: {
          status: 'DELETED', displayName: 'Conta excluída', email: row.userId + '@deleted.invalid', passwordHash: 'account-erased', verifiedAt: null,
        } });
        await tx.refreshSession.deleteMany({ where: { userId: row.userId } });
        await tx.emailVerification.deleteMany({ where: { userId: row.userId } });
        await tx.workerProfile.deleteMany({ where: { userId: row.userId } });
        await tx.contractorProfile.deleteMany({ where: { userId: row.userId } });
        await tx.providerProfile.updateMany({ where: { userId: row.userId },
          data: { status: 'DRAFT', phone: null, publicContactOptIn: false, displayName: 'Conta excluída', bio: '', qualifications: '', availability: '', indicativePrice: null } });
        await tx.application.updateMany({ where: { workerId: row.userId }, data: { introduction: '', shareContact: false } });
        await tx.serviceRequest.updateMany({ where: { requesterId: row.userId }, data: { requesterPhone: '', description: '' } });
        await tx.serviceRequest.updateMany({ where: { provider: { userId: row.userId } }, data: { acceptedPhone: null } });
        await tx.opportunity.updateMany({ where: { authorId: row.userId }, data: { status: 'SUSPENDED' } });
        await tx.favorite.deleteMany({ where: { userId: row.userId } });
        await tx.categoryAlert.deleteMany({ where: { userId: row.userId } });
        await tx.notification.deleteMany({ where: { userId: row.userId } });
        await tx.activity.deleteMany({ where: { userId: row.userId } });
        await tx.media.updateMany({ where: { ownerId: row.userId, purpose: 'PORTFOLIO', status: { in: ['READY', 'PENDING'] } }, data: { status: 'REMOVING' } });
      } else {
        await notify(tx, row.userId, 'PRIVACY', 'Sua solicitação de privacidade foi analisada.', '/privacidade', id);
      }
      await audit(tx, actor.id, input.status, 'PRIVACY_REQUEST', id);
      return { id };
    });
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}
