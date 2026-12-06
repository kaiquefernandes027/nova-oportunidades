import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, CalendarDays, ExternalLink, Flag, MapPin, MessageCircle, Share2, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useParams } from 'react-router-dom';
import { z } from 'zod';
import { get, http, post } from '../api';
import { ActionState, date, pay, Status, useAction, useSession } from '../common';
import type { Opportunity, Provider, Target } from '../types';
import { BackLink, Badge, Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';

function Share() {
  const url = location.href;
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  return <div className="stack gap-small">
    <div className="actions"><Button variant="outline" onClick={() => { if (!navigator.clipboard) { setError(true); return; } void navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(() => setError(true)); }}><Share2 size={17} /> Copiar link</Button>
      <Button asChild variant="ghost"><a href={'https://wa.me/?text=' + encodeURIComponent(url)} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} /> Compartilhar no WhatsApp</a></Button></div>
    {copied && <span role="status" className="muted">Link copiado.</span>}
    {error && <Field label="Link para compartilhar"><input value={url} readOnly onFocus={(event) => event.currentTarget.select()} /></Field>}
  </div>;
}
function LoginLink({ children }: { children: string }) {
  const location = useLocation();
  return <Button asChild><Link to="/entrar" state={{ next: location.pathname }}>{children}</Link></Button>;
}
export async function uploadImage(file: File, purpose: 'EVIDENCE' | 'PORTFOLIO') {
  if (file.size > 5 * 1024 * 1024) throw new Error('Use uma imagem de até 5 MB.');
  const data = new FormData();
  data.append('purpose', purpose);
  data.append('file', file);
  const record = await post<{ id: string }>('/media/upload', data);
  try { await post('/media/' + record.id + '/confirm'); }
  catch (error) { await http.delete('/media/' + record.id).catch(() => undefined); throw error; }
  return record.id;
}
const reasons = { FRAUD: 'Fraude ou golpe', FEE: 'Cobrança indevida', DISCRIMINATION: 'Discriminação', ABUSE: 'Conteúdo abusivo',
  CLOSED: 'Oportunidade encerrada', INCORRECT: 'Informação incorreta', OTHER: 'Outro motivo' };
function ReportForm({ target }: { target: Target }) {
  const { user } = useSession();
  const action = useAction(async (form: FormData) => {
    const evidence = form.get('evidence');
    if (String(form.get('description') ?? '').trim().length < 10) throw new Error('Descreva o motivo com ao menos 10 caracteres.');
    const evidenceId = evidence instanceof File && evidence.size ? await uploadImage(evidence, 'EVIDENCE') : undefined;
    try { return await post('/reports', { target, reason: form.get('reason'), description: form.get('description'), evidenceId }); }
    catch (error) { if (evidenceId) await http.delete('/media/' + evidenceId).catch(() => undefined); throw error; }
  });
  return <details className="panel report-box">
    <summary><Flag size={17} /> Denunciar conteúdo</summary>
    {!user ? <LoginLink>Entre para denunciar</LoginLink> : action.isSuccess ? <ActionState action={action} success="Denúncia recebida. A equipe de moderação vai analisar o conteúdo." /> :
      <form className="stack" onSubmit={(event) => { event.preventDefault(); action.mutate(new FormData(event.currentTarget)); }}>
        <Field label="Motivo"><select name="reason">{Object.entries(reasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="Descrição"><textarea name="description" required minLength={10} maxLength={2000} rows={4} /></Field>
        <Field label="Evidência privada (opcional)" help="JPG, PNG ou WebP de até 5 MB, visível à moderação."><input name="evidence" type="file" accept="image/jpeg,image/png,image/webp" /></Field>
        <Button type="submit" disabled={action.isPending}>Enviar denúncia</Button>
        <ActionState action={action} />
      </form>}
  </details>;
}
const applicationSchema = z.object({ introduction: z.string().trim().min(10, 'Escreva ao menos 10 caracteres.').max(1200), shareContact: z.boolean() });
function Apply({ id }: { id: string }) {
  const { user } = useSession();
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(applicationSchema), defaultValues: { introduction: '', shareContact: false } });
  const action = useAction((data: z.infer<typeof applicationSchema>) => post('/opportunities/' + id + '/applications', data));
  const own = useQuery({ queryKey: ['private', user?.id, 'applications'], queryFn: () => get<{ opportunityId: string }[]>('/me/applications'), enabled: !!user });
  if (!user) return <LoginLink>Entre para se candidatar</LoginLink>;
  if (own.isPending) return <Loading />;
  if (action.isSuccess || own.data?.some((row) => row.opportunityId === id)) {
    return <Notice kind="success">Candidatura registrada. <Link className="text-link" to="/painel/candidaturas">Acompanhar candidatura</Link></Notice>;
  }
  return <form className="stack" onSubmit={handleSubmit((data) => action.mutate(data))}>
    <Field label="Apresentação" error={errors.introduction?.message}><textarea {...register('introduction')} rows={5} maxLength={1200} placeholder="Conte brevemente sobre sua experiência e disponibilidade." /></Field>
    <label className="checkbox"><input type="checkbox" {...register('shareContact')} /> Autorizo compartilhar meu telefone privado com este anunciante após a solicitação de contato ou seleção.</label>
    <Button type="submit" disabled={action.isPending}>Enviar candidatura</Button><ActionState action={action} />
  </form>;
}
function FavoriteButton({ row }: { row: Opportunity }) {
  const { user } = useSession();
  const favorites = useQuery({ queryKey: ['private', user?.id, 'favorites'], queryFn: () => get<{ id: string }[]>('/me/favorites'), enabled: !!user });
  const saved = favorites.data?.some((item) => item.id === row.id);
  const action = useAction(() => saved ? http.delete('/me/favorites/' + row.id) : post('/me/favorites/' + row.id));
  if (!user || (!saved && row.status !== 'PUBLISHED')) return null;
  return <><Button variant="ghost" onClick={() => action.mutate()} disabled={favorites.isPending || action.isPending}><Bookmark size={17} /> {saved ? 'Remover dos salvos' : 'Salvar oportunidade'}</Button><ActionState action={action} success="" /></>;
}

export function OpportunityDetail() {
  const { id } = useParams();
  const details = useQuery({ queryKey: ['opportunity', id], queryFn: () => get<Opportunity>('/opportunities/' + id) });
  if (details.isPending) return <Loading />;
  if (!details.data) return <div className="section-page"><BackLink to="/catalogo">Voltar ao catálogo</BackLink><Empty title="Oportunidade indisponível"><ErrorNotice error={details.error} /></Empty></div>;
  const row = details.data;
  return <article className="section-page">
    <BackLink to={row.type === 'JOB' ? '/vagas' : '/bicos'}>Voltar ao catálogo</BackLink>
    <div className="detail-grid">
      <div className="panel stack detail-main">
        <div className="actions"><Badge kind={row.type === 'JOB' ? 'good' : 'warm'}>{row.type === 'JOB' ? 'Vaga' : 'Bico'}</Badge><Status value={row.status} />
          {row.applicationChannel === 'EXTERNAL' && <Badge>Oportunidade externa</Badge>}</div>
        <PageTitle title={row.title} description={row.applicationChannel === 'EXTERNAL' ? row.sourceName ?? undefined : row.author?.contractor?.publicName} />
        <div className="detail-facts"><span className="icon-text"><MapPin size={17} /> {row.neighborhood.name}</span>
          <span className="icon-text"><Users size={17} /> {row.positions} {row.positions === 1 ? 'posição' : 'posições'}</span>
          <span className="icon-text"><CalendarDays size={17} /> Prazo até {date(row.expiresAt, true)}</span></div>
        <strong className="pay-detail">{pay(row)}</strong>
        <dl className="description-list">
          <dt>Atividades</dt><dd>{row.description}</dd>
          {row.requirements && <><dt>Requisitos</dt><dd>{row.requirements}</dd></>}
          {row.schedule && <><dt>Horário e jornada</dt><dd>{row.schedule}</dd></>}
          {row.benefits && <><dt>Benefícios</dt><dd>{row.benefits}</dd></>}
          {row.contractType && <><dt>Modalidade</dt><dd>{row.contractType}</dd></>}
          {row.startAt && <><dt>Período previsto</dt><dd>{date(row.startAt, true)} a {date(row.endAt, true)}</dd></>}
          {row.sourcePublishedAt && <><dt>Publicação da fonte original</dt><dd>{date(row.sourcePublishedAt)}</dd></>}
        </dl>
        <Share /><FavoriteButton row={row} />
      </div>
      <aside className="stack">
        <section className="panel stack"><h2>Participar</h2>
          {row.status !== 'PUBLISHED' ? <Notice kind="warning">Esta oportunidade está {row.status === 'EXPIRED' ? 'expirada' : 'encerrada'}.</Notice>
            : row.sourceUrl ? <><p>A candidatura acontece no canal original.</p><Button asChild><a href={row.sourceUrl} target="_blank" rel="noopener noreferrer">Abrir fonte original <ExternalLink size={16} /></a></Button></>
              : <Apply id={row.id} />}
          <Link className="text-link" to="/seguranca">Veja como evitar golpes</Link>
        </section>
        <ReportForm target={{ type: 'OPPORTUNITY', id: row.id }} />
      </aside>
    </div>
  </article>;
}

function RequestForm({ row }: { row: Provider }) {
  const { user } = useSession();
  const action = useAction((form: FormData) => {
    const preferred = String(form.get('preferredDate') ?? '');
    return post('/providers/' + row.id + '/requests', {
      neighborhoodId: form.get('neighborhoodId'), description: form.get('description'),
      preferredDate: preferred ? preferred + 'T12:00:00-04:00' : null, phone: form.get('phone'),
    });
  });
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); action.mutate(new FormData(event.currentTarget)); }
  if (!user) return <LoginLink>Entre para pedir orçamento</LoginLink>;
  if (action.isSuccess) return <Notice kind="success">Solicitação enviada. <Link className="text-link" to="/painel/solicitacoes">Acompanhar solicitações</Link></Notice>;
  return <form className="stack" onSubmit={submit}>
    <Field label="Bairro atendido"><select name="neighborhoodId" required><option value="">Selecione</option>{row.areas.map(({ neighborhood }) => <option key={neighborhood.id} value={neighborhood.id}>{neighborhood.name}</option>)}</select></Field>
    <Field label="Descreva o serviço"><textarea name="description" required minLength={15} maxLength={1600} rows={4} placeholder="Descreva o que você precisa, sem informar o endereço completo." /></Field>
    <Field label="Data desejada (opcional)"><input name="preferredDate" type="date" /></Field>
    <Field label="WhatsApp autorizado" help="Inclua 55 e o DDD. O profissional só recebe este número após aceitar."><input name="phone" type="tel" required placeholder="+55 67 9…" /></Field>
    <Button type="submit" disabled={action.isPending}>Enviar solicitação</Button><ActionState action={action} />
  </form>;
}

export function ProviderDetail() {
  const { id } = useParams();
  const details = useQuery({ queryKey: ['provider', id], queryFn: () => get<Provider>('/providers/' + id) });
  if (details.isPending) return <Loading />;
  if (!details.data) return <div className="section-page"><BackLink to="/profissionais">Voltar ao catálogo</BackLink><Empty title="Perfil indisponível"><ErrorNotice error={details.error} /></Empty></div>;
  const row = details.data;
  return <article className="section-page">
    <BackLink to="/profissionais">Voltar ao catálogo</BackLink>
    <div className="detail-grid">
      <div className="panel stack detail-main">
        <div className="actions">{row.categories.map(({ category }) => <Badge key={category.id} kind="good">{category.name}</Badge>)}</div>
        <PageTitle title={row.displayName} description="Profissional em Nova Andradina, MS" />
        <dl className="description-list"><dt>Sobre o profissional</dt><dd>{row.bio}</dd><dt>Disponibilidade</dt><dd>{row.availability}</dd>
          <dt>Regiões atendidas</dt><dd>{row.areas.map(({ neighborhood }) => neighborhood.name).join(', ')}</dd>
          {row.qualifications && <><dt>Qualificações autodeclaradas</dt><dd>{row.qualifications}</dd></>}
          {row.indicativePrice && <><dt>Preço indicativo</dt><dd>{row.indicativePrice}</dd></>}</dl>
        {row.media.length > 0 && <section className="stack"><h2>Portfólio</h2><div className="media-grid">{row.media.map(({ id }, i) => <img key={id} loading="lazy" src={'/api/v1/media/' + id} alt={'Imagem ' + (i + 1) + ' do portfólio de ' + row.displayName} />)}</div></section>}
        <Share />
      </div>
      <aside className="stack"><section className="panel stack"><h2>Solicitar orçamento</h2><RequestForm key={row.id} row={row} />
        {row.publicPhone && <Button asChild variant="outline"><a href={'https://wa.me/' + row.publicPhone} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} /> WhatsApp público</a></Button>}
      </section><ReportForm target={{ type: 'PROVIDER', id: row.id }} /></aside>
    </div>
  </article>;
}

