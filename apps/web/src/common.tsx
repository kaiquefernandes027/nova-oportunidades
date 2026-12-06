import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BriefcaseBusiness, CircleCheck, Hammer, MapPin, Search } from 'lucide-react';
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { get, post, session } from './api';
import { Badge, Button, Empty, ErrorNotice, Loading, Notice } from './ui';
import type { Area, Category, Opportunity, Role, User } from './types';

export const useSession = () => useSyncExternalStore(session.subscribe, session.snapshot);
export const allowed = (user: User | null, ...roles: Role[]) => !!user?.roles.some(({ role }) => roles.includes(role));
export function Require({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { user, loading } = useSession();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/entrar" replace state={{ next: location.pathname + location.search }} />;
  if (roles && !allowed(user, ...roles)) return <Empty title="Acesso restrito">Seu perfil não tem permissão para abrir esta página.</Empty>;
  return children;
}

export const statusLabel: Record<string, string> = {
  DRAFT: 'Rascunho', PENDING_REVIEW: 'Em moderação', PUBLISHED: 'Publicado', REJECTED: 'Reprovado',
  SUSPENDED: 'Suspenso', CLOSED: 'Encerrado', EXPIRED: 'Expirado', SUBMITTED: 'Recebida',
  IN_REVIEW: 'Em análise', CONTACT_REQUESTED: 'Contato solicitado', SELECTED: 'Selecionada',
  NOT_SELECTED: 'Não selecionada', WITHDRAWN: 'Retirada', CLOSED_WITHOUT_DECISION: 'Encerrada sem decisão',
  PENDING: 'Aguardando resposta', ACCEPTED: 'Aceito', DECLINED: 'Recusado', CANCELLED: 'Cancelado',
  COMPLETED_REPORTED: 'Conclusão informada', OPEN: 'Aberta', RESOLVED: 'Resolvida', DISMISSED: 'Arquivada',
  FULFILLED: 'Atendida', DENIED: 'Indeferida', ACTIVE: 'Ativo',
};
export const roleLabel: Record<Role, string> = {
  WORKER: 'Trabalhador', PROVIDER: 'Prestador', BUSINESS: 'Empresa', INDIVIDUAL: 'Pessoa física', MODERATOR: 'Moderador', ADMIN: 'Administrador',
};
const dateFormatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeZone: 'America/Campo_Grande' });
const timeFormatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Campo_Grande' });
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const date = (value: string | null | undefined, withHours = false) => value ? (withHours ? timeFormatter : dateFormatter).format(new Date(value)) : '—';
export const payUnits = { MONTH: 'mês', DAY: 'diária', HOUR: 'hora', SERVICE: 'serviço' };
export function pay(row: Opportunity) {
  if (row.payDisclosure === 'NEGOTIABLE') return 'A combinar';
  if (!row.payUnit || !row.payMin) return 'Remuneração não divulgada';
  const lower = money.format(Number(row.payMin));
  const upper = row.payDisclosure === 'RANGE' && row.payMax ? ' a ' + money.format(Number(row.payMax)) : '';
  return lower + upper + ' / ' + payUnits[row.payUnit];
}

export function Status({ value }: { value: string }) {
  const kind = ['PUBLISHED', 'ACCEPTED', 'SELECTED', 'ACTIVE', 'FULFILLED'].includes(value) ? 'good'
    : ['REJECTED', 'SUSPENDED', 'DECLINED', 'DENIED'].includes(value) ? 'bad'
      : ['PENDING', 'PENDING_REVIEW', 'OPEN'].includes(value) ? 'warm' : 'neutral';
  return <Badge kind={kind}>{statusLabel[value] ?? value}</Badge>;
}

export function OpportunityCard({ row }: { row: Opportunity }) {
  const gig = row.type === 'GIG';
  const Icon = gig ? Hammer : BriefcaseBusiness;
  return <article className="op-card">
    <div className="op-top"><span className={'op-icon ' + (gig ? 'op-icon-warm' : '')}><Icon size={20} /></span>
      <Badge kind={gig ? 'warm' : 'good'}>{gig ? 'Bico' : 'Vaga'}</Badge></div>
    <h3><Link to={'/oportunidades/' + row.id}>{row.title}</Link></h3>
    <p className="op-category">{row.category.name}</p>
    <p className="icon-text op-area"><MapPin size={16} />{row.neighborhood.name}</p>
    <div className="op-bottom"><strong>{pay(row)}</strong><ArrowRight aria-hidden="true" size={19} /></div>
  </article>;
}

export function FilterSearch({ value, submit, placeholder = 'Cargo, serviço ou categoria' }: { value: string; submit: (value: string) => void; placeholder?: string }) {
  const [query, setQuery] = useState(value);
  function onSubmit(event: FormEvent) { event.preventDefault(); submit(query.trim()); }
  return <form className="searchbox" role="search" onSubmit={onSubmit}>
    <label className="search-input"><Search size={21} /><span className="sr-only">Termo de busca</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} type="search" placeholder={placeholder} maxLength={120} />
    </label>
    <Button type="submit" variant="warm">Pesquisar <ArrowRight size={17} /></Button>
  </form>;
}

export const useLists = () => {
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => get<Category[]>('/categories') });
  const areas = useQuery({ queryKey: ['areas'], queryFn: () => get<Area[]>('/neighborhoods') });
  return { categories: categories.data ?? [], areas: areas.data ?? [], error: categories.error ?? areas.error, loading: categories.isPending || areas.isPending };
};

export function useAction<T>(fn: (data: T) => Promise<unknown>, after?: () => void) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: async () => {
    await client.invalidateQueries();
    after?.();
  } });
}

export function ActionState({ action, success = 'Alterações salvas.' }: {
  action: { error: unknown; isSuccess: boolean }; success?: string;
}) {
  return <><ErrorNotice error={action.error} />{action.isSuccess && success && <Notice kind="success">{success}</Notice>}</>;
}

export function OutcomeForm({ data, current }: { data: { type: 'APPLICATION'; applicationId: string } | { type: 'SERVICE'; serviceRequestId: string }; current?: boolean }) {
  const action = useAction((result: boolean) => post('/outcomes', { ...data, result }));
  return <div className="stack gap-small">
    <p className="muted">{current === undefined ? 'Houve contratação ou conclusão do serviço?' : current ? 'Você informou um resultado positivo.' : 'Você informou que o resultado não ocorreu.'}</p>
    <div className="actions">
      <Button variant="outline" size="small" disabled={action.isPending} onClick={() => action.mutate(true)}><CircleCheck size={16} /> Sim, informar resultado</Button>
      <Button variant="ghost" size="small" disabled={action.isPending} onClick={() => action.mutate(false)}>Não ocorreu</Button>
    </div>
    <ActionState action={action} success="" />
  </div>;
}
