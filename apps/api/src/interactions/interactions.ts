import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto, ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { nullableDate } from '../catalog/catalog';
import { Database } from '../core/database';
import { activity, ensureTransition, idParam, lockOpportunity, lockProvider, must, notify } from '../core/domain';
import { text, uuid } from '../core/http';
import type { ApplicationStatus, Prisma } from '../generated/prisma/client';
import { phone } from '../profiles/profiles';

export const contractorTransitions: Partial<Record<ApplicationStatus, ApplicationStatus[]>> = {
  SUBMITTED: ['IN_REVIEW', 'CONTACT_REQUESTED', 'SELECTED', 'NOT_SELECTED'],
  IN_REVIEW: ['CONTACT_REQUESTED', 'SELECTED', 'NOT_SELECTED'],
  CONTACT_REQUESTED: ['SELECTED', 'NOT_SELECTED'],
};
const canWithdraw: ApplicationStatus[] = ['SUBMITTED', 'IN_REVIEW', 'CONTACT_REQUESTED', 'SELECTED'];
const contactStates: ApplicationStatus[] = ['CONTACT_REQUESTED', 'SELECTED'];

class ApplicationDto extends createZodDto(z.strictObject({
  introduction: text(10, 1200), shareContact: z.boolean().default(false),
})) {}
class ApplicationStatusDto extends createZodDto(z.strictObject({
  status: z.enum(['IN_REVIEW', 'CONTACT_REQUESTED', 'SELECTED', 'NOT_SELECTED', 'WITHDRAWN']),
})) {}
class RequestDto extends createZodDto(z.strictObject({
  description: text(15, 1600), neighborhoodId: uuid, preferredDate: nullableDate, phone,
})) {}
class RequestStatusDto extends createZodDto(z.strictObject({
  status: z.enum(['ACCEPTED', 'DECLINED', 'CANCELLED', 'COMPLETED_REPORTED']), phone: phone.optional(),
})) {}
const outcomeInput = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('APPLICATION'), applicationId: uuid, result: z.boolean() }),
  z.strictObject({ type: z.literal('SERVICE'), serviceRequestId: uuid, result: z.boolean() }),
]);
const OutcomeDto = createZodDto(outcomeInput);
type OutcomeInput = z.infer<typeof outcomeInput>;

const requestFields = {
  id: true, requesterId: true, providerId: true, status: true, description: true, preferredDate: true,
  requesterPhone: true, acceptedPhone: true, createdAt: true, updatedAt: true,
  neighborhood: { select: { name: true } }, requester: { select: { displayName: true, status: true } },
  provider: { select: { userId: true, displayName: true, status: true, user: { select: { status: true } } } },
} satisfies Prisma.ServiceRequestSelect;

@Injectable()
class InteractionService {
  constructor(private readonly db: Database) {}

  apply(account: Account, id: string, data: ApplicationDto) {
    return this.db.$transaction(async (tx) => {
      const row = await lockOpportunity(tx, id);
      if (row.authorId === account.id) throw new BadRequestException('Você é responsável por esta oportunidade.');
      ensureTransition(row.status === 'PUBLISHED' && row.expiresAt > new Date() && row.applicationChannel === 'INTERNAL',
        'Esta oportunidade não recebe mais candidaturas pelo portal.');
      const publisher = await tx.user.findUniqueOrThrow({ where: { id: row.authorId }, select: { status: true } });
      ensureTransition(publisher.status === 'ACTIVE');
      const existing = await tx.application.count({ where: { opportunityId: id, workerId: account.id } });
      ensureTransition(!existing, 'Você já se candidatou a esta oportunidade.');
      if (data.shareContact && !(await tx.workerProfile.findUnique({ where: { userId: account.id } }))?.privatePhone) {
        throw new BadRequestException('Cadastre seu telefone privado no perfil antes de autorizar o contato.');
      }
      const application = await tx.application.create({ data: { ...data, opportunityId: id, workerId: account.id } });
      await notify(tx, row.authorId, 'APPLICATION_NEW', 'Você recebeu uma nova candidatura.', '/painel/oportunidades/' + id + '/candidatos', application.id);
      await activity(tx, account.id);
      return application;
    });
  }

  async received(account: Account, id: string) {
    const opportunity = must(await this.db.opportunity.findFirst({
      where: { id, authorId: account.id }, select: { title: true, status: true, expiresAt: true },
    }));
    const items = await this.db.application.findMany({
      where: { opportunityId: id, worker: { status: 'ACTIVE' } }, orderBy: { createdAt: 'desc' },
      include: { worker: { select: { displayName: true, worker: { select: {
        privatePhone: true, summary: true, experience: true, availability: true,
      } } } }, outcomes: { where: { reporterId: account.id }, select: { result: true } } },
    });
    return { ...opportunity, items: items.map(({ worker, shareContact, ...item }) => {
      const { privatePhone, ...profile } = worker.worker ?? {};
      return { ...item, name: worker.displayName, profile,
        contact: shareContact && contactStates.includes(item.status) && opportunity.status !== 'SUSPENDED' ? privatePhone : null };
    }) };
  }

  own(account: Account) {
    return this.db.application.findMany({
      where: { workerId: account.id }, orderBy: { createdAt: 'desc' }, include: {
        opportunity: { select: { id: true, title: true, status: true, publishedAt: true } },
        outcomes: { where: { reporterId: account.id }, select: { result: true } },
      },
    });
  }

  async applicationStatus(account: Account, id: string, status: ApplicationStatus) {
    return this.db.$transaction(async (tx) => {
      const ref = must(await tx.application.findUnique({ where: { id }, select: { opportunityId: true } }));
      const row = await lockOpportunity(tx, ref.opportunityId);
      const app = must(await tx.application.findUnique({ where: { id } }));
      if (status === 'WITHDRAWN') {
        if (app.workerId !== account.id) throw new NotFoundException();
        ensureTransition(canWithdraw.includes(app.status));
        ensureTransition(!await tx.outcome.count({ where: { applicationId: id } }), 'Já existe um resultado declarado.');
      } else {
        if (row.authorId !== account.id) throw new NotFoundException();
        ensureTransition(row.status === 'PUBLISHED' && row.expiresAt > new Date());
        ensureTransition(contractorTransitions[app.status]?.includes(status) ?? false);
      }
      const target = status === 'WITHDRAWN' ? row.authorId : app.workerId;
      const url = status === 'WITHDRAWN' ? '/painel/oportunidades/' + row.id + '/candidatos' : '/painel/candidaturas';
      await notify(tx, target, 'APPLICATION_UPDATED', 'Uma candidatura teve o andamento atualizado.', url, id);
      await activity(tx, account.id);
      return tx.application.update({ where: { id }, data: { status } });
    });
  }

  request(account: Account, providerId: string, input: RequestDto) {
    return this.db.$transaction(async (tx) => {
      const provider = await lockProvider(tx, providerId);
      const owner = await tx.user.findUniqueOrThrow({ where: { id: provider.userId }, select: { status: true } });
      if (provider.status !== 'PUBLISHED' || owner.status !== 'ACTIVE') throw new NotFoundException();
      if (provider.userId === account.id) throw new BadRequestException('Escolha outro profissional.');
      const area = await tx.providerArea.findFirst({ where: {
        providerId, neighborhoodId: input.neighborhoodId, neighborhood: { active: true },
      } });
      if (!area) throw new BadRequestException('Escolha um bairro atendido pelo profissional.');
      const request = await tx.serviceRequest.create({ data: {
        description: input.description, neighborhoodId: input.neighborhoodId, preferredDate: input.preferredDate,
        requesterPhone: input.phone, requesterId: account.id, providerId,
      }, select: { id: true, status: true } });
      await notify(tx, provider.userId, 'REQUEST_NEW', 'Você recebeu uma solicitação de orçamento.', '/painel/solicitacoes', request.id);
      await activity(tx, account.id);
      return request;
    });
  }

  async requests(account: Account) {
    const items = await this.db.serviceRequest.findMany({
      where: { OR: [{ requesterId: account.id }, { provider: { userId: account.id } }] }, orderBy: { createdAt: 'desc' },
      select: { ...requestFields, outcomes: { where: { reporterId: account.id }, select: { result: true } } },
    });
    return items.map(({ requesterPhone, acceptedPhone, requester, provider, ...item }) => {
      const sent = account.id === item.requesterId;
      return { ...item, sent, requesterName: requester.displayName, providerName: provider.displayName,
        contact: ['ACCEPTED', 'COMPLETED_REPORTED'].includes(item.status) && requester.status === 'ACTIVE' && provider.user.status === 'ACTIVE' && provider.status !== 'SUSPENDED'
          ? (sent ? acceptedPhone : requesterPhone) : null };
    });
  }

  async requestStatus(account: Account, id: string, input: RequestStatusDto) {
    if (input.status === 'COMPLETED_REPORTED') return this.outcome(account, { type: 'SERVICE', serviceRequestId: id, result: true });
    return this.db.$transaction(async (tx) => {
      const ref = must(await tx.serviceRequest.findUnique({ where: { id }, select: { providerId: true } }));
      const provider = await lockProvider(tx, ref.providerId);
      const row = must(await tx.serviceRequest.findUnique({ where: { id }, select: requestFields }));
      const sent = account.id === row.requesterId;
      if (!sent && account.id !== provider.userId) throw new NotFoundException();
      const { status } = input;
      ensureTransition(sent ? status === 'CANCELLED' && ['PENDING', 'ACCEPTED'].includes(row.status)
        : ['ACCEPTED', 'DECLINED'].includes(status) && row.status === 'PENDING');
      if (status === 'ACCEPTED') {
        ensureTransition(provider.status === 'PUBLISHED' && row.requester.status === 'ACTIVE');
        if (!input.phone) throw new BadRequestException('Informe o WhatsApp autorizado para esta solicitação.');
      }
      await tx.serviceRequest.update({ where: { id }, data: { status, acceptedPhone: status === 'ACCEPTED' ? input.phone : null } });
      await notify(tx, sent ? provider.userId : row.requesterId, 'REQUEST_UPDATED', 'Uma solicitação de orçamento foi atualizada.', '/painel/solicitacoes', id);
      await activity(tx, account.id);
      return { id, status };
    });
  }

  outcome(account: Account, data: OutcomeInput) {
    return this.db.$transaction(async (tx) => {
      if (data.type === 'APPLICATION') {
        const ref = must(await tx.application.findUnique({ where: { id: data.applicationId } }));
        const row = await lockOpportunity(tx, ref.opportunityId);
        const item = must(await tx.application.findUnique({ where: { id: ref.id } }));
        if (![item.workerId, row.authorId].includes(account.id)) throw new NotFoundException();
        ensureTransition(item.status === 'SELECTED', 'O resultado é informado após a seleção.');
        await activity(tx, account.id);
        return tx.outcome.upsert({
          where: { applicationId_reporterId: { applicationId: item.id, reporterId: account.id } },
          create: { applicationId: item.id, opportunityId: row.id, reporterId: account.id, result: data.result },
          update: { result: data.result },
        });
      }
      const ref = must(await tx.serviceRequest.findUnique({ where: { id: data.serviceRequestId } }));
      const provider = await lockProvider(tx, ref.providerId);
      const item = must(await tx.serviceRequest.findUnique({ where: { id: ref.id } }));
      if (![item.requesterId, provider.userId].includes(account.id)) throw new NotFoundException();
      ensureTransition(['ACCEPTED', 'COMPLETED_REPORTED'].includes(item.status), 'O resultado é informado após o aceite.');
      const outcome = await tx.outcome.upsert({
        where: { serviceRequestId_reporterId: { serviceRequestId: item.id, reporterId: account.id } },
        create: { serviceRequestId: item.id, reporterId: account.id, result: data.result }, update: { result: data.result },
      });
      const positive = await tx.outcome.count({ where: { serviceRequestId: item.id, result: true } });
      await tx.serviceRequest.update({ where: { id: item.id }, data: { status: positive ? 'COMPLETED_REPORTED' : 'ACCEPTED' } });
      await activity(tx, account.id);
      return outcome;
    });
  }
}

@Controller()
@ApiTags('Candidaturas e orçamentos')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class InteractionController {
  constructor(private readonly service: InteractionService) {}
  @Post('opportunities/:id/applications')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  apply(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: ApplicationDto) { return this.service.apply(user, id, data); }

  @Get('opportunities/:id/applications')
  received(@CurrentAccount() user: Account, @Param('id', idParam) id: string) { return this.service.received(user, id); }

  @Get('me/applications')
  own(@CurrentAccount() user: Account) { return this.service.own(user); }

  @Patch('applications/:id/status')
  change(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: ApplicationStatusDto) {
    return this.service.applicationStatus(user, id, data.status);
  }

  @Post('providers/:id/requests')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  request(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: RequestDto) { return this.service.request(user, id, data); }

  @Get('me/service-requests')
  requests(@CurrentAccount() user: Account) { return this.service.requests(user); }

  @Patch('service-requests/:id/status')
  requestStatus(@CurrentAccount() user: Account, @Param('id', idParam) id: string, @Body() data: RequestStatusDto) {
    return this.service.requestStatus(user, id, data);
  }

  @Post('outcomes')
  @ApiBody({ type: OutcomeDto })
  outcome(@CurrentAccount() user: Account, @Body(new ZodValidationPipe(OutcomeDto)) data: OutcomeInput) { return this.service.outcome(user, data); }
}

@Module({ controllers: [InteractionController], providers: [InteractionService] })
export class InteractionsModule {}



