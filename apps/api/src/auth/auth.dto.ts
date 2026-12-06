import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { text } from '../core/http';

const email = z.email().max(254).transform((value) => value.toLowerCase());
const password = z.string().min(10, 'Use pelo menos 10 caracteres.').max(128);
const token = z.string().regex(/^[a-f0-9]{64}$/);

export class RegisterDto extends createZodDto(z.strictObject({
  email, password, displayName: text(2, 100), adult: z.literal(true, { error: 'Confirme que você tem 18 anos ou mais.' }),
})) {}
export class LoginDto extends createZodDto(z.strictObject({ email, password, code: z.string().regex(/^\d{6}$/).optional() })) {}
export class EmailDto extends createZodDto(z.strictObject({ email })) {}
export class VerifyDto extends createZodDto(z.strictObject({ token })) {}
export class ResetDto extends createZodDto(z.strictObject({ token, password })) {}

