import { Controller, Get, Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Database } from '../core/database';
import { pageQuery, text, uuid } from '../core/http';

export const validDate = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
export const nullableDate = validDate.nullable().optional();
export const payUnit = z.enum(['MONTH', 'HOUR', 'DAY', 'SERVICE']);
export const amount = z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/, 'Informe um valor monetário válido.');
export class CatalogQuery extends createZodDto(z.strictObject({
  ...pageQuery, q: text(1, 120).optional(), categoryId: uuid.optional(), neighborhoodId: uuid.optional(),
  type: z.enum(['JOB', 'GIG']).optional(), since: validDate.optional(), deadline: validDate.optional(),
  payMin: amount.optional(), payMax: amount.optional(), payUnit: payUnit.optional(),
  availability: text(1, 80).optional(),
  sort: z.enum(['recent', 'deadline', 'relevance']).default('recent'),
}).superRefine((data, ctx) => {
  if ((data.payMin || data.payMax) && !data.payUnit) ctx.addIssue({ code: 'custom', path: ['payUnit'], message: 'Escolha uma unidade para comparar remunerações.' });
  if (data.payMin && data.payMax && Number(data.payMin) > Number(data.payMax)) ctx.addIssue({ code: 'custom', path: ['payMax'], message: 'Faixa de remuneração inválida.' });
})) {}

@ApiTags('Catálogo')
@Controller()
class CatalogController {
  constructor(private readonly db: Database) {}

  @Get('categories')
  categories() { return this.db.category.findMany({ where: { active: true }, orderBy: { name: 'asc' } }); }

  @Get('neighborhoods')
  neighborhoods() { return this.db.neighborhood.findMany({ where: { active: true }, orderBy: { name: 'asc' } }); }
}

@Module({ controllers: [CatalogController] })
export class CatalogModule {}
