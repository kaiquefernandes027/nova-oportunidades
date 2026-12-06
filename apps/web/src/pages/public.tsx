import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowRight, BriefcaseBusiness, ChevronLeft, ChevronRight, Hammer, MapPin, ShieldCheck, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { get, http, post } from '../api';
import { FilterSearch, OpportunityCard, useAction, useLists, useSession } from '../common';
import { Badge, Button, Empty, ErrorNotice, Field, Loading, PageTitle } from '../ui';
import type { Opportunity, PageResult, Provider } from '../types';

const discovery = [
  { link: '/vagas', label: 'Vagas de emprego', caption: 'Encontre seu próximo trabalho', icon: BriefcaseBusiness, tone: 'green' },
  { link: '/bicos', label: 'Bicos e temporários', caption: 'Descubra trabalhos pontuais', icon: Hammer, tone: 'amber' },
  { link: '/profissionais', label: 'Profissionais', caption: 'Contrate quem atende na região', icon: Users, tone: 'mint' },
] as const;

export function Home() {
  const navigate = useNavigate();
  const recent = useQuery({ queryKey: ['opportunities', 'home'], queryFn: () => get<PageResult<Opportunity>>('/opportunities', { limit: 6 }) });
  return <div className="home">
    <section className="hero">
      <div className="hero-body">
        <div className="hero-location"><MapPin size={16} /> NOVA ANDRADINA, MS</div>
        <h1>Trabalho e serviços <em>perto de você.</em></h1>
        <p>Encontre vagas, bicos e profissionais que atendem na sua região.</p>
        <FilterSearch value="" placeholder="O que você procura?" submit={(q) => navigate('/catalogo' + (q ? '?' + new URLSearchParams({ q }) : ''))} />
      </div>
      <div className="hero-media" aria-hidden="true"><img src="/nova-paisagem.webp" alt="" width="820" height="524" fetchPriority="high" /></div>
    </section>
    <section aria-label="Tipos de oportunidade" className="discovery-grid">
      {discovery.map(({ link, label, caption, tone, icon: Icon }) => <Link to={link} className="discovery-card" key={link}>
        <span className={'discovery-icon ' + tone}><Icon size={23} /></span>
        <span><strong>{label}</strong><small>{caption}</small></span><ArrowDownRight size={19} className="discovery-arrow" />
      </Link>)}
    </section>
    <section className="recent">
      <header className="section-title"><div><h2>Oportunidades recentes</h2><p>Vagas e trabalhos pontuais publicados na cidade.</p></div>
        <Link to="/catalogo" className="arrow-link">Ver todas <ArrowRight size={17} /></Link>
      </header>
      <ErrorNotice error={recent.error} retry={() => void recent.refetch()} />
      {recent.isPending && <Loading />}
      {recent.data && (recent.data.items.length ? <div className="card-grid">{recent.data.items.map((row) => <OpportunityCard key={row.id} row={row} />)}</div>
        : <Empty title="Nenhuma oportunidade publicada">As novas vagas e os bicos aparecem aqui após a aprovação.</Empty>)}
    </section>
    <section className="safety-strip"><span className="discovery-icon green"><ShieldCheck size={24} /></span>
      <div><h2>Procure trabalho com segurança</h2><p>A participação em um processo seletivo é gratuita. Denuncie pedidos de pagamento.</p></div>
      <Link to="/seguranca" className="arrow-link">Orientações <ArrowRight size={16} /></Link>
    </section>
  </div>;
}

export function ProviderCard({ row }: { row: Provider }) {
  return <article className="op-card provider-card">
    <div className="op-top"><span className="avatar">{row.displayName.split(' ').slice(0, 2).map((part) => part[0]).join('')}</span><Badge kind="good">Serviços</Badge></div>
    <h3><Link to={'/profissionais/' + row.id}>{row.displayName}</Link></h3>
    <p>{row.categories.map(({ category }) => category.name).join(', ')}</p>
    <p className="icon-text"><MapPin size={16} />{row.areas.map(({ neighborhood }) => neighborhood.name).join(', ')}</p>
    <div className="op-bottom"><strong>{row.availability}</strong><ArrowRight size={19} aria-hidden="true" /></div>
  </article>;
}

function localDay(value: string | null, end = false) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + (end ? 'T23:59:59-04:00' : 'T00:00:00-04:00') : undefined;
}

export function Catalog({ mode }: { mode: 'JOB' | 'GIG' | 'PROVIDER' | 'ALL' }) {
  const [params, setParams] = useSearchParams();
  const { categories, areas, error } = useLists();
  const [advanced, setAdvanced] = useState(false);
  const providers = mode === 'PROVIDER';
  const page = Math.min(10000, Math.max(1, Math.floor(Number(params.get('page'))) || 1));
  const q = params.get('q') || '';
  const filters = {
    q: q || undefined, type: mode === 'ALL' || providers ? undefined : mode, categoryId: params.get('categoryId'),
    neighborhoodId: params.get('neighborhoodId'), since: localDay(params.get('since')), availability: params.get('availability'),
    deadline: providers ? undefined : localDay(params.get('deadline'), true), payUnit: providers ? undefined : params.get('payUnit'),
    payMin: providers ? undefined : params.get('payMin'), payMax: providers ? undefined : params.get('payMax'),
    sort: params.get('sort') || (q ? 'relevance' : 'recent'), page,
  };
  const results = useQuery({
    queryKey: [providers ? 'providers' : 'opportunities', filters],
    queryFn: () => get<PageResult<Opportunity | Provider>>(providers ? '/providers' : '/opportunities', filters),
  });
  const providerMatch = useQuery({
    queryKey: ['providers', 'mixed', q, filters.categoryId, filters.neighborhoodId, filters.since, filters.availability],
    queryFn: () => get<PageResult<Provider>>('/providers', {
      q, categoryId: filters.categoryId, neighborhoodId: filters.neighborhoodId, since: filters.since, availability: filters.availability, sort: 'relevance', limit: 3,
    }), enabled: mode === 'ALL' && !!q && page === 1 && !filters.payUnit && !filters.deadline,
  });
  const { user } = useSession();
  const followed = useQuery({ queryKey: ['private', user?.id, 'alerts'], enabled: !!user, queryFn: () => get<string[]>('/me/category-alerts') });
  const subscribed = !!filters.categoryId && !!followed.data?.includes(filters.categoryId);
  const alert = useAction((id: string) => subscribed ? http.delete('/me/category-alerts/' + id) : post('/me/category-alerts/' + id));
  function update(next: Record<string, string>) {
    const changed = new URLSearchParams(params);
    if (!('page' in next)) changed.delete('page');
    for (const [key, value] of Object.entries(next)) {
      if (value) changed.set(key, value); else changed.delete(key);
    }
    setParams(changed);
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    update(Object.fromEntries(Array.from(new FormData(event.currentTarget), ([key, value]) => [key, String(value)])));
  }
  const title = mode === 'JOB' ? 'Vagas de emprego' : mode === 'GIG' ? 'Bicos e temporários' : providers ? 'Profissionais locais' : 'Buscar oportunidades';
  return <section className="section-page">
    <PageTitle title={title} description="Encontre oportunidades em Nova Andradina, MS." />
    <div className="catalog-filters panel">
      <FilterSearch key={q} value={q} submit={(value) => update({ q: value })} />
      <form key={params.toString()} className="stack" onSubmit={apply}>
        <div className="form-grid">
          <Field label="Categoria"><select name="categoryId" defaultValue={filters.categoryId ?? ''}><option value="">Todas as categorias</option>
            {categories.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
          <Field label="Bairro ou localidade"><select name="neighborhoodId" defaultValue={filters.neighborhoodId ?? ''}><option value="">Todos os bairros</option>
            {areas.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
          <Field label="Ordenar por"><select name="sort" defaultValue={filters.sort}><option value="recent">Mais recentes</option><option value="relevance">Relevância</option>
            {!providers && <option value="deadline">Prazo de encerramento</option>}</select></Field>
        </div>
        {advanced && <div className="form-grid">
          <Field label="Publicado a partir de"><input type="date" name="since" defaultValue={params.get('since') ?? ''} /></Field>
          <Field label="Disponibilidade"><input name="availability" maxLength={80} defaultValue={filters.availability ?? ''} /></Field>
          {!providers && <>
            <Field label="Prazo até"><input type="date" name="deadline" defaultValue={params.get('deadline') ?? ''} /></Field>
            <Field label="Unidade de remuneração"><select name="payUnit" defaultValue={filters.payUnit ?? ''}><option value="">Todas</option><option value="MONTH">Mês</option><option value="DAY">Diária</option><option value="HOUR">Hora</option><option value="SERVICE">Serviço</option></select></Field>
            <Field label="Valor mínimo (R$)"><input type="number" min="0" step="0.01" name="payMin" defaultValue={filters.payMin ?? ''} /></Field>
            <Field label="Valor máximo (R$)"><input type="number" min="0" step="0.01" name="payMax" defaultValue={filters.payMax ?? ''} /></Field>
          </>}
        </div>}
        <div className="actions"><Button type="submit">Aplicar filtros</Button>
          <Button variant="outline" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}>{advanced ? 'Recolher filtros' : 'Mais filtros'}</Button>
          {params.size > 0 && <Button variant="ghost" onClick={() => setParams({})}>Limpar</Button>}
          {user && filters.categoryId && !providers && <Button variant="ghost" disabled={alert.isPending} onClick={() => alert.mutate(filters.categoryId!)}>{subscribed ? 'Parar alertas desta categoria' : 'Receber alertas desta categoria'}</Button>}
        </div>
      </form>
    </div>
    <ErrorNotice error={error ?? results.error ?? alert.error} retry={() => void results.refetch()} />
    {results.isPending && <Loading />}
    {results.data && (results.data.items.length > 0 ? <div className="card-grid">
      {results.data.items.map((row) => 'title' in row ? <OpportunityCard key={row.id} row={row} /> : <ProviderCard key={row.id} row={row} />)}
    </div> : <Empty title={providers ? 'Nenhum profissional encontrado' : 'Nenhuma vaga ou bico encontrado'}>Tente outro termo ou altere os filtros.</Empty>)}
    {providerMatch.data && providerMatch.data.items.length > 0 && <section className="stack"><div className="section-title"><h2>Profissionais encontrados</h2><Link className="arrow-link" to={'/profissionais?' + new URLSearchParams({ q })}>Ver catálogo <ArrowRight size={16} /></Link></div>
      <div className="card-grid">{providerMatch.data.items.map((row) => <ProviderCard key={row.id} row={row} />)}</div>
    </section>}
    {(page > 1 || results.data?.hasNext) && <nav className="pagination" aria-label="Paginação">
      <Button variant="outline" disabled={page === 1} onClick={() => update({ page: String(page - 1) })}><ChevronLeft size={18} /> Anterior</Button>
      <span>Página {page}</span><Button variant="outline" disabled={!results.data?.hasNext} onClick={() => update({ page: String(page + 1) })}>Próxima <ChevronRight size={18} /></Button>
    </nav>}
  </section>;
}


