import { Body, Controller, Delete, Get, Module, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { publicUser } from '../auth/auth.service';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, idParam, must } from '../core/domain';
import { text } from '../core/http';

class AccountDto extends createZodDto(z.strictObject({ displayName: text(2, 100) })) {}
class PrivacyDto extends createZodDto(z.strictObject({
  type: z.enum(['ACCESS', 'CORRECTION', 'DELETION']), details: text(1, 1000).optional(),
})) {}

@Controller('me')
@ApiTags('Minha conta')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class AccountController {
  constructor(private readonly db: Database) {}
  @Get()
  me(@CurrentAccount() user: Account) { return user; }

  @Patch()
  update(@CurrentAccount() user: Account, @Body() data: AccountDto) {
    return this.db.user.update({ where: { id: user.id }, data, select: publicUser });
  }

  @Get('notifications')
  notices(@CurrentAccount() user: Account) {
    return this.db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Patch('notifications/:id/read')
  async read(@CurrentAccount() user: Account, @Param('id', idParam) id: string) {
    const row = must(await this.db.notification.findFirst({ where: { id, userId: user.id } }));
    if (!row.readAt) await this.db.notification.update({ where: { id }, data: { readAt: new Date() } });
    return { id };
  }

  @Get('favorites')
  async favorites(@CurrentAccount() user: Account) {
    const rows = await this.db.favorite.findMany({
      where: { userId: user.id, opportunity: { status: { in: ['PUBLISHED', 'EXPIRED', 'CLOSED'] }, author: { status: 'ACTIVE' } } },
      orderBy: { createdAt: 'desc' }, select: { opportunity: { select: { id: true, title: true, type: true, status: true, expiresAt: true } } },
    });
    return rows.map(({ opportunity }) => opportunity);
  }

  @Post('favorites/:id')
  async favorite(@CurrentAccount() user: Account, @Param('id', idParam) id: string) {
    must(await this.db.opportunity.findFirst({ where: {
      id, status: 'PUBLISHED', expiresAt: { gt: new Date() }, author: { status: 'ACTIVE' },
    } }));
    await this.db.favorite.upsert({
      where: { userId_opportunityId: { userId: user.id, opportunityId: id } },
      create: { userId: user.id, opportunityId: id }, update: {},
    });
    return { id };
  }

  @Delete('favorites/:id')
  async unfavorite(@CurrentAccount() user: Account, @Param('id', idParam) id: string) {
    await this.db.favorite.deleteMany({ where: { userId: user.id, opportunityId: id } });
    return { id };
  }

  @Get('category-alerts')
  async alerts(@CurrentAccount() user: Account) {
    return (await this.db.categoryAlert.findMany({ where: { userId: user.id }, select: { categoryId: true } })).map((row) => row.categoryId);
  }

  @Post('category-alerts/:id')
  async subscribe(@CurrentAccount() user: Account, @Param('id', idParam) id: string) {
    must(await this.db.category.findFirst({ where: { id, active: true } }));
    await this.db.categoryAlert.upsert({
      where: { userId_categoryId: { userId: user.id, categoryId: id } }, create: { userId: user.id, categoryId: id }, update: {},
    });
    return { id };
  }

  @Delete('category-alerts/:id')
  async unsubscribe(@CurrentAccount() user: Account, @Param('id', idParam) id: string) {
    await this.db.categoryAlert.deleteMany({ where: { userId: user.id, categoryId: id } });
    return { id };
  }

  @Get('privacy-requests')
  privacy(@CurrentAccount() user: Account) {
    return this.db.privacyRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
  }

  @Post('privacy-requests')
  request(@CurrentAccount() user: Account, @Body() data: PrivacyDto) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR UPDATE`;
      const previous = await tx.privacyRequest.findFirst({ where: { userId: user.id, type: data.type, status: 'OPEN' } });
      if (previous) return previous;
      await activity(tx, user.id);
      return tx.privacyRequest.create({ data: { ...data, userId: user.id } });
    });
  }
}

@Module({ controllers: [AccountController] })
export class AccountModule {}
