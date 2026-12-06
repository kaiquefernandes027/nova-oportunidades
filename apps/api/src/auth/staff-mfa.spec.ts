import { matchingCounter, totp } from './staff-mfa';

const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('autenticação de operadores', () => {
  it('confere os vetores SHA-1 do RFC 6238', () => {
    expect(totp(key, 1n, 8)).toBe('94287082');
    expect(totp(key, 37037036n, 8)).toBe('07081804');
  });

  it('aceita o intervalo atual e anterior e rejeita códigos mais antigos', () => {
    expect(matchingCounter(key, totp(key, 10n), 300_000)).toBe(10n);
    expect(matchingCounter(key, totp(key, 9n), 300_000)).toBe(9n);
    expect(matchingCounter(key, totp(key, 8n), 300_000)).toBeNull();
  });
});
