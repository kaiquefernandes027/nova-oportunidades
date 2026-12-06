import { ArrowUpRight, Bell, BriefcaseBusiness, LogOut, MapPin, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get, session } from './api';
import { allowed, useSession } from './common';
import { Button, ErrorNotice } from './ui';

export function Brand() {
  return <Link to="/" className="brand" aria-label="Nova Oportunidades, início">
    <span className="brand-mark"><BriefcaseBusiness size={21} strokeWidth={2} /></span>
    <span>Nova <strong>Oportunidades</strong></span>
  </Link>;
}

export function Layout() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>();
  const demo = useQuery({ queryKey: ['settings'], queryFn: () => get<{ demo: boolean }>('/settings') });
  return <>
    <a href="#conteudo" className="skip-link">Pular para o conteúdo</a>
    <header className="site-header">
      <div className="wrap header-row">
        <Brand />
        <nav className="primary-nav" aria-label="Principal">
          <NavLink to="/vagas">Vagas</NavLink><NavLink to="/bicos">Bicos</NavLink><NavLink to="/profissionais">Profissionais</NavLink>
        </nav>
        <div className="header-actions">
          {user ? <>
            <NavLink className="panel-link" to="/painel">Meu painel</NavLink>
            <Button asChild variant="ghost" size="icon"><Link to="/painel/notificacoes" aria-label="Notificações"><Bell size={19} /></Link></Button>
            <Button variant="ghost" size="icon" aria-label="Sair" onClick={() => void session.logout().then(() => navigate('/')).catch(setError)}><LogOut size={19} /></Button>
          </> : <Link className="panel-link" to="/entrar">Entrar</Link>}
          <Button asChild variant="warm" className="publicar"><Link to="/painel/oportunidades/nova"><Plus size={18} /> Publicar demanda</Link></Button>
        </div>
      </div>
    </header>
    <main id="conteudo" className="wrap main" tabIndex={-1}>
      <ErrorNotice error={error} />
      <Outlet />
    </main>
    <footer className="site-footer"><div className="wrap footer-grid">
      <div><Brand /><p className="icon-text"><MapPin size={16} /> Nova Andradina, MS</p>{demo.data?.demo && <p className="demo-text">Ambiente de demonstração com dados fictícios.</p>}</div>
      <nav aria-label="Informações"><Link to="/seguranca">Segurança <ArrowUpRight size={14} /></Link><Link to="/privacidade">Privacidade</Link><Link to="/termos">Termos de uso</Link>
        {allowed(user, 'ADMIN', 'MODERATOR') && <Link to={allowed(user, 'ADMIN') ? '/admin' : '/admin/moderacao'}>Administração</Link>}</nav>
    </div></footer>
  </>;
}

