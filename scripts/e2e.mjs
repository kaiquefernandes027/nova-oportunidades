import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { config } from 'dotenv';
import pg from 'pg';

config({ quiet: true });
const npm = process.env.npm_execpath;
const local = resolve('.local');

function findPort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(String(port)));
    });
  });
}

async function testDatabase() {
  const normal = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
  const testUrl = process.env.NOVA_TEST_DATABASE_URL;
  if (testUrl) {
    const parsed = new URL(testUrl);
    if (normal && parsed.host === normal.host && parsed.pathname === normal.pathname) {
      throw new Error('Use um banco exclusivo para os testes de integração.');
    }
    return { url: parsed.toString(), cleanup: async () => {} };
  }
  if (!normal || !['localhost', '127.0.0.1', '[::1]'].includes(normal.hostname)) {
    throw new Error('Defina NOVA_TEST_DATABASE_URL com a URL de um banco de testes separado.');
  }
  const databaseName = 'nova_test_' + randomBytes(6).toString('hex');
  const connectionString = normal.toString();
  const run = async (sql) => {
    const client = new pg.Client({ connectionString });
    await client.connect();
    try { await client.query(sql); }
    finally { await client.end(); }
  };
  await run('CREATE DATABASE ' + databaseName);
  normal.pathname = '/' + databaseName;
  return { url: normal.toString(), cleanup: () => run('DROP DATABASE ' + databaseName + ' WITH (FORCE)') };
}

function run(args, env) {
  const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    throw new Error('A etapa de teste encerrou com falha.');
  }
}

function service(entry, args, cwd, env) {
  const child = spawn(process.execPath, [entry, ...args], { cwd, env, stdio: ['ignore', 'ignore', 'inherit'] });
  let error;
  child.once('error', (cause) => { error = cause; });
  return {
    async ready(url) {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (error || child.exitCode !== null || child.signalCode !== null) {
          throw error ?? new Error('O servidor de teste encerrou antes de responder.');
        }
        const response = await fetch(url, { signal: AbortSignal.timeout(600) }).catch(() => null);
        if (response?.ok) { await response.body?.cancel(); return; }
        await response?.body?.cancel();
        await delay(250);
      }
      throw new Error('O servidor de teste não respondeu em ' + url);
    },
    stop() {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return Promise.resolve();
      return new Promise((resolve) => {
        child.once('exit', resolve);
        child.kill('SIGKILL');
      });
    },
  };
}

let database;
let mediaDirectory;
const running = [];
try {
  database = await testDatabase();
  await mkdir(local, { recursive: true });
  mediaDirectory = await mkdtemp(join(local, 'media-e2e-'));
  const [apiPort, webPort] = await Promise.all([findPort(), findPort()]);
  const origin = 'http://127.0.0.1:' + webPort;
  const env = {
    ...process.env, DATABASE_URL: database.url, NODE_ENV: 'test', DEMO_MODE: 'true', MAIL_MODE: 'local',
    JWT_SECRET: randomBytes(42).toString('hex'), WEB_URL: origin, WEB_ORIGIN: origin, API_PORT: apiPort, API_HOST: '127.0.0.1',
    NOVA_API_PORT: apiPort, NOVA_WEB_PORT: webPort, SWAGGER_ENABLED: 'true', TRUST_PROXY: 'true', TRUST_PROXY_HOPS: '1',
    STAFF_MFA_KEYS: JSON.stringify({ 'operador-mfa@nova.example': 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }),
    STORAGE_DRIVER: 'local', MEDIA_DIRECTORY: mediaDirectory,
  };

  run([npm, 'run', 'build'], { ...env, NODE_ENV: 'production' });
  run([npm, 'run', 'db:deploy'], env);
  run([npm, 'run', 'db:seed'], env);

  const api = service(resolve('apps/api/dist/main.js'), [], resolve('.'), env);
  const web = service(resolve('node_modules/vite/bin/vite.js'), ['preview', '--host', '127.0.0.1', '--strictPort', '--bypass-lock'], resolve('apps/web'), env);
  running.push(api, web);
  await Promise.all([api.ready('http://127.0.0.1:' + apiPort + '/api/v1/health'), web.ready(origin)]);
  run([resolve('node_modules/@playwright/test/cli.js'), 'test', ...process.argv.slice(2)], env);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode ||= 1;
} finally {
  try {
    await Promise.all(running.map((server) => server.stop()));
    if (database) await database.cleanup();
    if (mediaDirectory && dirname(mediaDirectory) === local) await rm(mediaDirectory, { recursive: true, force: true });
  } catch {
    console.error('Não foi possível limpar os dados temporários dos testes.');
    process.exitCode = 1;
  }
}
