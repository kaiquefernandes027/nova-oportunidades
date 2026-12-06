import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get, http, patch, post, session } from '../api';
import { ActionState, Status, useAction, useLists, useSession } from '../common';
import type { Decision, PublicationStatus, User } from '../types';
import { Button, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import { uploadImage } from './details';

type Worker = { summary: string; experience: string; availability: string; privatePhone: string | null };
type Contractor = { type: 'INDIVIDUAL' | 'BUSINESS'; publicName: string };
type ProviderFormData = {
  id: string; displayName: string; bio: string; availability: string; qualifications: string;
  indicativePrice: string | null; phone: string | null; publicContactOptIn: boolean; status: PublicationStatus;
  categories: { categoryId: string }[]; areas: { neighborhoodId: string }[]; moderation: Decision[]; media: { id: string }[];
};
export type Profiles = { worker: Worker | null; contractor: Contractor | null; provider: ProviderFormData | null };

const put = async (path: string, data: unknown) => (await http.put(path, data)).data;
const values = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return new FormData(event.currentTarget);
};
const text = (data: FormData, key: string) => String(data.get(key) ?? '').trim();

export function PrivateImage({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['private', 'media', id], queryFn: async () => (await http.get<Blob>('/media/' + id + '/private', { responseType: 'blob' })).data });
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!query.data) return;
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return url ? <img src={url} alt="Imagem enviada" /> : query.isPending ? <Loading /> : <ErrorNotice error={query.error} />;
}

function WorkerForm({ row }: { row: Worker | null }) {
  const action = useAction((data: FormData) => put('/me/worker-profile', {
    summary: text(data, 'summary'), experience: text(data, 'experience'), availability: text(data, 'availability'), privatePhone: text(data, 'phone') || null,
  }));
  return <form className="panel stack" onSubmit={(event) => action.mutate(values(event))}>
    <h2>Perfil de trabalhador</h2><p>Resumo profissional para acompanhar suas candidaturas.</p>
    <Field label="Resumo e habilidades"><textarea name="summary" maxLength={1000} defaultValue={row?.summary} rows={4} /></Field>
    <Field label="Experiência"><textarea name="experience" maxLength={1800} defaultValue={row?.experience} rows={4} /></Field>
    <div className="form-grid two"><Field label="Disponibilidade"><input name="availability" maxLength={160} defaultValue={row?.availability} /></Field>
      <Field label="WhatsApp privado" help="Inclua 55 e DDD. Você decide em cada candidatura se quer liberar o contato."><input name="phone" type="tel" defaultValue={row?.privatePhone ?? ''} placeholder="+55 67 9…" /></Field></div>
    <div><Button type="submit" disabled={action.isPending}>Salvar perfil de trabalhador</Button></div><ActionState action={action} />
  </form>;
}

function ContractorForm({ row }: { row: Contractor | null }) {
  const [params] = useSearchParams();
  const action = useAction((data: FormData) => put('/me/contractor-profile', { type: data.get('type'), publicName: text(data, 'publicName') }));
  return <form className="panel stack" onSubmit={(event) => action.mutate(values(event))}>
    <h2>Perfil de contratante</h2><p>Escolha pessoa física para publicar bicos ou empresa para publicar vagas e bicos.</p>
    <div className="form-grid two"><Field label="Tipo de contratante"><select name="type" defaultValue={row?.type ?? 'INDIVIDUAL'}><option value="INDIVIDUAL">Pessoa física</option><option value="BUSINESS">Empresa</option></select></Field>
      <Field label="Nome público do anunciante"><input name="publicName" required minLength={2} maxLength={120} defaultValue={row?.publicName} /></Field></div>
    <div className="actions"><Button type="submit" disabled={action.isPending}>Salvar perfil de contratante</Button>
      {row && params.has('publicar') && <Button asChild variant="outline"><Link to="/painel/oportunidades/nova">Continuar publicação</Link></Button>}</div>
    <ActionState action={action} />
  </form>;
}

function ProviderForm({ row, name }: { row: ProviderFormData | null; name: string }) {
  const { categories, areas, error } = useLists();
  const action = useAction((data: FormData) => put('/me/provider-profile', {
    displayName: text(data, 'displayName'), bio: text(data, 'bio'), availability: text(data, 'availability'), qualifications: text(data, 'qualifications'),
    indicativePrice: text(data, 'indicativePrice') || null, phone: text(data, 'phone') || null, publicContactOptIn: data.has('publicContactOptIn'),
    categoryIds: data.getAll('categoryIds'), neighborhoodIds: data.getAll('neighborhoodIds'),
  }));
  const publish = useAction((path: string) => post('/me/provider-profile/' + path));
  const appeal = useAction((reason: string) => post('/providers/' + row?.id + '/appeal', { reason }));
  const image = useAction((file: File) => uploadImage(file, 'PORTFOLIO'));
  const remove = useAction((id: string) => http.delete('/media/' + id));
  const suspended = row?.status === 'SUSPENDED';
  return <section className="panel stack">
    <div className="list-row"><div><h2>Perfil de prestador</h2><p>Seu perfil aparece no catálogo após aprovação.</p></div>{row && <Status value={row.status} />}</div>
    {row?.moderation[0] && <Notice>{row.moderation[0].reason}</Notice>}
    <ErrorNotice error={error} />
    <form className="stack" onSubmit={(event) => action.mutate(values(event))}>
      <fieldset disabled={suspended} className="stack plain-fieldset">
        <div className="form-grid two">
          <Field label="Nome profissional"><input name="displayName" required minLength={2} maxLength={100} defaultValue={row?.displayName ?? name} /></Field>
          <Field label="Disponibilidade"><input name="availability" required minLength={3} maxLength={180} defaultValue={row?.availability} /></Field></div>
        <Field label="Descrição dos serviços"><textarea name="bio" required minLength={20} maxLength={2500} rows={4} defaultValue={row?.bio} /></Field>
        <Field label="Experiência e qualificações autodeclaradas"><textarea name="qualifications" maxLength={1200} rows={3} defaultValue={row?.qualifications} /></Field>
        <div className="form-grid two">
          <fieldset className="choices"><legend>Categorias de atuação</legend>{categories.map((category) => <label className="checkbox" key={category.id}>
            <input type="checkbox" name="categoryIds" value={category.id} defaultChecked={row?.categories.some((item) => item.categoryId === category.id)} /> {category.name}</label>)}</fieldset>
          <fieldset className="choices"><legend>Bairros atendidos</legend>{areas.map((area) => <label className="checkbox" key={area.id}>
            <input type="checkbox" name="neighborhoodIds" value={area.id} defaultChecked={row?.areas.some((item) => item.neighborhoodId === area.id)} /> {area.name}</label>)}</fieldset>
        </div>
        <div className="form-grid two">
          <Field label="Preço indicativo (opcional)"><input name="indicativePrice" maxLength={100} defaultValue={row?.indicativePrice ?? ''} placeholder="Ex.: R$ 100 por diária" /></Field>
          <Field label="WhatsApp (opcional)"><input name="phone" type="tel" defaultValue={row?.phone ?? ''} /></Field>
        </div>
        <label className="checkbox"><input name="publicContactOptIn" type="checkbox" defaultChecked={row?.publicContactOptIn} /> Autorizo publicar meu número de WhatsApp no catálogo. Visitantes poderão vê-lo.</label>
        <div><Button type="submit" disabled={action.isPending}>Salvar perfil de prestador</Button></div>
      </fieldset>
      <ActionState action={action} />
    </form>
    {row && <>
      <section className="stack gap-small"><h3>Portfólio</h3><p>Até seis imagens de trabalhos realizados, sem dados de clientes.</p>
        <div className="media-grid">{row.media.map(({ id }) => <div key={id} className="media-item"><PrivateImage id={id} />
          <Button size="small" variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(id)}>Remover imagem</Button></div>)}</div>
        {!suspended && <form className="actions" onSubmit={(event) => {
          const file = values(event).get('image');
          const form = event.currentTarget;
          if (file instanceof File && file.size) image.mutate(file, { onSuccess: () => form.reset() });
        }}><Field label="Adicionar imagem"><input name="image" type="file" required accept="image/jpeg,image/png,image/webp" /></Field>
          <Button type="submit" variant="outline" disabled={image.isPending}>Enviar imagem</Button></form>}
        <ActionState action={image} /><ActionState action={remove} />
      </section>
      <div className="actions">
        {row.status === 'DRAFT' && <Button disabled={publish.isPending} onClick={() => publish.mutate('submit')}>Enviar perfil para moderação</Button>}
        {(row.status === 'PUBLISHED' || row.status === 'PENDING_REVIEW') && <Button variant="outline" disabled={publish.isPending} onClick={() => publish.mutate('deactivate')}>Desativar perfil público</Button>}
        {row.status === 'PUBLISHED' && <Button asChild variant="outline"><Link to={'/profissionais/' + row.id}>Ver perfil público</Link></Button>}
      </div><ActionState action={publish} />
      {['REJECTED', 'SUSPENDED'].includes(row.status) && <form className="stack" onSubmit={(event) => appeal.mutate(text(values(event), 'reason'))}>
        <Field label="Justificativa para revisão"><textarea name="reason" required minLength={10} maxLength={1000} rows={2} /></Field>
        <div><Button type="submit" variant="outline" disabled={appeal.isPending}>Solicitar revisão</Button></div><ActionState action={appeal} success="Revisão solicitada." />
      </form>}
    </>}
  </section>;
}

export function ProfilePage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'trabalhador';
  const query = useQuery({ queryKey: ['private', user?.id, 'profiles'], queryFn: () => get<Profiles>('/me/profiles') });
  const account = useAction(async (displayName: string) => { session.setUser(await patch<User>('/me', { displayName })); });
  const tabs = { trabalhador: 'Trabalhador', contratante: 'Contratante', prestador: 'Prestador', conta: 'Minha conta' };
  return <><PageTitle title="Meu perfil" description="Gerencie como você participa da plataforma." />
    <nav aria-label="Tipos de perfil" className="profile-nav actions">
      {Object.entries(tabs).map(([id, label]) => <Button key={id} variant={tab === id ? 'solid' : 'outline'} onClick={() => setParams({ tab: id })} aria-pressed={tab === id}>{label}</Button>)}
    </nav>
    <ErrorNotice error={query.error} />
    {query.isPending && <Loading />}
    {query.data && (tab === 'conta' ? <form className="panel stack" onSubmit={(event) => account.mutate(text(values(event), 'displayName'))}>
      <h2>Dados da conta</h2><Field label="Nome de exibição"><input name="displayName" defaultValue={user?.displayName} required minLength={2} maxLength={100} /></Field>
      <Field label="E-mail confirmado"><input value={user?.email ?? ''} readOnly /></Field><div><Button type="submit" disabled={account.isPending}>Salvar dados</Button></div>
      <ActionState action={account} /><Link to="/privacidade" className="text-link">Gerenciar solicitações de privacidade</Link>
    </form> : tab === 'contratante' ? <ContractorForm row={query.data.contractor} />
      : tab === 'prestador' ? <ProviderForm row={query.data.provider} name={user?.displayName ?? ''} />
        : <WorkerForm row={query.data.worker} />)}
  </>;
}
