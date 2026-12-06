import { expect, request as connect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { totp } from '../apps/api/src/auth/staff-mfa';

const test = base.extend({
  request: async ({ baseURL }, use, testInfo) => {
    // O proxy do ambiente isolado permite que cada cenário tenha seu próprio limite por IP.
    const hash = createHash('sha256').update(testInfo.title).digest();
    const address = '198.18.' + hash[0] + '.' + Math.max(1, hash[1]);
    const client = await connect.newContext({ baseURL, extraHTTPHeaders: { 'X-Forwarded-For': address } });
    try { await use(client); }
    finally { await client.dispose(); }
  },
});

const key = 'NovaDemo2027!';
const apiPrefix = '/api/v1';
const api = (path: string) => apiPrefix + path;
const jobId = '90000000-0000-4000-8000-000000000001';

async function loginApi(request: APIRequestContext, name: string) {
  const res = await request.post(api('/auth/login'), { data: { email: name + '@nova.example', password: key } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return { Authorization: 'Bearer ' + (await res.json()).accessToken };
}
async function loginUi(page: Page, name: string) {
  await page.goto('/entrar');
  await page.getByLabel('E-mail', { exact: true }).fill(name + '@nova.example');
  await page.getByLabel('Senha', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/painel/);
}

test('busca pública funciona a 360 px, ignora acentos e permite navegação por teclado', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Trabalho e serviços perto de você.' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Pular para o conteúdo' })).toBeFocused();
  await page.getByRole('searchbox').fill('garcom');
  await page.getByRole('searchbox').press('Enter');
  await expect(page.getByRole('link', { name: 'Garçom para evento' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Auxiliar de estoque' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Garçom para evento' }).click();
  await expect(page.getByRole('heading', { name: 'Garçom para evento' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Entre para se candidatar' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('cadastro adulto, confirmação de e-mail, recuperação e revogação da sessão', async ({ page, request }) => {
  const email = 'cadastro-e2e@nova.example';
  const initial = 'UmaSenhaNova123!';
  const replaced = 'OutraSenhaNova456!';
  const minor = await request.post(api('/auth/register'), { data: { email, displayName: 'Pessoa Teste', password: initial, adult: false } });
  expect(minor.status()).toBe(400);
  await page.goto('/cadastro');
  await page.getByLabel('Nome de exibição').fill('Pessoa Teste');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(initial);
  await page.getByLabel('Tenho 18 anos ou mais.').check();
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await page.getByRole('link', { name: 'Abrir link de demonstração' }).click();
  await page.getByRole('button', { name: 'Confirmar e-mail' }).click();
  await expect(page.getByText('E-mail verificado. Você já pode entrar.')).toBeVisible();
  const first = await request.post(api('/auth/login'), { data: { email, password: initial } });
  expect(first.ok()).toBeTruthy();
  const bearer = { Authorization: 'Bearer ' + (await first.json()).accessToken };
  await page.goto('/recuperar-senha');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Enviar link' }).click();
  await page.getByRole('link', { name: 'Abrir link de demonstração' }).click();
  await page.getByLabel('Nova senha').fill(replaced);
  await page.getByRole('button', { name: 'Redefinir senha' }).click();
  await expect(page.getByText('Senha redefinida. Você já pode entrar.')).toBeVisible();
  expect((await request.get(api('/me'), { headers: bearer })).status()).toBe(401);
  expect((await request.post(api('/auth/login'), { data: { email, password: replaced } })).ok()).toBeTruthy();
});

test('publicação revisada, candidatura única e privada, seleção, encerramento e denúncia', async ({ browser, request }) => {
  const company = await browser.newPage();
  const moderator = await browser.newPage();
  const worker = await browser.newPage();
  try {
    await loginUi(company, 'empresa');
    await company.goto('/painel/oportunidades/nova');
    const title = 'Auxiliar de expedição comunitária';
    await company.getByLabel('Modalidade do contrato').fill('Emprego CLT');
    await company.getByLabel('Título').fill(title);
    await company.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Logística' });
    await company.getByLabel('Bairro ou localidade').selectOption({ label: 'Centro' });
    await company.getByLabel('Descrição das atividades').fill('Auxiliar na expedição e na organização de pedidos e mercadorias.');
    const deadline = new Date(Date.now() + 4 * 86400_000 - 4 * 3600_000).toISOString().slice(0, 16);
    await company.getByLabel('Prazo de candidatura').fill(deadline);
    await company.getByRole('button', { name: 'Enviar para moderação' }).click();
    await expect(company.getByRole('heading', { name: title })).toBeVisible();
    const own = company.getByRole('article').filter({ hasText: title });
    await expect(own.getByText('Em moderação')).toBeVisible();
    const before = await request.get(api('/opportunities?q=expedicao'));
    expect((await before.json()).items).toHaveLength(0);

    await loginUi(moderator, 'moderador');
    await moderator.goto('/admin/moderacao');
    const pending = moderator.getByRole('article').filter({ hasText: title });
    await pending.getByLabel('Justificativa').fill('Informações claras e completas para publicação.');
    await pending.getByRole('button', { name: 'Registrar decisão' }).click();
    await expect(pending).toHaveCount(0);
    const published = await request.get(api('/opportunities?q=expedicao&sort=relevance'));
    const [item] = (await published.json()).items;
    expect(item.title).toBe(title);
    expect(item).not.toHaveProperty('authorId');

    await loginUi(worker, 'trabalhador');
    await worker.goto('/oportunidades/' + item.id);
    await worker.getByLabel('Apresentação').fill('Tenho experiência em expedição e estoque.');
    await worker.getByLabel(/Autorizo compartilhar meu telefone privado/).check();
    await worker.getByRole('button', { name: 'Enviar candidatura' }).click();
    await expect(worker.getByText('Candidatura registrada.')).toBeVisible();
    const workerHeaders = await loginApi(request, 'trabalhador');
    expect((await request.post(api('/opportunities/' + item.id + '/applications'), {
      headers: workerHeaders, data: { introduction: 'Candidatura duplicada de teste.' },
    })).status()).toBe(409);
    expect((await request.get(api('/opportunities/' + item.id + '/applications'), { headers: workerHeaders })).status()).toBe(404);

    await company.goto('/painel/oportunidades/' + item.id + '/candidatos');
    await expect(company.getByText('Mariana Ferreira')).toBeVisible();
    await expect(company.getByRole('link', { name: 'Abrir WhatsApp autorizado' })).toHaveCount(0);
    await company.getByRole('button', { name: 'Solicitar contato' }).click();
    await expect(company.getByRole('link', { name: 'Abrir WhatsApp autorizado' })).toBeVisible();
    await company.getByRole('button', { name: 'Selecionar', exact: true }).click();
    await company.getByRole('button', { name: 'Sim, informar resultado' }).click();
    await expect(company.getByText('Você informou um resultado positivo.')).toBeVisible();

    await worker.getByText('Denunciar conteúdo', { exact: true }).click();
    await worker.getByLabel('Descrição', { exact: true }).fill('Relato fictício para testar análise de denúncia.');
    await worker.getByLabel('Evidência privada (opcional)').setInputFiles('apps/web/public/icon-192.png');
    await worker.getByRole('button', { name: 'Enviar denúncia' }).click();
    await expect(worker.getByText('Denúncia recebida.')).toBeVisible();
    await moderator.goto('/admin/denuncias');
    const report = moderator.getByRole('article').filter({ hasText: title });
    await expect(report.getByRole('img', { name: 'Imagem enviada' })).toBeVisible();
    const moderatorHeaders = await loginApi(request, 'moderador');
    const moderated = await (await request.get(api('/admin/reports'), { headers: moderatorHeaders })).json();
    const evidence = moderated[0].evidence[0].id;
    expect((await request.get(api('/media/' + evidence))).status()).toBe(404);
    await report.getByLabel('Justificativa da conclusão').fill('Denúncia fictícia revisada pela moderação.');
    await report.getByRole('button', { name: 'Concluir denúncia' }).click();
    await expect(report.getByText('Resolvida', { exact: true })).toBeVisible();

    await company.goto('/painel/oportunidades');
    company.once('dialog', (dialog) => dialog.accept());
    await own.getByRole('button', { name: 'Encerrar oportunidade' }).click();
    await expect(own.getByText('Encerrado', { exact: true })).toBeVisible();
    await worker.reload();
    await expect(worker.getByText('Esta oportunidade está encerrada.')).toBeVisible();
    const admin = await loginApi(request, 'admin');
    const audit = await request.get(api('/admin/audit'), { headers: admin });
    expect((await audit.json()).some((row: { action: string; entityType: string }) => row.action === 'RESOLVED' && row.entityType === 'REPORT')).toBeTruthy();
    const metrics = await request.get(api('/admin/metrics'), { headers: admin });
    expect(metrics.ok(), await metrics.text()).toBeTruthy();
    expect((await metrics.json()).declaredOutcomes).toBeGreaterThanOrEqual(1);
  } finally { await Promise.all([company.close(), moderator.close(), worker.close()]); }
});

test('orçamento privado até aceite, evidência inválida, exclusividade do canal externo e expiração', async ({ request }) => {
  const worker = await loginApi(request, 'trabalhador');
  const provider = await loginApi(request, 'prestador');
  const company = await loginApi(request, 'empresa');
  const moderator = await loginApi(request, 'moderador');
  const professionals = await request.get(api('/providers?q=limpeza'));
  const [person] = (await professionals.json()).items;
  expect(person.publicPhone).toBeNull();
  expect(person).not.toHaveProperty('phone');
  const draft = { neighborhoodId: person.areas[0].neighborhood.id, phone: '5567990000101', description: 'Limpeza residencial de duas salas e uma cozinha.' };
  const first = await request.post(api('/providers/' + person.id + '/requests'), { headers: worker, data: draft });
  expect(first.ok(), await first.text()).toBeTruthy();
  const id = (await first.json()).id;
  const list = async (headers: Record<string, string>, requestId: string) =>
    ((await (await request.get(api('/me/service-requests'), { headers })).json()) as { id: string; contact: string | null }[]).find((row) => row.id === requestId);
  expect((await list(provider, id))?.contact).toBeNull();
  expect((await list(company, id))).toBeUndefined();
  expect((await request.patch(api('/service-requests/' + id + '/status'), { headers: company, data: { status: 'DECLINED' } })).status()).toBe(404);
  await request.patch(api('/service-requests/' + id + '/status'), { headers: provider, data: { status: 'DECLINED' } });
  expect((await list(worker, id))?.contact).toBeNull();
  const second = await request.post(api('/providers/' + person.id + '/requests'), { headers: worker, data: draft });
  const accepted = (await second.json()).id;
  const accept = await request.patch(api('/service-requests/' + accepted + '/status'), { headers: provider, data: { status: 'ACCEPTED', phone: '5567990000102' } });
  expect(accept.ok(), await accept.text()).toBeTruthy();
  expect((await list(worker, accepted))?.contact).toBe('5567990000102');
  expect((await list(provider, accepted))?.contact).toBe('5567990000101');

  const invalid = await request.post(api('/media/upload'), { headers: worker, multipart: {
    purpose: 'EVIDENCE', file: { name: 'falso.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('arquivo inválido') },
  } });
  expect(invalid.status(), await invalid.text()).toBe(400);

  const categoryId = (await (await request.get(api('/categories'))).json())[0].id;
  const external = await request.post(api('/opportunities'), { headers: company, data: {
    title: 'Estágio com fonte externa', description: 'Inscrições no canal oficial da instituição de ensino.', type: 'JOB', contractType: 'Estágio',
    categoryId, neighborhoodId: draft.neighborhoodId, payDisclosure: 'NOT_DISCLOSED', expiresAt: new Date(Date.now() + 86400_000).toISOString(),
    applicationChannel: 'EXTERNAL', sourceName: 'Instituição de exemplo', sourceUrl: 'https://example.org/estagio',
    sourcePublishedAt: new Date(Date.now() - 86400_000).toISOString(),
  } });
  expect(external.ok(), await external.text()).toBeTruthy();
  const externalId = (await external.json()).id;
  expect((await request.post(api('/opportunities/' + externalId + '/submit'), { headers: company })).ok()).toBeTruthy();
  expect((await request.post(api('/admin/moderation-actions'), { headers: moderator, data: {
    target: { type: 'OPPORTUNITY', id: externalId }, action: 'APPROVE', reason: 'Fonte original revisada.',
  } })).ok()).toBeTruthy();
  expect((await (await request.get(api('/opportunities/' + externalId))).json()).sourceUrl).toBe('https://example.org/estagio');
  expect((await request.post(api('/opportunities/' + externalId + '/applications'), { headers: worker, data: { introduction: 'Apresentação fictícia.' } })).status()).toBe(409);

  const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  try { await database.query('UPDATE "Opportunity" SET "expiresAt" = now() - interval \'5 minutes\' WHERE id = $1', [jobId]); }
  finally { await database.end(); }
  expect((await request.post(api('/opportunities/' + jobId + '/applications'), { headers: worker, data: { introduction: 'Apresentação no prazo vencido.' } })).status()).toBe(409);
  expect((await (await request.get(api('/opportunities/' + jobId))).json()).status).toBe('EXPIRED');
});


test('segundo fator de operador é exigido e o código tem uso único', async ({ request }) => {
  const admin = await loginApi(request, 'admin');
  const email = 'operador-mfa@nova.example';
  const credentials = { email, password: 'SenhaOperador123!' };
  const register = await request.post(api('/auth/register'), { data: { ...credentials, displayName: 'Operador de teste', adult: true } });
  const url = new URL((await register.json()).verificationUrl);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  expect((await request.post(api('/auth/verify-email'), { data: { token } })).ok()).toBeTruthy();
  const oldSession = await request.post(api('/auth/login'), { data: credentials });
  expect(oldSession.ok()).toBeTruthy();
  const unverified = await oldSession.json();
  expect((await request.patch(api('/admin/users/' + unverified.user.id), { headers: admin, data: { moderator: true } })).ok()).toBeTruthy();
  expect((await request.get(api('/admin/review-queue'), { headers: { Authorization: 'Bearer ' + unverified.accessToken } })).status()).toBe(403);
  expect((await request.post(api('/auth/login'), { data: credentials })).status()).toBe(403);

  const code = totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', BigInt(Math.floor(Date.now() / 30_000)));
  const verified = await request.post(api('/auth/login'), { data: { ...credentials, code } });
  expect(verified.ok(), await verified.text()).toBeTruthy();
  const headers = { Authorization: 'Bearer ' + (await verified.json()).accessToken };
  expect((await request.get(api('/admin/review-queue'), { headers })).ok()).toBeTruthy();
  expect((await request.post(api('/auth/login'), { data: { ...credentials, code } })).status()).toBe(403);
});

