import '@fontsource-variable/dm-sans';
import '@fontsource-variable/outfit';
import './styles.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { queryClient, session } from './api';
import { Require } from './common';
import { Layout } from './layout';
import { Catalog, Home } from './pages/public';
import { Button, Empty, Loading } from './ui';

const AdminLayout = lazy(() => import('./pages/admin').then((module) => ({ default: module.AdminLayout })));
const AdminMetrics = lazy(() => import('./pages/admin').then((module) => ({ default: module.AdminMetrics })));
const AdminReports = lazy(() => import('./pages/admin').then((module) => ({ default: module.AdminReports })));
const AdminUsers = lazy(() => import('./pages/admin').then((module) => ({ default: module.AdminUsers })));
const Governance = lazy(() => import('./pages/admin').then((module) => ({ default: module.Governance })));
const ReviewQueue = lazy(() => import('./pages/admin').then((module) => ({ default: module.ReviewQueue })));
const AuthPage = lazy(() => import('./pages/auth').then((module) => ({ default: module.AuthPage })));
const OpportunityDetail = lazy(() => import('./pages/details').then((module) => ({ default: module.OpportunityDetail })));
const ProviderDetail = lazy(() => import('./pages/details').then((module) => ({ default: module.ProviderDetail })));
const InformationPage = lazy(() => import('./pages/information').then((module) => ({ default: module.InformationPage })));
const PrivacyPage = lazy(() => import('./pages/information').then((module) => ({ default: module.PrivacyPage })));
const Applications = lazy(() => import('./pages/interactions').then((module) => ({ default: module.Applications })));
const Candidates = lazy(() => import('./pages/interactions').then((module) => ({ default: module.Candidates })));
const ServiceRequests = lazy(() => import('./pages/interactions').then((module) => ({ default: module.ServiceRequests })));
const Dashboard = lazy(() => import('./pages/panel').then((module) => ({ default: module.Dashboard })));
const Favorites = lazy(() => import('./pages/panel').then((module) => ({ default: module.Favorites })));
const Notifications = lazy(() => import('./pages/panel').then((module) => ({ default: module.Notifications })));
const PanelLayout = lazy(() => import('./pages/panel').then((module) => ({ default: module.PanelLayout })));
const ProfilePage = lazy(() => import('./pages/profile').then((module) => ({ default: module.ProfilePage })));
const OwnOpportunities = lazy(() => import('./pages/publish').then((module) => ({ default: module.OwnOpportunities })));
const PublishPage = lazy(() => import('./pages/publish').then((module) => ({ default: module.PublishPage })));

function RecoverPage() {
  const { hash } = useLocation();
  return <AuthPage key={hash} mode="recover" />;
}

function App() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return <Routes><Route element={<Layout />}>
    <Route index element={<Home />} />
    <Route path="catalogo" element={<Catalog key="all" mode="ALL" />} />
    <Route path="vagas" element={<Catalog key="jobs" mode="JOB" />} />
    <Route path="bicos" element={<Catalog key="gigs" mode="GIG" />} />
    <Route path="profissionais" element={<Catalog key="providers" mode="PROVIDER" />} />
    <Route path="oportunidades/:id" element={<OpportunityDetail />} />
    <Route path="profissionais/:id" element={<ProviderDetail />} />
    <Route path="entrar" element={<AuthPage key="login" mode="login" />} />
    <Route path="cadastro" element={<AuthPage key="register" mode="register" />} />
    <Route path="recuperar-senha" element={<RecoverPage />} />
    <Route path="verificar" element={<AuthPage key="verify" mode="verify" />} />
    <Route path="seguranca" element={<InformationPage kind="safety" />} />
    <Route path="termos" element={<InformationPage kind="terms" />} />
    <Route path="privacidade" element={<PrivacyPage />} />
    <Route path="painel" element={<Require><PanelLayout /></Require>}>
      <Route index element={<Dashboard />} />
      <Route path="perfil" element={<ProfilePage />} />
      <Route path="oportunidades" element={<OwnOpportunities />} />
      <Route path="oportunidades/nova" element={<PublishPage />} />
      <Route path="oportunidades/:id/editar" element={<PublishPage />} />
      <Route path="oportunidades/:id/candidatos" element={<Candidates />} />
      <Route path="candidaturas" element={<Applications />} />
      <Route path="solicitacoes" element={<ServiceRequests />} />
      <Route path="notificacoes" element={<Notifications />} />
      <Route path="favoritos" element={<Favorites />} />
    </Route>
    <Route path="admin" element={<Require roles={['ADMIN', 'MODERATOR']}><AdminLayout /></Require>}>
      <Route index element={<Require roles={['ADMIN']}><AdminMetrics /></Require>} />
      <Route path="moderacao" element={<ReviewQueue />} />
      <Route path="denuncias" element={<AdminReports />} />
      <Route path="usuarios" element={<Require roles={['ADMIN']}><AdminUsers /></Require>} />
      <Route path="governanca" element={<Require roles={['ADMIN']}><Governance /></Require>} />
    </Route>
    <Route path="inicio" element={<Navigate to="/" replace />} />
    <Route path="*" element={<Empty title="Página não encontrada" action={<Button asChild><Link to="/">Voltar ao início</Link></Button>} />} />
  </Route></Routes>;
}

session.start();
createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}><BrowserRouter><Suspense fallback={<Loading />}><App /></Suspense></BrowserRouter></QueryClientProvider></StrictMode>,
);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}


