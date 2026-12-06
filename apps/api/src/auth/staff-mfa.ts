import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const pattern = /^[A-Z2-7]{32}$/;
export const staffSecrets = z.string().default('{}').transform((value, context) => {
  const schema = z.record(z.email(), z.string().regex(pattern));
  try { return schema.parse(JSON.parse(value)); }
  catch { context.addIssue({ code: 'custom', message: 'Use um objeto JSON com e-mails e chaves Base32 de 32 caracteres.' }); return z.NEVER; }
});

function decode(secret: string) {
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const character of secret) {
    value = (value << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
  }
  return Buffer.from(bytes);
}

export function totp(secret: string, counter: bigint, digits = 6) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac('sha1', decode(secret)).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % (10 ** digits);
  return value.toString().padStart(digits, '0');
}

export function matchingCounter(secret: string, code: string, now: number) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = BigInt(Math.floor(now / 30_000));
  const received = Buffer.from(code);
  return [current, current - 1n].find((counter) => counter >= 0n && timingSafeEqual(Buffer.from(totp(secret, counter)), received)) ?? null;
}

export function staffRequiresMfa(mode: 'development' | 'test' | 'production', secret?: string) {
  return mode === 'production' || !!secret;
}
