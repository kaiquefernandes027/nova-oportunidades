import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ZodValidationPipe } from 'nestjs-zod';
import { AccountModule } from './account/account';
import { AuthModule } from './auth/auth.module';
import { CatalogModule } from './catalog/catalog';
import { Database, DatabaseModule } from './core/database';
import { environment } from './core/env';
import { ApiExceptionFilter } from './core/http';
import { InteractionsModule } from './interactions/interactions';
import { MediaModule } from './media/media';
import { AdminModule } from './moderation/admin';
import { ModerationModule } from './moderation/moderation';
import { OpportunitiesModule } from './opportunities/opportunities';
import { ProfilesModule } from './profiles/profiles';

@ApiTags('Operação')
@Controller()
class OperationsController {
  constructor(private readonly db: Database) {}

  @Get('health')
  async health() {
    try { await this.db.$queryRaw`SELECT 1`; }
    catch { throw new ServiceUnavailableException('Banco de dados indisponível.'); }
    return { status: 'ok' };
  }

  @Get('settings')
  settings() { return { demo: environment().DEMO_MODE, city: 'Nova Andradina', state: 'MS' }; }
}

@Module({
  imports: [
    DatabaseModule, AuthModule, CatalogModule, ProfilesModule, OpportunitiesModule, InteractionsModule, ModerationModule,
    AdminModule, AccountModule, MediaModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 240 }]),
  ],
  controllers: [OperationsController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
