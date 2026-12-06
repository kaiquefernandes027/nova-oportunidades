import * as argon2 from 'argon2';
import { Database } from './database';
import { day } from './domain';
import { environment } from './env';
import { slug } from './http';
import type { Role } from '../generated/prisma/client';

const db = new Database();
const env = environment();
const demoPassword = 'NovaDemo2027!';
const categories = ['Comércio e atendimento', 'Construção e reparos', 'Eventos', 'Jardinagem', 'Limpeza', 'Logística', 'Educação'];
const neighborhoods = ['Centro', 'Vila Operária', 'Jardim Universitário', 'Jardim Alvorada', 'Vila Beatriz', 'Nova Casa Verde'];

async function account(email: string, displayName: string, roles: Role[], password = demoPassword) {
  const existing = await db.user.findUnique({ where: { email } });
  if (existing && !existing.verifiedAt) throw new Error('Verifique o endereço da conta antes de atribuir permissões.');
  const user = existing ?? await db.user.create({ data: {
    email, displayName, verifiedAt: new Date(), passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
  } });
  if (user.status !== 'ACTIVE') throw new Error('A conta de operação está inativa.');
  await db.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, role })), skipDuplicates: true });
  return user;
}

async function main() {
  const categoryRows = await Promise.all(categories.map((name) => db.category.upsert({
    where: { slug: slug(name) }, create: { name, slug: slug(name) }, update: {},
  })));
  const areaRows = await Promise.all(neighborhoods.map((name) => db.neighborhood.upsert({
    where: { name }, create: { name }, update: {},
  })));

  const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (adminEmail || adminPassword) {
    if (!adminEmail || !adminPassword || adminPassword.length < 14) throw new Error('Configure e-mail e senha forte (14+ caracteres) para a conta administrativa.');
    await account(adminEmail, 'Administração', ['WORKER', 'ADMIN'], adminPassword);
  }
  if (!env.DEMO_MODE) return;
  await account('admin@nova.example', 'Administração Demo', ['WORKER', 'ADMIN']);
  await account('moderador@nova.example', 'Moderação Demo', ['WORKER', 'MODERATOR']);
  const worker = await account('trabalhador@nova.example', 'Mariana Ferreira', ['WORKER']);
  const business = await account('empresa@nova.example', 'Fernando Lima', ['WORKER', 'BUSINESS']);
  const professional = await account('prestador@nova.example', 'Lúcia Amaral', ['WORKER', 'PROVIDER']);
  await db.workerProfile.upsert({ where: { userId: worker.id }, update: {}, create: {
    userId: worker.id, summary: 'Atendimento e organização de estoque.', experience: 'Experiência em comércio local.',
    availability: 'Segunda a sábado', privatePhone: '5567990000101',
  } });
  await db.contractorProfile.upsert({ where: { userId: business.id }, update: {},
    create: { userId: business.id, type: 'BUSINESS', publicName: 'Comércio da Praça (demonstração)' } });
  const now = new Date();
  await db.providerProfile.upsert({ where: { userId: professional.id }, update: {}, create: {
    userId: professional.id, displayName: 'Lúcia Amaral', bio: 'Limpeza residencial e organização de ambientes com atendimento agendado.',
    availability: 'Segunda a sábado, pela manhã', qualifications: 'Experiência autodeclarada em limpeza residencial.',
    indicativePrice: 'Diária a combinar', phone: '5567990000102', status: 'PUBLISHED', publishedAt: now,
    categories: { create: { categoryId: categoryRows[4].id } },
    areas: { create: [{ neighborhoodId: areaRows[0].id }, { neighborhoodId: areaRows[1].id }] },
  } });

  const entries = [
    { id: '90000000-0000-4000-8000-000000000001', title: 'Auxiliar de estoque', description: 'Organização e conferência de mercadorias, apoio ao inventário e preparação de pedidos no comércio local.',
      type: 'JOB', category: 5, area: 0, pay: '1800.00', payUnit: 'MONTH', contractType: 'Emprego CLT', schedule: 'Segunda a sexta, horário comercial' },
    { id: '90000000-0000-4000-8000-000000000002', title: 'Ajudante para mudança', description: 'Ajudar a carregar caixas e móveis leves em uma mudança residencial. As orientações são combinadas antes do serviço.',
      type: 'GIG', category: 5, area: 1, pay: '120.00', payUnit: 'DAY', schedule: 'Manhã' },
    { id: '90000000-0000-4000-8000-000000000003', title: 'Garçom para evento', description: 'Apoio no atendimento de convidados e organização de mesas em um evento comunitário no Centro.',
      type: 'GIG', category: 2, area: 0, pay: '150.00', payUnit: 'SERVICE', schedule: 'Fim de semana, à noite' },
    { id: '90000000-0000-4000-8000-000000000004', title: 'Atendente de loja', description: 'Atendimento ao público, reposição e organização da loja. Experiência com comércio será um diferencial.',
      type: 'JOB', category: 0, area: 2, pay: '1740.00', payUnit: 'MONTH', contractType: 'Emprego CLT', schedule: 'Horário comercial' },
    { id: '90000000-0000-4000-8000-000000000005', title: 'Jardinagem e poda leve', description: 'Cuidar do jardim e aparar arbustos pequenos. Os materiais básicos para o serviço serão fornecidos.',
      type: 'GIG', category: 3, area: 3, pay: '100.00', payUnit: 'SERVICE', schedule: 'Manhã' },
    { id: '90000000-0000-4000-8000-000000000006', title: 'Auxiliar de atendimento', description: 'Apoiar o balcão, orientar clientes e registrar pedidos em uma empresa de bairro.',
      type: 'JOB', category: 0, area: 4, pay: '1800.00', payUnit: 'MONTH', contractType: 'Emprego CLT', schedule: 'Turno da tarde' },
  ] as const;
  for (const [i, item] of entries.entries()) {
    const gig = item.type === 'GIG';
    const publishedAt = new Date(now.getTime() - i * 60_000);
    await db.opportunity.upsert({
      where: { id: item.id }, update: {}, create: {
        id: item.id, type: item.type, title: item.title, description: item.description, schedule: item.schedule,
        contractType: 'contractType' in item ? item.contractType : null, authorId: business.id,
        categoryId: categoryRows[item.category].id, neighborhoodId: areaRows[item.area].id, status: 'PUBLISHED',
        publishedAt, submittedAt: new Date(publishedAt.getTime() - 60 * 60_000),
        payDisclosure: 'FIXED', payMin: item.pay, payMax: item.pay, payUnit: item.payUnit,
        expiresAt: new Date(now.getTime() + (gig ? 5 : 14) * day),
        startAt: gig ? new Date(now.getTime() + 6 * day) : null,
        endAt: gig ? new Date(now.getTime() + 6 * day + 5 * 60 * 60_000) : null,
      },
    });
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}).finally(() => db.$disconnect());

