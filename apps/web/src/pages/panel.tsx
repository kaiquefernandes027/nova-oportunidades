import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bell, Bookmark, BriefcaseBusiness, ChevronRight, CircleUserRound, ClipboardList, Handshake, ListChecks, Plus, ShieldCheck } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { get, patch } from '../api';
import { ActionState, allowed, date, Status, useAction, useSession } from '../common';
import { Button, Empty, ErrorNotice, Loading, PageTitle } from '../ui';
import type { Opportunity } from '../types';

const links = [
  { to: '/painel/perfil', icon: CircleUserRound, label: 'Meu perfil' },
  { to: '/painel/oportunidades', icon: BriefcaseBusiness, label: 'Meus anúncios' },
  { to: '/painel/candidaturas', icon: ClipboardList, label: 'Minhas candidaturas' },
  { to: '/painel/solicitacoes', icon: Handshake, label: 'Solicitações' },
  { to: '/painel/notificacoes', icon: Bell, label: 'Notificações' },
  { to: '/painel/favoritos', icon: Bookmark, label: 'Favoritos' },
];

export function PanelLayout() {
  return <section className="section-page studio">
    <nav className="panel-nav" aria-label="Meu painel"><NavLink to="/painel" end><ListChecks size={17} /> Meu painel</NavLink>
      {links.map(({ to, icon: Icon, label }) => <NavLink key={to} to={to}><Icon size={16} /> {label}</NavLink>)}</nav>
    <Outlet />
  </section>;
}

export function Dashboard() {
  const { user } = useSession();
  return <>
    <PageTitle title={'Olá, ' + (user?.displayName.split(' ')[0] ?? '')} description="Acompanhe suas atividades no Nova Oportunidades."
      action={<Button asChild><Link to="/painel/oportunidades/nova"><Plus size={18} /> Publicar demanda</Link></Button>} />
    <div className="dashboard-grid">
      {links.map(({ to, icon: Icon, label }) => <Link key={to} to={to} className="dashboard-card panel"><span className="discovery-icon green"><Icon size={21} /></span><strong>{label}</strong><ChevronRight size={18} /></Link>)}
      {allowed(user, 'ADMIN', 'MODERATOR') && <Link to={allowed(user, 'ADMIN') ? '/admin' : '/admin/moderacao'} className="dashboard-card panel">
        <span className="discovery-icon green"><ShieldCheck size={21} /></span><strong>Administração e moderação</strong><ChevronRight size={18} />
      </Link>}
    </div>
  </>;
}

type Notification = { id: string; title: string; path: string; readAt: string | null; createdAt: string };
export function Notifications() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'notices'], queryFn: () => get<Notification[]>('/me/notifications') });
  const read = useAction((id: string) => patch('/me/notifications/' + id + '/read'));
  return <><PageTitle title="Notificações" />
    <ActionState action={read} success="" /><ErrorNotice error={query.error} />
    {query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Sem notificações">As atualizações das suas atividades aparecerão aqui.</Empty>}
    <div className="stack">{query.data?.map((row) => <article key={row.id} className="panel list-row">
      <div><h2>{row.title}</h2><p>{date(row.createdAt, true)} · {row.readAt ? 'Lida' : 'Nova'}</p></div>
      <div className="actions"><Button asChild variant="ghost" size="small"><Link to={row.path}>Abrir <ArrowRight size={16} /></Link></Button>
        {!row.readAt && <Button size="small" variant="outline" disabled={read.isPending} onClick={() => read.mutate(row.id)}>Marcar como lida</Button>}</div>
    </article>)}</div>
  </>;
}

export function Favorites() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'favorites'], queryFn: () => get<Pick<Opportunity, 'id' | 'title' | 'status' | 'expiresAt' | 'type'>[]>('/me/favorites') });
  return <><PageTitle title="Oportunidades favoritas" /><ErrorNotice error={query.error} />
    {query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Nenhuma oportunidade salva" action={<Button asChild><Link to="/catalogo">Explorar catálogo</Link></Button>} />}
    <div className="stack">{query.data?.map((row) => <article key={row.id} className="panel list-row">
      <div><h2>{row.title}</h2><p>{row.type === 'JOB' ? 'Vaga de emprego' : 'Bico'} · prazo {date(row.expiresAt)}</p></div>
      <div className="actions"><Status value={row.status} /><Button asChild variant="outline"><Link to={'/oportunidades/' + row.id}>Ver oportunidade</Link></Button></div>
    </article>)}</div>
  </>;
}
