import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from './app.module';
import { sessionCookie } from './auth/auth.service';
import { environment } from './core/env';

async function main() {
  const env = environment();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: new ConsoleLogger({ json: env.NODE_ENV === 'production' }) });
  const origins = env.WEB_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  const secureHeaders = helmet({ strictTransportSecurity: env.NODE_ENV === 'production' });
  const swaggerHeaders = helmet({ contentSecurityPolicy: { directives: { scriptSrc: ["'self'", "'unsafe-inline'"] } } });
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Request-Id', randomUUID());
    if (req.headers.origin && !origins.includes(req.headers.origin) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.status(403).json({ statusCode: 403, message: 'Origem de solicitação inválida.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const documentation = env.SWAGGER_ENABLED && req.path.startsWith('/api/docs');
    return (documentation ? swaggerHeaders : secureHeaders)(req, res, next);
  });
  app.enableCors({ origin: origins, credentials: true });
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  if (env.SWAGGER_ENABLED) {
    const config = new DocumentBuilder().setTitle('Nova Oportunidades').setDescription('Catálogo comunitário de vagas, bicos e serviços.')
      .setVersion('1.0').addBearerAuth().addCookieAuth(sessionCookie, { type: 'apiKey' }, 'session').build();
    SwaggerModule.setup('api/docs', app, () => cleanupOpenApiDoc(SwaggerModule.createDocument(app, config)),
      { swaggerOptions: { persistAuthorization: false } });
  }
  app.enableShutdownHooks();
  await app.listen(env.API_PORT, env.API_HOST);
}

void main();
