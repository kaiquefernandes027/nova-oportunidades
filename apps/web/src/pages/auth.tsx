import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowRight, KeyRound, MailCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { errorMessage, post, session } from '../api';
import { Button, ErrorNotice, Field, Notice, PageTitle } from '../ui';

const schema = z.object({
  email: z.email('Informe um e-mail válido.').or(z.literal('')),
  password: z.string(), code: z.string(), displayName: z.string(), adult: z.boolean(),
});
type Values = z.infer<typeof schema>;
type AuthResponse = { message: string; verificationUrl?: string; resetUrl?: string };

export function AuthPage({ mode }: { mode: 'login' | 'register' | 'recover' | 'verify' }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [result, setResult] = useState<AuthResponse>();
  const [error, setError] = useState<unknown>();
  const [running, setRunning] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  const reset = mode === 'recover' && !!token;
  const register = mode === 'register';
  const login = mode === 'login';
  const verify = mode === 'verify';
  const { register: bind, handleSubmit, getValues, setError: fieldError, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(schema), defaultValues: { adult: false, email: '', password: '', code: '', displayName: '' },
  });
  const next = location.state?.next;
  const safeNext = typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/painel';
  const title = login ? 'Entre na sua conta' : register ? 'Crie sua conta' : verify ? 'Verifique seu e-mail' : reset ? 'Defina uma nova senha' : 'Recupere seu acesso';
  const subtitle = login ? 'Acompanhe suas candidaturas, anúncios e solicitações.' : register ? 'Uma conta para encontrar trabalho, publicar anúncios e oferecer serviços.' : undefined;

  async function submit(data: Values) {
    setError(null);
    setResult(undefined);
    if (!reset && !verify && !data.email) { fieldError('email', { message: 'Preencha o e-mail.' }); return; }
    if ((login || register || reset) && data.password.length < 10) { fieldError('password', { message: 'Informe ao menos 10 caracteres.' }); return; }
    if (register && (!data.adult || data.displayName.trim().length < 2)) {
      if (!data.adult) fieldError('adult', { message: 'Confirme que você tem 18 anos ou mais.' });
      if (data.displayName.trim().length < 2) fieldError('displayName', { message: 'Informe seu nome.' });
      return;
    }
    try {
      if (login) {
        await session.login({ email: data.email, password: data.password, code: data.code.trim() || undefined });
        navigate(safeNext, { replace: true });
        return;
      }
      const output = verify ? await post<AuthResponse>('/auth/verify-email', { token })
        : reset ? await post<AuthResponse>('/auth/reset-password', { token, password: data.password })
          : register ? await post<AuthResponse>('/auth/register', { email: data.email, password: data.password, displayName: data.displayName, adult: data.adult })
            : await post<AuthResponse>('/auth/forgot-password', { email: data.email });
      setResult(output);
    } catch (err) { setError(err); if (login && errorMessage(err).includes('autenticador')) setShowCode(true); }
  }

  async function resend() {
    setError(null);
    const email = getValues('email');
    if (!z.email().safeParse(email).success) { fieldError('email', { message: 'Informe seu e-mail para reenviar o link.' }); return; }
    setRunning(true);
    try { setResult(await post<AuthResponse>('/auth/resend-verification', { email })); }
    catch (err) { setError(err); }
    finally { setRunning(false); }
  }

  return <section className="auth-page">
    <div className="panel auth-card">
      <span className="discovery-icon green">{verify ? <MailCheck size={25} /> : <KeyRound size={24} />}</span>
      <PageTitle title={title} description={subtitle} />
      <ErrorNotice error={error} />
      {result && <Notice kind="success">{result.message} {(result.verificationUrl || result.resetUrl) && <a className="text-link" href={result.verificationUrl || result.resetUrl}>Abrir link de demonstração</a>}</Notice>}
      {verify && !token ? <Notice kind="warning">Abra o link de verificação enviado ao seu e-mail.</Notice> : (!result || login) &&
        <form onSubmit={handleSubmit(submit)} className="stack" noValidate>
          {register && <Field label="Nome de exibição" error={errors.displayName?.message}><input {...bind('displayName')} autoComplete="name" maxLength={100} /></Field>}
          {!reset && !verify && <Field label="E-mail" error={errors.email?.message}><input {...bind('email')} type="email" autoComplete="email" maxLength={254} /></Field>}
          {(login || register || reset) && <Field label={reset ? 'Nova senha' : 'Senha'} error={errors.password?.message} help={login ? undefined : 'No mínimo 10 caracteres.'}>
            <input {...bind('password')} type="password" autoComplete={login ? 'current-password' : 'new-password'} maxLength={128} /></Field>}
          {register && <>
            <label className="checkbox"><input type="checkbox" {...bind('adult')} /> Tenho 18 anos ou mais.</label>
            {errors.adult && <Notice kind="error">{errors.adult.message}</Notice>}
            <p className="muted">Leia os <Link className="text-link" to="/termos">termos de uso</Link> e o <Link className="text-link" to="/privacidade">aviso de privacidade</Link>.</p>
          </>}
          {login && showCode && <Field label="Código do autenticador"><input {...bind('code')} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} /></Field>}
          {login && <Link className="text-link" to="/recuperar-senha">Esqueci minha senha</Link>}
          <Button type="submit" disabled={isSubmitting || running}>{login ? 'Entrar' : register ? 'Criar conta' : verify ? 'Confirmar e-mail' : reset ? 'Redefinir senha' : 'Enviar link'} <ArrowRight size={17} /></Button>
          {login && error instanceof Error && errorMessage(error).includes('Verifique') && <Button variant="outline" onClick={() => void resend()} disabled={running}>Reenviar verificação</Button>}
        </form>}
      <div className="auth-links">{login ? <>Ainda não tem conta? <Link className="text-link" to="/cadastro" state={{ next: safeNext }}>Cadastre-se</Link></> :
        <Link className="text-link" to="/entrar" state={{ next: safeNext }}>Voltar para entrar</Link>}</div>
    </div>
  </section>;
}

