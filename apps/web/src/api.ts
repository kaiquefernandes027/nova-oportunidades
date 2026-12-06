import axios from 'axios';
import { QueryClient } from '@tanstack/react-query';
import type { User } from './types';

type Session = { user: User; accessToken: string };
type State = { user: User | null; loading: boolean };
type Retriable = { _retried?: boolean };
const listeners = new Set<() => void>();
let state: State = { user: null, loading: true };
let accessToken: string | null = null;
let renewing: Promise<Session | null> | undefined;
let started = false;

const baseURL = '/api/v1';
const sessionHttp = axios.create({ baseURL, withCredentials: true, timeout: 18000 });
export const http = axios.create({ baseURL, withCredentials: true, timeout: 25000 });
export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30000, retry: false, refetchOnWindowFocus: false } } });
export const get = async <T>(path: string, params?: object): Promise<T> => (await http.get<T>(path, { params })).data;
export const post = async <T>(path: string, data?: unknown): Promise<T> => (await http.post<T>(path, data)).data;
export const patch = async <T>(path: string, data?: unknown): Promise<T> => (await http.patch<T>(path, data)).data;

function update(session: Session | null) {
  accessToken = session?.accessToken ?? null;
  state = { user: session?.user ?? null, loading: false };
  listeners.forEach((listener) => listener());
}

async function renew() {
  if (renewing) return renewing;
  const request = async () => {
    try {
      const { data } = await sessionHttp.post<Session>('/auth/refresh');
      update(data);
      return data;
    } catch {
      if (state.user) queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'private' });
      update(null);
      return null;
    }
  };
  const coordinated = async () => navigator.locks ? await navigator.locks.request('nova-oportunidades-session', request) : await request();
  renewing = coordinated().finally(() => { renewing = undefined; });
  return renewing;
}

http.interceptors.request.use((config) => {
  if (accessToken) config.headers.set('Authorization', `Bearer ${accessToken}`);
  return config;
});
http.interceptors.response.use((result) => result, async (error) => {
  const config = error.config as (typeof error.config & Retriable) | undefined;
  if (error.response?.status !== 401 || !config || config._retried || !config.headers?.get('Authorization') || !state.user) throw error;
  config._retried = true;
  const original = config.headers.get('Authorization');
  if (original === `Bearer ${accessToken}` && !(await renew())) throw error;
  return http(config);
});

export const session = {
  subscribe(callback: () => void) { listeners.add(callback); return () => { listeners.delete(callback); }; },
  snapshot: () => state,
  start() { if (!started) { started = true; void renew(); } },
  async login(credentials: { email: string; password: string; code?: string }) {
    if (renewing) await renewing;
    const { data } = await sessionHttp.post<Session>('/auth/login', credentials);
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'private' });
    update(data);
    return data.user;
  },
  async logout() {
    if (renewing) await renewing;
    await sessionHttp.post('/auth/logout');
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] === 'private' });
    update(null);
  },
  setUser(user: User) { if (accessToken) update({ user, accessToken }); },
};

export function errorMessage(error: unknown) {
  if (axios.isAxiosError<{ message?: string }>(error)) return error.response?.data?.message ?? 'A conexão falhou. Tente novamente.';
  return error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
}



