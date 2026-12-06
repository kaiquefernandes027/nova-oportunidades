import { useQuery } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { get, patch } from '../api';
import { ActionState, date, OutcomeForm, Status, statusLabel, useAction, useSession } from '../common';
import { BackLink, Button, Empty, ErrorNotice, Field, Loading, PageTitle } from '../ui';
import type { Opportunity } from '../types';

type Application = {
  id: string; status: string; introduction: string; createdAt: string; outcomes: { result: boolean }[];
  opportunity: Pick<Opportunity, 'id' | 'title' | 'status' | 'publishedAt'>;
};
type Candidate = Omit<Application, 'opportunity'> & {
  name: string; profile: { summary?: string; experience?: string; availability?: string }; contact?: string;
};
type RequestRow = {
  id: string; status: string; description: string; sent: boolean; contact: string | null;
  requesterName: string; providerName: string; preferredDate: string | null; createdAt: string; neighborhood: { name: string }; outcomes: { result: boolean }[];
};

function Contact({ number }: { number: string }) {
  return <Button asChild size="small" variant="outline"><a href={'https://wa.me/' + number} target="_blank" rel="noopener noreferrer">
    <MessageCircle size={17} /> Abrir WhatsApp autorizado
  </a></Button>;
}

export function Applications() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'applications'], queryFn: () => get<Application[]>('/me/applications') });
  const action = useAction((id: string) => patch('/applications/' + id + '/status', { status: 'WITHDRAWN' }));
  return <><PageTitle title="Minhas candidaturas" description="Acompanhe o retorno de cada oportunidade." />
    <ErrorNotice error={query.error} /><ActionState action={action} success="Candidatura retirada." />
    {query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Nenhuma candidatura" action={<Button asChild><Link to="/catalogo">Explorar oportunidades</Link></Button>} />}
    <div className="stack">{query.data?.map((row) => <article className="panel stack" key={row.id}>
      <div className="list-row"><div><h2>{row.opportunity.title}</h2><p>Enviada em {date(row.createdAt)}</p></div><Status value={row.status} /></div>
      <p className="pre-line">{row.introduction}</p>
      <div className="actions">
        {row.opportunity.publishedAt && ['PUBLISHED', 'CLOSED', 'EXPIRED'].includes(row.opportunity.status) &&
          <Button asChild variant="outline" size="small"><Link to={'/oportunidades/' + row.opportunity.id}>Ver oportunidade</Link></Button>}
        {!row.outcomes.length && ['SUBMITTED', 'IN_REVIEW', 'CONTACT_REQUESTED', 'SELECTED'].includes(row.status) &&
          <Button variant="ghost" size="small" disabled={action.isPending} onClick={() => {
            if (confirm('Retirar esta candidatura?')) action.mutate(row.id);
          }}>Retirar candidatura</Button>}
      </div>
      {row.status === 'SELECTED' && <OutcomeForm data={{ type: 'APPLICATION', applicationId: row.id }} current={row.outcomes[0]?.result} />}
    </article>)}</div>
  </>;
}

const transitions: Record<string, string[]> = {
  SUBMITTED: ['IN_REVIEW', 'CONTACT_REQUESTED', 'SELECTED', 'NOT_SELECTED'],
  IN_REVIEW: ['CONTACT_REQUESTED', 'SELECTED', 'NOT_SELECTED'], CONTACT_REQUESTED: ['SELECTED', 'NOT_SELECTED'],
};
function CandidateCard({ row, open }: { row: Candidate; open: boolean }) {
  const action = useAction((status: string) => patch('/applications/' + row.id + '/status', { status }));
  return <article className="panel stack">
    <div className="list-row"><div><h2>{row.name}</h2><p>{date(row.createdAt, true)}</p></div><Status value={row.status} /></div>
    <p className="pre-line">{row.introduction}</p>
    {Object.values(row.profile).some(Boolean) && <dl className="description-list">
      {row.profile.summary && <><dt>Habilidades e resumo</dt><dd>{row.profile.summary}</dd></>}
      {row.profile.experience && <><dt>Experiência</dt><dd>{row.profile.experience}</dd></>}
      {row.profile.availability && <><dt>Disponibilidade</dt><dd>{row.profile.availability}</dd></>}
    </dl>}
    {row.contact && <div><Contact number={row.contact} /></div>}
    {open && transitions[row.status]?.length > 0 && <div className="actions">{transitions[row.status].map((status) =>
      <Button key={status} size="small" variant={status === 'SELECTED' ? 'solid' : 'outline'} disabled={action.isPending} onClick={() => action.mutate(status)}>
        {status === 'IN_REVIEW' ? 'Colocar em análise' : status === 'CONTACT_REQUESTED' ? 'Solicitar contato' : status === 'SELECTED' ? 'Selecionar' : 'Não selecionar'}
      </Button>)}</div>}
    <ActionState action={action} />
    {row.status === 'SELECTED' && <OutcomeForm data={{ type: 'APPLICATION', applicationId: row.id }} current={row.outcomes[0]?.result} />}
  </article>;
}

export function Candidates() {
  const { id } = useParams();
  const { user } = useSession();
  const query = useQuery({
    queryKey: ['private', user?.id, 'candidates', id], queryFn: () => get<{ title: string; status: string; expiresAt: string; items: Candidate[] }>('/opportunities/' + id + '/applications'),
  });
  return <><BackLink to="/painel/oportunidades">Meus anúncios</BackLink><PageTitle title="Candidaturas recebidas" description={query.data?.title} />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.items.length === 0 && <Empty title="Nenhuma candidatura recebida" />}
    <div className="stack">{query.data?.items.map((row) => <CandidateCard row={row} key={row.id}
      open={query.data.status === 'PUBLISHED' && new Date(query.data.expiresAt) > new Date()} />)}</div>
  </>;
}

function RequestCard({ row }: { row: RequestRow }) {
  const action = useAction((input: { status: string; phone?: string }) => patch('/service-requests/' + row.id + '/status', input));
  return <article className="panel stack">
    <div className="list-row"><div><h2>{row.sent ? row.providerName : row.requesterName}</h2><p>{row.sent ? 'Enviada' : 'Recebida'} · {row.neighborhood.name}{row.preferredDate ? ' · ' + date(row.preferredDate) : ''}</p></div><Status value={row.status} /></div>
    <p className="pre-line">{row.description}</p>
    {row.contact && <div><Contact number={row.contact} /></div>}
    {!row.sent && row.status === 'PENDING' && <form className="stack" onSubmit={(event) => {
      event.preventDefault(); action.mutate({ status: 'ACCEPTED', phone: String(new FormData(event.currentTarget).get('phone')) });
    }}>
      <Field label="WhatsApp para este orçamento" help="Ao aceitar, você autoriza o compartilhamento deste número com o solicitante."><input name="phone" type="tel" placeholder="+55 67 9…" required /></Field>
      <div className="actions"><Button type="submit" disabled={action.isPending}>Aceitar e compartilhar contato</Button>
        <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate({ status: 'DECLINED' })}>Recusar solicitação</Button></div>
    </form>}
    {row.sent && ['PENDING', 'ACCEPTED'].includes(row.status) && !row.outcomes.length && <div><Button variant="outline" size="small" disabled={action.isPending} onClick={() => {
      if (confirm('Cancelar esta solicitação?')) action.mutate({ status: 'CANCELLED' });
    }}>Cancelar solicitação</Button></div>}
    <ActionState action={action} />
    {['ACCEPTED', 'COMPLETED_REPORTED'].includes(row.status) && <OutcomeForm data={{ type: 'SERVICE', serviceRequestId: row.id }} current={row.outcomes[0]?.result} />}
  </article>;
}

export function ServiceRequests() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'requests'], queryFn: () => get<RequestRow[]>('/me/service-requests') });
  return <><PageTitle title="Solicitações de orçamento" description="Consulte os pedidos enviados e recebidos." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Nenhuma solicitação" action={<Button asChild><Link to="/profissionais">Encontrar profissionais</Link></Button>} />}
    <div className="stack">{query.data?.map((row) => <RequestCard row={row} key={row.id} />)}</div>
  </>;
}
