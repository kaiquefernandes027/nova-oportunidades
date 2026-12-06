import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { amount, nullableDate, payUnit, validDate } from '../catalog/catalog';
import { text, uuid } from '../core/http';

const optionalText = (max: number) => text(1, max).nullable().optional();

export const opportunityInput = z.strictObject({
  title: text(5, 120), description: text(20, 4500), type: z.enum(['JOB', 'GIG']),
  categoryId: uuid, neighborhoodId: uuid, requirements: optionalText(2000),
  contractType: optionalText(100), schedule: optionalText(160), benefits: optionalText(700),
  payUnit: payUnit.nullable().optional(), payMin: amount.nullable().optional(), payMax: amount.nullable().optional(),
  payDisclosure: z.enum(['FIXED', 'RANGE', 'NEGOTIABLE', 'NOT_DISCLOSED']),
  positions: z.number().int().min(1).max(200).default(1),
  startAt: nullableDate, endAt: nullableDate, expiresAt: validDate,
  applicationChannel: z.enum(['INTERNAL', 'EXTERNAL']).default('INTERNAL'),
  sourceUrl: z.url({ protocol: /^https$/ }).max(2048).refine((url) => {
    const parsed = new URL(url);
    return !parsed.username && !parsed.password;
  }).nullable().optional(), sourceName: optionalText(140), sourcePublishedAt: nullableDate,
});

export type OpportunityInput = z.output<typeof opportunityInput>;
export class OpportunityDto extends createZodDto(opportunityInput) {}
export class RenewDto extends createZodDto(z.strictObject({ expiresAt: validDate })) {}
export class ReviewRequestDto extends createZodDto(z.strictObject({ reason: text(10, 1000) })) {}
