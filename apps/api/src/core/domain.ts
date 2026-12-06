import { ConflictException, NotFoundException, ParseUUIDPipe } from '@nestjs/common';
import { Prisma, type ApplicationStatus, type PublicationStatus } from '../generated/prisma/client';

export const idParam = new ParseUUIDPipe();
export type Tx = Prisma.TransactionClient;
export const pendingApplications: ApplicationStatus[] = ['SUBMITTED', 'IN_REVIEW', 'CONTACT_REQUESTED'];
export const visibleOpportunity: PublicationStatus[] = ['PUBLISHED', 'CLOSED', 'EXPIRED'];
export const day = 86_400_000;
export const phonePattern = /^55[1-9][0-9][2-9][0-9]{7,8}$/;
export const opportunityPath = (id: string) => '/oportunidades/' + id;
export const providerPath = (id: string) => '/profissionais/' + id;
export const brazilDay = () => new Date(new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Campo_Grande', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date()) + 'T00:00:00Z');

export async function activity(tx: Tx, userId: string) {
  const date = brazilDay();
  await tx.activity.createMany({ data: { userId, day: date }, skipDuplicates: true });
}

export async function notify(tx: Tx, userId: string, type: string, title: string, path: string, entityId?: string) {
  await tx.notification.create({ data: { userId, type, title, path, entityId } });
}

export async function audit(tx: Tx, actorId: string, action: string, entityType: string, entityId: string) {
  await tx.auditLog.create({ data: { actorId, action, entityType, entityId } });
}

export async function lockOpportunity(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Opportunity" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const row = await tx.opportunity.findUnique({ where: { id } });
  if (!row) throw new NotFoundException('Oportunidade não encontrada.');
  return row;
}

export async function lockProvider(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "ProviderProfile" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const row = await tx.providerProfile.findUnique({ where: { id } });
  if (!row) throw new NotFoundException('Perfil não encontrado.');
  return row;
}

export function must<T>(value: T | null | undefined, message = 'Recurso não encontrado.'): T {
  if (value == null) throw new NotFoundException(message);
  return value;
}

export function ensureTransition(ok: boolean, message = 'A situação atual não permite essa ação.') {
  if (!ok) throw new ConflictException(message);
}

export async function closePendingApplications(tx: Tx, opportunityId: string) {
  const pending = await tx.application.findMany({
    where: { opportunityId, status: { in: pendingApplications } }, select: { id: true, workerId: true },
  });
  await tx.application.updateMany({
    where: { id: { in: pending.map(({ id }) => id) } }, data: { status: 'CLOSED_WITHOUT_DECISION' },
  });
  await tx.notification.createMany({ data: pending.map(({ id, workerId }) => ({
    userId: workerId, type: 'APPLICATION_CLOSED', title: 'A oportunidade foi encerrada.',
    path: '/painel/candidaturas', entityId: id,
  })) });
}

