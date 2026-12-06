import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get, post } from '../api';
import { ActionState, date, Status, useAction, useSession } from '../common';
import { Button, ErrorNotice, Field, PageTitle } from '../ui';

type Request = { id: string; type: string; status: string; createdAt: string; resolution?: string };
const types: Record<string, string> = { ACCESS: 'Acesso aos meus dados', CORRECTION: 'Correção de dados', DELETION: 'Exclusão de conta' };

export function PrivacyPage() {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private', user?.id, 'privacy'], queryFn: () => get<Request[]>('/me/privacy-requests'), enabled: !!user });
  const action = useAction((form: FormData) => post('/me/privacy-requests', { type: form.get('type'), details: String(form.get('details') ?? '').trim() || undefined }));
  return <section className="section-page info-page"><PageTitle title="Privacidade" description="Consulte como os dados do portal são usados e solicite atendimento." />
    <div className="panel stack prose-copy">
      <h2>Dados e visibilidade</h2><p>O portal usa nome, e-mail e dados de conta para controlar o acesso. As informações de anúncios aprovados e perfis optativos de prestadores ficam públicas.</p>
      <p>Candidaturas e pedidos de orçamento são acessíveis aos participantes. Um telefone só é divulgado mediante autorização específica no fluxo, ou em perfil público quando o titular opta por exibi-lo.</p>
      <h2>Solicitações de privacidade</h2><p>Você pode pedir acesso, correção ou exclusão de dados pelo painel abaixo. A equipe avalia a solicitação e registra uma resposta. Ao excluir a conta, o portal interrompe a exposição pública associada.</p>
    </div>
    {user ? <section className="panel stack"><h2>Registre uma solicitação</h2>
      <form className="stack" onSubmit={(event) => { event.preventDefault(); action.mutate(new FormData(event.currentTarget)); }}>
        <Field label="Tipo de solicitação"><select name="type">{Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="Detalhes (opcional)"><textarea name="details" rows={4} maxLength={1000} /></Field>
        <div><Button type="submit" disabled={action.isPending}>Registrar solicitação</Button></div>
      </form><ActionState action={action} success="Solicitação registrada." /><ErrorNotice error={query.error} />
      {!!query.data?.length && <><h3>Minhas solicitações</h3>{query.data.map((row) => <article className="bordered-row" key={row.id}>
        <div className="list-row"><strong>{types[row.type]} · {date(row.createdAt)}</strong><Status value={row.status} /></div>
        {row.resolution && <p className="pre-line">{row.resolution}</p>}
      </article>)}</>}
    </section> : <div><Button asChild><Link to="/entrar" state={{ next: '/privacidade' }}>Entrar para registrar solicitação</Link></Button></div>}
  </section>;
}

export function InformationPage({ kind }: { kind: 'safety' | 'terms' }) {
  const safety = kind === 'safety';
  return <section className="section-page info-page"><PageTitle title={safety ? 'Segurança no portal' : 'Termos de uso'} />
    <article className="panel stack prose-copy">
      {safety ? <>
        <span className="discovery-icon green"><ShieldCheck size={25} /></span>
        <h2>Proteja-se de golpes</h2><ul>
          <li>Não pague taxas ou depósitos para participar de uma seleção.</li>
          <li>Confirme a identidade do anunciante e a procedência do local antes de comparecer.</li>
          <li>Evite enviar documentos, dados bancários e endereço residencial durante o contato inicial.</li>
          <li>Use a opção de denúncia disponível na página da oportunidade ou do profissional.</li>
        </ul><p>A verificação de e-mail confirma o acesso ao endereço informado. As qualificações de prestadores são declaradas pelos próprios profissionais.</p>
      </> : <>
        <h2>Uso da plataforma</h2><p>O Nova Oportunidades reúne anúncios e profissionais de Nova Andradina, MS. O cadastro é destinado a maiores de 18 anos.</p>
        <h2>Publicações e responsabilidade</h2><p>Publique oportunidades legítimas, com condições claras. Publicações discriminatórias, enganosas e que cobrem pela candidatura podem ser removidas.</p>
        <p>As partes negociam, formalizam e executam o trabalho ou serviço. A plataforma facilita a descoberta e a comunicação entre os participantes.</p>
      </>}<Link className="text-link" to="/privacidade">Consulte o aviso de privacidade</Link>
    </article>
  </section>;
}
