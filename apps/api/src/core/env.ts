import { resolve } from 'node:path';
import { config } from 'dotenv';
import { z } from 'zod';
import { staffSecrets } from '../auth/staff-mfa';

// Source and both build directories are at the same depth below the project root.
export const projectRoot = resolve(__dirname, '../../../..');
config({ path: resolve(projectRoot, '.env'), quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url(),
  JWT_SECRET: z.string().min(32),
  STAFF_MFA_KEYS: staffSecrets,
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4310),
  API_HOST: z.string().default('127.0.0.1'),
  WEB_URL: z.url().default('http://127.0.0.1:4184'),
  WEB_ORIGIN: z.string().default('http://127.0.0.1:4184,http://localhost:4184'),
  TRUST_PROXY: z.stringbool().default(false),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
  DEMO_MODE: z.stringbool().default(false),
  SWAGGER_ENABLED: z.stringbool().default(false),
  MAIL_MODE: z.enum(['local', 'smtp']).default('smtp'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().default('Nova Oportunidades <nova@localhost>'),
  STORAGE_DRIVER: z.enum(['local', 'r2']).default('local'),
  MEDIA_DIRECTORY: z.string().default('.local/media'),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
});

type Environment = z.infer<typeof envSchema>;
let parsed: Environment | undefined;

export function environment(): Environment {
  if (parsed) return parsed;

  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Variáveis de ambiente inválidas: ${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  }

  const env = result.data;
  if (env.NODE_ENV === 'production' && (env.DEMO_MODE || env.MAIL_MODE === 'local' || env.STORAGE_DRIVER !== 'r2')) {
    throw new Error('Em produção, desative DEMO_MODE e configure e-mail SMTP e armazenamento R2.');
  }
  if (env.NODE_ENV === 'production' && (new URL(env.WEB_URL).protocol !== 'https:'
    || env.WEB_ORIGIN.split(',').some((origin) => !origin.trim().startsWith('https://')))) {
    throw new Error('Configure WEB_URL e WEB_ORIGIN com HTTPS em produção.');
  }
  if (env.MAIL_MODE === 'smtp' && !env.SMTP_HOST) throw new Error('Configure SMTP_HOST para usar e-mail SMTP.');
  if (env.MAIL_MODE === 'local' && !env.DEMO_MODE) throw new Error('MAIL_MODE local requer DEMO_MODE.');
  if (env.STORAGE_DRIVER === 'r2' && (!env.R2_ACCOUNT_ID || !env.R2_BUCKET || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY)) {
    throw new Error('Configure a conta, o bucket privado e as credenciais do R2.');
  }
  parsed = env;
  return env;
}

