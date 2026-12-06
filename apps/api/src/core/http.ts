import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';

export const uuid = z.uuid({ error: 'Identificador inválido.' });
export const text = (min: number, max: number) => z.string().trim().min(min, `Informe ao menos ${min} caracteres.`).max(max);
export const pageQuery = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };

export function dbError(error: unknown, code: string) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

export function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim().replace(/\s+/g, ' ');
}

export function slug(value: string) {
  return normalize(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    if (res.headersSent) return;

    if (error instanceof HttpException) {
      const status = error.getStatus();
      const payload = error.getResponse();
      const detail = typeof payload === 'object' ? payload as Record<string, unknown> : {};
      const issues = Array.isArray(detail.errors) ? detail.errors.map((item: { path?: string[]; message?: string }) => ({
        field: item.path?.join('.') ?? '', message: item.message ?? 'Valor inválido.',
      })) : undefined;
      const message = issues?.length ? issues[0].message : status === 429 ? 'Muitas solicitações. Aguarde um momento e tente novamente.'
        : status === 404 && error.message.startsWith('Cannot ') ? 'Recurso não encontrado.' : error.message;
      res.status(status).json({ statusCode: status, code: `HTTP_${status}`, requestId: res.getHeader('X-Request-Id'), message, issues });
      return;
    }

    this.logger.error({ event: 'request_failed', requestId: res.getHeader('X-Request-Id'), method: req.method, route: req.route?.path, kind: error instanceof Error ? error.name : 'Unknown' });
    res.status(500).json({ statusCode: 500, code: 'INTERNAL_ERROR', requestId: res.getHeader('X-Request-Id'), message: 'Não foi possível concluir a solicitação.' });
  }
}

