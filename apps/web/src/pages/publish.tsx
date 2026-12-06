import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessage, get, patch, post } from '../api';
import { ActionState, date, payUnits, Status, useAction, useLists, useSession } from '../common';
import type { Opportunity } from '../types';
import { BackLink, Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import type { Profiles } from './profile';

const inputDate = (value: string | null | undefined) => value
  ? new Date(new Date(value).getTime() - 4 * 60 * 60_000).toISOString().slice(0, 16) : '';
const iso = (value: string) => value ? value + ':00-04:00' : null;
const field = (data: FormData, key: string) => String(data.get(key) ?? '').trim();

function PublicationForm({ row, enterprise }: { row?: Opportunity; enterprise: boolean }) {
  const { categories, areas, loading, error } = useLists();
  const [type, setType] = useState(row?.type ?? (enterprise ? 'JOB' : 'GIG'));
  const [channel, setChannel] = useState(row?.applicationChannel ?? 'INTERNAL');
  const [mode, setMode] = useState(row?.payDisclosure ?? 'NEGOTIABLE');
  const [draftId, setDraftId] = useState<string | null>(row?.id ?? null);
  const navigate = useNavigate();
  const action = useAction(async ({ data, send }: { data: FormData; send: boolean }) => {
    const value = (name: string) => field(data, name);
    const payload = {
      title: value('title'), description: value('description'), type, categoryId: value('categoryId'), neighborhoodId: value('neighborhoodId'),
      contractType: value('contractType') || null, schedule: value('schedule') || null, benefits: value('benefits') || null,
      requirements: value('requirements') || null, positions: Number(value('positions')), payDisclosure: mode,
      payMin: value('payMin') || null, payMax: value('payMax') || null, payUnit: value('payUnit') || null,
      startAt: iso(value('startAt')), endAt: iso(value('endAt')), expiresAt: iso(value('expiresAt')), applicationChannel: channel,
      sourceUrl: value('sourceUrl') || null, sourceName: value('sourceName') || null,
      sourcePublishedAt: value('sourcePublishedAt') ? value('sourcePublishedAt') + 'T00:00:00-04:00' : null,
    };
    const saved = draftId ? await patch<Opportunity>('/opportunities/' + draftId, payload) : await post<Opportunity>('/opportunities', payload);
    setDraftId(saved.id);
    if (send && saved.status === 'DRAFT') {
      try { await post('/opportunities/' + saved.id + '/submit'); }
      catch (error) { throw new Error('Rascunho salvo. ' + errorMessage(error)); }
    }
  }, () => navigate('/painel/oportunidades'));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    action.mutate({ data: new FormData(event.currentTarget), send: submitter?.getAttribute('value') === 'submit' });
  }
  return <form className="panel stack" onSubmit={submit}>
    <ErrorNotice error={error} />
    <div className="form-grid two"><Field label="Tipo de oportunidade"><select value={type} onChange={(event) => {
      const next = event.target.value as 'JOB' | 'GIG';
      setType(next);
      if (next === 'GIG' && mode === 'NOT_DISCLOSED') setMode('NEGOTIABLE');
    }}>{(enterprise || row?.type === 'JOB') && <option value="JOB">Vaga de emprego</option>}<option value="GIG">Bico ou trabalho pontual</option></select></Field>
      {type === 'JOB' && <Field label="Modalidade do contrato"><input name="contractType" defaultValue={row?.contractType ?? ''} placeholder="Ex.: emprego CLT" required maxLength={100} /></Field>}</div>
    <Field label="Título"><input name="title" defaultValue={row?.title} required minLength={5} maxLength={120} /></Field>
    <div className="form-grid"><Field label="Categoria"><select name="categoryId" required defaultValue={row?.categoryId ?? ''}><option value="">Selecione</option>
      {categories.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></Field>
      <Field label="Bairro ou localidade"><select name="neighborhoodId" required defaultValue={row?.neighborhoodId ?? ''}><option value="">Selecione</option>
        {areas.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></Field>
      <Field label="Quantidade de posições"><input name="positions" type="number" min="1" max="200" required defaultValue={row?.positions ?? 1} /></Field></div>
    <Field label="Descrição das atividades"><textarea name="description" required minLength={20} maxLength={4500} rows={5} defaultValue={row?.description} /></Field>
    <Field label="Requisitos (opcional)"><textarea name="requirements" maxLength={2000} rows={3} defaultValue={row?.requirements ?? ''} /></Field>
    <div className="form-grid two"><Field label="Jornada ou turno (opcional)"><input name="schedule" defaultValue={row?.schedule ?? ''} maxLength={160} /></Field>
      {type === 'JOB' && <Field label="Benefícios (opcional)"><input name="benefits" defaultValue={row?.benefits ?? ''} maxLength={700} /></Field>}</div>
    <div className="form-grid">
      <Field label="Remuneração"><select value={mode} onChange={(event) => setMode(event.target.value as Opportunity['payDisclosure'])}>
        <option value="NEGOTIABLE">A combinar</option>{type === 'JOB' && <option value="NOT_DISCLOSED">Não divulgada</option>}<option value="FIXED">Valor fixo</option><option value="RANGE">Faixa de valores</option>
      </select></Field>
      {(mode === 'FIXED' || mode === 'RANGE') && <>
        <Field label="Unidade"><select name="payUnit" required defaultValue={row?.payUnit ?? ''}><option value="">Selecione</option>
          {Object.entries(payUnits).filter(([unit]) => type === 'JOB' || unit !== 'MONTH').map(([unit, label]) => <option value={unit} key={unit}>{label}</option>)}</select></Field>
        <Field label={mode === 'FIXED' ? 'Valor (R$)' : 'Valor mínimo (R$)'}><input name="payMin" type="number" min="0.01" max="99999999.99" step="0.01" required defaultValue={row?.payMin ?? ''} /></Field>
        {mode === 'RANGE' && <Field label="Valor máximo (R$)"><input name="payMax" type="number" min="0.01" max="99999999.99" step="0.01" required defaultValue={row?.payMax ?? ''} /></Field>}</>}
    </div>
    <div className="form-grid">
      <Field label="Prazo de candidatura" help={type === 'JOB' ? 'Até 30 dias. Horário de Nova Andradina.' : 'Até 15 dias, sem ultrapassar a execução.'}>
        <input type="datetime-local" name="expiresAt" required defaultValue={inputDate(row?.expiresAt)} /></Field>
      {type === 'GIG' && <>
        <Field label="Início da execução"><input type="datetime-local" name="startAt" required defaultValue={inputDate(row?.startAt)} /></Field>
        <Field label="Fim da execução"><input type="datetime-local" name="endAt" required defaultValue={inputDate(row?.endAt)} /></Field></>}
    </div>
    <Field label="Canal de candidatura"><select value={channel} onChange={(event) => setChannel(event.target.value as Opportunity['applicationChannel'])}>
      <option value="INTERNAL">Pelo Nova Oportunidades</option><option value="EXTERNAL">Pela fonte original</option></select></Field>
    {channel === 'EXTERNAL' && <div className="form-grid">
      <Field label="Nome da fonte original"><input name="sourceName" required maxLength={140} defaultValue={row?.sourceName ?? ''} /></Field>
      <Field label="Link HTTPS da fonte"><input name="sourceUrl" type="url" required defaultValue={row?.sourceUrl ?? ''} /></Field>
      <Field label="Data de publicação na fonte"><input name="sourcePublishedAt" type="date" required defaultValue={inputDate(row?.sourcePublishedAt).slice(0, 10)} /></Field>
    </div>}
    <Notice>A moderação revisa anúncios antes de torná-los públicos. Não inclua endereço residencial, taxa de candidatura ou documentos pessoais.</Notice>
    <ErrorNotice error={action.error} />
    <div className="actions">
      <Button type="submit" value="submit" disabled={action.isPending || loading}>Enviar para moderação</Button>
      {!row?.publishedAt && row?.status !== 'PENDING_REVIEW' && <Button type="submit" variant="outline" value="draft" disabled={action.isPending || loading}>Salvar rascunho</Button>}
    </div>
  </form>;
}

export function PublishPage() {
  const { id } = useParams();
  const { user } = useSession();
  const profile = useQuery({ queryKey: ['private', user?.id, 'profiles'], queryFn: () => get<Profiles>('/me/profiles') });
  const opportunity = useQuery({ queryKey: ['private', user?.id, 'own-opportunity', id], queryFn: () => get<Opportunity>('/me/opportunities/' + id), enabled: !!id });
  return <>
    <BackLink to="/painel/oportunidades">Meus anúncios</BackLink>
    <PageTitle title={id ? 'Editar oportunidade' : 'Publique uma oportunidade'} description="Informe as condições da vaga ou da atividade pontual." />
    <ErrorNotice error={profile.error ?? opportunity.error} />
    {profile.isPending || (id && opportunity.isPending) ? <Loading /> : profile.data && (!id || opportunity.data) && (
      profile.data.contractor ? <PublicationForm key={id ?? 'new'} row={opportunity.data} enterprise={profile.data.contractor.type === 'BUSINESS'} />
        : <Empty title="Configure seu perfil de contratante" action={<Button asChild><Link to="/painel/perfil?tab=contratante&publicar=1">Abrir perfil de contratante</Link></Button>}>Escolha se você anuncia como pessoa física ou empresa.</Empty>
    )}
  </>;
}
function OwnOpportunity({ row }: { row: Opportunity }) {
  const action = useAction(({ endpoint, body }: { endpoint: string; body?: unknown }) => post('/opportunities/' + row.id + '/' + endpoint, body));
  const editable = ['DRAFT', 'REJECTED', 'PENDING_REVIEW', 'PUBLISHED', 'EXPIRED'].includes(row.status);
  return <article className="panel stack">
    <div className="list-row"><div><h2>{row.title}</h2><p>{row.type === 'JOB' ? 'Vaga' : 'Bico'} · {row.neighborhood.name} · prazo {date(row.expiresAt, true)}</p></div><Status value={row.status} /></div>
    {row.moderation?.[0] && <p className="muted">{row.moderation[0].reason}</p>}
    <div className="actions">
      {editable && <Button asChild variant="outline" size="small"><Link to={'/painel/oportunidades/' + row.id + '/editar'}>Editar anúncio</Link></Button>}
      {row.applicationChannel === 'INTERNAL' && row.publishedAt && <Button asChild variant="outline" size="small"><Link to={'/painel/oportunidades/' + row.id + '/candidatos'}>Candidaturas ({row._count?.applications ?? 0})</Link></Button>}
      {row.status === 'DRAFT' && <Button size="small" disabled={action.isPending} onClick={() => action.mutate({ endpoint: 'submit' })}>Enviar para moderação</Button>}
      {row.status === 'PUBLISHED' && <Button size="small" variant="danger" disabled={action.isPending} onClick={() => {
        if (confirm('Encerrar esta oportunidade e informar os candidatos pendentes?')) action.mutate({ endpoint: 'close' });
      }}>Encerrar oportunidade</Button>}
      {row.publishedAt && ['PUBLISHED', 'EXPIRED', 'CLOSED'].includes(row.status) && <Button asChild variant="ghost" size="small"><Link to={'/oportunidades/' + row.id}>Abrir página pública</Link></Button>}
    </div>
    {['PUBLISHED', 'EXPIRED'].includes(row.status) && <details><summary>Renovar prazo</summary><form className="actions" onSubmit={(event) => {
      event.preventDefault(); action.mutate({ endpoint: 'renew', body: { expiresAt: iso(field(new FormData(event.currentTarget), 'expiresAt')) } });
    }}><Field label="Novo prazo"><input type="datetime-local" name="expiresAt" required /></Field><Button type="submit" variant="outline" disabled={action.isPending}>Confirmar renovação</Button></form></details>}
    {['REJECTED', 'SUSPENDED'].includes(row.status) && <details><summary>Solicitar revisão</summary><form className="stack" onSubmit={(event) => {
      event.preventDefault(); action.mutate({ endpoint: 'appeal', body: { reason: field(new FormData(event.currentTarget), 'reason') } });
    }}><Field label="Justificativa"><textarea name="reason" rows={2} minLength={10} maxLength={1000} required /></Field><div><Button type="submit" variant="outline" disabled={action.isPending}>Enviar pedido de revisão</Button></div></form></details>}
    <ActionState action={action} />
  </article>;
}
export function OwnOpportunities() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'opportunities'], queryFn: () => get<Opportunity[]>('/me/opportunities') });
  return <><PageTitle title="Meus anúncios" description="Gerencie publicações e acompanhe as candidaturas."
    action={<Button asChild><Link to="/painel/oportunidades/nova"><Plus size={18} /> Publicar demanda</Link></Button>} />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Você ainda não publicou anúncios">Publique uma vaga ou um trabalho pontual para receber interessados.</Empty>}
    <div className="stack">{query.data?.map((row) => <OwnOpportunity key={row.id} row={row} />)}</div>
  </>;
}
