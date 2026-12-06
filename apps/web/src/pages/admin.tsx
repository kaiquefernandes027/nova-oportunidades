import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChartNoAxesCombined, Flag, ListChecks, ShieldCheck, Users } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { get, patch, post } from '../api';
import { ActionState, allowed, date, roleLabel, Status, useAction, useSession } from '../common';
import type { Category, Decision, Opportunity, Role, Target } from '../types';
import { Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import { PrivateImage } from './profile';

export function AdminLayout() {
  const { user } = useSession();
  const admin = allowed(user, 'ADMIN');
  return <section className="section-page">
    <nav className="panel-nav" aria-label="Administração">
      {admin && <NavLink to="/admin" end><ChartNoAxesCombined size={17} /> Indicadores</NavLink>}
      <NavLink to="/admin/moderacao"><ListChecks size={17} /> Revisões</NavLink><NavLink to="/admin/denuncias"><Flag size={17} /> Denúncias</NavLink>
      {admin && <><NavLink to="/admin/usuarios"><Users size={17} /> Usuários</NavLink><NavLink to="/admin/governanca"><ShieldCheck size={17} /> Governança</NavLink></>}
    </nav><Outlet />
  </section>;
}

const metricLabels = {
  activeUsers: 'Usuários ativos na semana', activeOpportunities: 'Oportunidades ativas', publishedProviders: 'Profissionais publicados',
  applicationRate: 'Anúncios com interessados', firstInterestHours: 'Tempo até o primeiro interesse', budgetRequests: 'Orçamentos em 30 dias',
  budgetAcceptance: 'Taxa de aceite de orçamento', declaredOutcomes: 'Resultados positivos declarados',
  mutualOutcomes: 'Resultados confirmados por ambos', moderationHours: 'Tempo até decisão de moderação',
  reportRate: 'Taxa de anúncios denunciados', retention: 'Retenção em 30 dias',
};
type Metrics = Record<keyof typeof metricLabels, number | null>;
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });

export function AdminMetrics() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'metrics'], queryFn: () => get<Metrics>('/admin/metrics') });
  return <><PageTitle title="Indicadores" description="Acompanhe a atividade do portal e os resultados informados pelos participantes." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data && <div className="metric-grid">{Object.entries(metricLabels).map(([key, label]) => {
      const value = query.data[key as keyof Metrics];
      const isRate = ['applicationRate', 'budgetAcceptance', 'reportRate', 'retention'].includes(key);
      return <article className="panel metric" key={key}><span>{label}</span><strong>{value == null ? '—' : isRate ? percent.format(value) : number.format(value) + (key.endsWith('Hours') ? ' h' : '')}</strong></article>;
    })}</div>}
    <Notice>Os resultados declarados são informados pelos usuários. A aprovação de um anúncio ou seleção de um candidato não conta como contratação.</Notice>
  </>;
}

const decisionNames = { APPROVE: 'Aprovar', REJECT: 'Rejeitar', REQUEST_CHANGES: 'Solicitar ajustes', SUSPEND: 'Suspender conteúdo', RESTORE: 'Restaurar' };
type DecisionName = keyof typeof decisionNames;
function DecisionForm({ target, options }: { target: Target; options: DecisionName[] }) {
  const action = useAction((form: FormData) => post('/admin/moderation-actions', { target, action: form.get('action'), reason: form.get('reason') }));
  return <>
    <form className="stack gap-small" onSubmit={(event) => { event.preventDefault(); action.mutate(new FormData(event.currentTarget)); }}>
      <div className="form-grid two"><Field label="Decisão"><select name="action">{options.map((option) => <option key={option} value={option}>{decisionNames[option]}</option>)}</select></Field>
        <Field label="Justificativa"><input name="reason" minLength={5} maxLength={1200} required /></Field></div>
      <div><Button size="small" type="submit" disabled={action.isPending}>Registrar decisão</Button></div>
    </form><ActionState action={action} success="Decisão registrada." />
  </>;
}

type QueueProvider = { id: string; displayName: string; bio: string; status: string; availability: string; qualifications: string; publicContactOptIn: boolean; media: { id: string }[]; moderation: Decision[] };
export function ReviewQueue() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'queue'], queryFn: () => get<{ opportunities: Opportunity[]; providers: QueueProvider[] }>('/admin/review-queue') });
  const choices = (state: string): DecisionName[] => state === 'SUSPENDED' ? ['RESTORE'] : ['APPROVE', 'REQUEST_CHANGES', 'REJECT', 'SUSPEND'];
  return <><PageTitle title="Fila de moderação" description="Revise oportunidades, perfis profissionais e pedidos de revisão." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data && !query.data.opportunities.length && !query.data.providers.length && <Empty title="Fila de moderação vazia" />}
    <div className="stack">
      {query.data?.opportunities.map((row) => <article className="panel stack" key={row.id}>
        <div className="list-row"><div><h2>{row.title}</h2><p>{row.category.name} · {row.neighborhood.name} · prazo {date(row.expiresAt, true)}</p></div><Status value={row.status} /></div>
        <p className="pre-line">{row.description}</p>
        {row.requirements && <p><strong>Requisitos</strong> {row.requirements}</p>}
        {row.sourceUrl && <a className="text-link" href={row.sourceUrl} target="_blank" rel="noopener noreferrer">{row.sourceName ?? 'Fonte externa'} · {date(row.sourcePublishedAt)}</a>}
        {row.moderation?.[0] && <Notice>{row.moderation[0].reason}</Notice>}
        <DecisionForm target={{ type: 'OPPORTUNITY', id: row.id }} options={choices(row.status)} />
      </article>)}
      {query.data?.providers.map((row) => <article className="panel stack" key={row.id}>
        <div className="list-row"><div><h2>{row.displayName}</h2><p>Perfil profissional · {row.availability}</p></div><Status value={row.status} /></div>
        <p className="pre-line">{row.bio}</p><p>{row.qualifications}</p>
        {row.publicContactOptIn && <p className="muted">O profissional autorizou o WhatsApp público.</p>}
        {row.moderation[0] && <Notice>{row.moderation[0].reason}</Notice>}
        {row.media.length > 0 && <div className="media-grid">{row.media.map(({ id }) => <PrivateImage key={id} id={id} />)}</div>}
        <DecisionForm target={{ type: 'PROVIDER', id: row.id }} options={choices(row.status)} />
      </article>)}
    </div>
  </>;
}

type Report = {
  id: string; reason: string; description: string; status: string; resolution?: string; createdAt: string;
  opportunityId?: string; providerId?: string; opportunity?: { title: string; status: string };
  provider?: { displayName: string; status: string }; evidence: { id: string }[];
};
const reportReasons: Record<string, string> = { FRAUD: 'Fraude', FEE: 'Cobrança indevida', DISCRIMINATION: 'Discriminação', ABUSE: 'Conteúdo abusivo', CLOSED: 'Encerrada', INCORRECT: 'Informação incorreta', OTHER: 'Outro' };
function ReportCard({ row }: { row: Report }) {
  const action = useAction((form: FormData) => patch('/admin/reports/' + row.id, { status: form.get('status'), reason: form.get('reason') }));
  const target: Target = row.opportunityId ? { type: 'OPPORTUNITY', id: row.opportunityId } : { type: 'PROVIDER', id: row.providerId! };
  return <article className="panel stack">
    <div className="list-row"><div><h2>{row.opportunity?.title ?? row.provider?.displayName}</h2><p>{reportReasons[row.reason]} · {date(row.createdAt, true)}</p></div><Status value={row.status} /></div>
    <p className="pre-line">{row.description}</p>{row.resolution && <Notice>{row.resolution}</Notice>}
    {row.evidence.length > 0 && <div className="media-grid">{row.evidence.map(({ id }) => <PrivateImage key={id} id={id} />)}</div>}
    {row.status === 'OPEN' && <>
      {['PUBLISHED', 'PENDING_REVIEW', 'EXPIRED', 'CLOSED'].includes(row.opportunity?.status ?? row.provider?.status ?? '') &&
        <details><summary>Suspender conteúdo denunciado</summary><DecisionForm target={target} options={['SUSPEND']} /></details>}
      <form className="stack" onSubmit={(event) => { event.preventDefault(); action.mutate(new FormData(event.currentTarget)); }}>
        <div className="form-grid two"><Field label="Conclusão"><select name="status"><option value="RESOLVED">Resolver denúncia</option><option value="DISMISSED">Arquivar denúncia</option></select></Field>
          <Field label="Justificativa da conclusão"><input name="reason" required minLength={5} maxLength={1200} /></Field></div>
        <div><Button type="submit" size="small" disabled={action.isPending}>Concluir denúncia</Button></div><ActionState action={action} />
      </form>
    </>}
  </article>;
}
export function AdminReports() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'reports'], queryFn: () => get<Report[]>('/admin/reports') });
  return <><PageTitle title="Denúncias" description="Analise relatos e evidências. Suspeitas de golpe e de abuso aparecem primeiro." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Sem denúncias registradas" />}
    <div className="stack">{query.data?.map((row) => <ReportCard row={row} key={row.id} />)}</div>
  </>;
}

type AdminUser = { id: string; displayName: string; email: string; status: string; roles: { role: Role }[] };
export function AdminUsers() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'users'], queryFn: () => get<AdminUser[]>('/admin/users') });
  const action = useAction(({ id, body }: { id: string; body: unknown }) => patch('/admin/users/' + id, body));
  return <><PageTitle title="Usuários" description="Gerencie acesso à conta e permissões de moderação." />
    <ErrorNotice error={query.error} /><ActionState action={action} />{query.isPending && <Loading />}
    <div className="stack">{query.data?.map((row) => {
      const moderator = row.roles.some(({ role }) => role === 'MODERATOR');
      const protectedUser = row.roles.some(({ role }) => role === 'ADMIN');
      return <article className="panel list-row" key={row.id}>
        <div><h2>{row.displayName}</h2><p>{row.email} · {row.roles.map(({ role }) => roleLabel[role]).join(', ')}</p></div>
        <div className="actions"><Status value={row.status} />{!protectedUser && <>
          <Button size="small" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ id: row.id, body: { moderator: !moderator } })}>{moderator ? 'Revogar moderação' : 'Conceder moderação'}</Button>
          <Button size="small" variant={row.status === 'ACTIVE' ? 'danger' : 'outline'} disabled={action.isPending} onClick={() => {
            if (row.status !== 'ACTIVE' || confirm('Suspender esta conta?')) action.mutate({ id: row.id, body: { status: row.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' } });
          }}>{row.status === 'ACTIVE' ? 'Suspender' : 'Reativar'}</Button>
        </>}</div>
      </article>;
    })}</div>
  </>;
}

type Privacy = { id: string; type: string; status: string; details?: string; resolution?: string; user: { displayName: string; email: string } };
type Audit = { id: string; actorId: string; action: string; entityType: string; entityId: string; createdAt: string };
const privacyLabels: Record<string, string> = { ACCESS: 'Acesso', CORRECTION: 'Correção', DELETION: 'Exclusão' };

export function Governance() {
  const { user } = useSession();
  const data = useQuery({
    queryKey: ['private', user?.id, 'governance'],
    queryFn: async () => {
      const [categories, privacy, audit] = await Promise.all([get<Category[]>('/admin/categories'), get<Privacy[]>('/admin/privacy-requests'), get<Audit[]>('/admin/audit')]);
      return { categories, privacy, audit };
    },
  });
  const category = useAction(({ id, name, active }: { id?: string; name: string; active: boolean }) =>
    id ? patch('/admin/categories/' + id, { name, active }) : post('/admin/categories', { name, active }));
  const privacy = useAction(({ id, form }: { id: string; form: FormData }) => patch('/admin/privacy-requests/' + id, { status: form.get('status'), resolution: form.get('resolution') }));
  return <><PageTitle title="Governança" description="Categorias públicas, solicitações de privacidade e ações administrativas." />
    <ErrorNotice error={data.error} />{data.isPending && <Loading />}
    <section className="panel stack"><h2>Categorias</h2>
      <form className="actions" onSubmit={(event) => {
        event.preventDefault(); const form = event.currentTarget; category.mutate({ name: String(new FormData(form).get('name')), active: true }, { onSuccess: () => form.reset() });
      }}><Field label="Nova categoria"><input name="name" required minLength={2} maxLength={90} /></Field>
        <Button type="submit" disabled={category.isPending}>Adicionar categoria</Button></form>
      <div className="stack gap-small">{data.data?.categories.map((row) => <form className="actions" key={row.id} onSubmit={(event) => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        category.mutate({ id: row.id, name: String(form.get('name')), active: form.has('active') });
      }}><Field label={'Nome da categoria ' + row.name}><input name="name" required defaultValue={row.name} minLength={2} maxLength={90} /></Field>
        <label className="checkbox"><input type="checkbox" name="active" defaultChecked={row.active} /> Ativa</label>
        <Button size="small" type="submit" variant="outline" disabled={category.isPending}>Salvar</Button></form>)}</div>
      <ActionState action={category} />
    </section>
    <section className="panel stack"><h2>Solicitações de privacidade</h2><ActionState action={privacy} />
      {data.data?.privacy.length === 0 && <p>Nenhuma solicitação registrada.</p>}
      {data.data?.privacy.map((row) => <article className="stack bordered-row" key={row.id}>
        <div className="list-row"><div><h3>{privacyLabels[row.type]} · {row.user.displayName}</h3><p>{row.user.email}</p></div><Status value={row.status} /></div>
        {row.details && <p className="pre-line">{row.details}</p>}{row.resolution && <p className="pre-line">{row.resolution}</p>}
        {row.status === 'OPEN' && <form className="stack" onSubmit={(event) => {
          event.preventDefault(); const form = new FormData(event.currentTarget);
          if (row.type !== 'DELETION' || form.get('status') !== 'FULFILLED' || confirm('Confirmar exclusão da conta e remoção da exposição pública?')) privacy.mutate({ id: row.id, form });
        }}><div className="form-grid two"><Field label="Decisão de privacidade"><select name="status"><option value="FULFILLED">Atender</option><option value="DENIED">Indeferir</option></select></Field>
          <Field label="Resposta ao titular"><textarea name="resolution" required minLength={10} maxLength={2000} rows={2} /></Field></div>
          <div><Button type="submit" size="small" disabled={privacy.isPending}>Registrar resposta</Button></div></form>}
      </article>)}
    </section>
    <section className="panel stack"><h2>Auditoria</h2>
      {data.data?.audit.length === 0 && <p>Nenhuma ação registrada.</p>}
      {data.data?.audit.map((row) => <div className="bordered-row" key={row.id}><strong>{row.action} · {row.entityType}</strong>
        <p>{date(row.createdAt, true)} · recurso {row.entityId}</p></div>)}
    </section>
  </>;
}
