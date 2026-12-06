import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config } from 'dotenv';

config({ quiet: true });
const restoring = process.argv[2] === '--restore';
const file = process.argv[restoring ? 3 : 2];

function connect(value) {
  if (!value) throw new Error('Configure a URL do banco.');
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Use uma URL PostgreSQL.');
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!database) throw new Error('Informe o nome do banco na URL.');
  const environment = { ...process.env, PGHOST: url.hostname.replace(/^\[|\]$/g, ''), PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: database };
  if (url.searchParams.has('sslmode')) environment.PGSSLMODE = url.searchParams.get('sslmode');
  return environment;
}

function run(name, args, env) {
  const executable = process.env.PG_BIN ? resolve(process.env.PG_BIN, process.platform === 'win32' ? `${name}.exe` : name) : name;
  const result = spawnSync(executable, args, { env, stdio: 'inherit' });
  if (result.error?.code === 'ENOENT') throw new Error(`Disponibilize ${name} no PATH ou em PG_BIN.`);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${name} não concluiu a operação.`);
}

try {
  if (!file) throw new Error('Informe o caminho do arquivo .dump.');
  const path = resolve(file);
  const source = connect(process.env.DATABASE_URL);
  if (restoring) {
    const target = connect(process.env.NOVA_RESTORE_DATABASE_URL);
    if (target.PGHOST === source.PGHOST && target.PGPORT === source.PGPORT && target.PGDATABASE === source.PGDATABASE) {
      throw new Error('Use um banco vazio separado para a restauração.');
    }
    run('pg_restore', ['--exit-on-error', '--single-transaction', '--no-owner', '--no-acl', '--dbname', target.PGDATABASE, path], target);
  } else {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.part`;
    try {
      run('pg_dump', ['--format=custom', '--no-owner', '--no-acl', '--file', temporary], source);
      copyFileSync(temporary, path, constants.COPYFILE_EXCL);
    } finally { rmSync(temporary, { force: true }); }
  }
  console.log(restoring ? 'Restauração concluída.' : 'Backup concluído.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

