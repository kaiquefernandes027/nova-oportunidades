import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, Module, NotFoundException, Param, Post, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createZodDto } from 'nestjs-zod';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Response } from 'express';
import sharp from 'sharp';
import { z } from 'zod';
import { CurrentAccount, hasRole, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { day, idParam, lockProvider, must } from '../core/domain';
import { environment, projectRoot } from '../core/env';

class UploadDto extends createZodDto(z.strictObject({ purpose: z.enum(['PORTFOLIO', 'EVIDENCE']) })) {}

@Injectable()
class MediaService {
  private readonly env = environment();
  private readonly logger = new Logger(MediaService.name);
  private cleanupTimer: ReturnType<typeof setInterval> | undefined;
  private cleaning = false;
  private readonly local = resolve(projectRoot, this.env.MEDIA_DIRECTORY);
  private readonly r2 = this.env.STORAGE_DRIVER === 'r2' ? new S3Client({
    region: 'auto', endpoint: 'https://' + this.env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
    credentials: { accessKeyId: this.env.R2_ACCESS_KEY_ID!, secretAccessKey: this.env.R2_SECRET_ACCESS_KEY! },
  }) : null;

  constructor(private readonly db: Database) {}

  onModuleInit() {
    this.cleanupTimer = setInterval(() => void this.cleanAbandoned(), 15 * 60_000);
  }

  onModuleDestroy() { clearInterval(this.cleanupTimer); }

  private async cleanAbandoned() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      const cutoff = new Date(Date.now() - day);
      const abandoned = { createdAt: { lt: cutoff }, reportId: null, OR: [
        { status: { in: ['UPLOADING', 'PENDING', 'FAILED'] } },
        { status: 'READY', purpose: 'EVIDENCE' },
      ] };
      const rows = await this.db.media.findMany({
        where: { OR: [{ status: 'REMOVING' }, abandoned] }, orderBy: { createdAt: 'asc' }, take: 50,
        select: { id: true, objectKey: true, status: true },
      });
      for (const row of rows) {
        try {
          if (row.status !== 'REMOVING') {
            const result = await this.db.media.updateMany({ where: { id: row.id, ...abandoned }, data: { status: 'REMOVING' } });
            if (!result.count) continue;
          }
          await this.remove(row.objectKey);
          await this.db.media.updateMany({ where: { id: row.id, status: 'REMOVING' }, data: { status: 'REMOVED' } });
        } catch { this.logger.warn('Uma mídia privada aguarda nova tentativa de remoção.'); }
      }
    } catch { this.logger.warn('A limpeza de mídias privadas será tentada novamente.'); }
    finally { this.cleaning = false; }
  }

  private async put(key: string, buffer: Buffer) {
    if (this.r2) {
      await this.r2.send(new PutObjectCommand({ Bucket: this.env.R2_BUCKET, Key: key, Body: buffer, ContentType: 'image/webp' }));
      return;
    }
    await mkdir(this.local, { recursive: true });
    await writeFile(resolve(this.local, key), buffer, { flag: 'wx' });
  }

  private async remove(key: string) {
    if (this.r2) await this.r2.send(new DeleteObjectCommand({ Bucket: this.env.R2_BUCKET, Key: key }));
    else await rm(resolve(this.local, key), { force: true });
  }

  async upload(account: Account, input: UploadDto, file?: Express.Multer.File) {
    if (!file?.buffer) throw new BadRequestException('Selecione uma imagem JPG, PNG ou WebP de até 5 MB.');
    let buffer: Buffer;
    try {
      const image = sharp(file.buffer, { limitInputPixels: 24_000_000 });
      const { format, pages } = await image.metadata();
      if (!format || !['jpeg', 'png', 'webp'].includes(format) || (pages ?? 1) > 1) throw new Error();
      buffer = await image.rotate().resize({ width: 1440, height: 1440, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    } catch { throw new BadRequestException('Envie uma imagem JPG, PNG ou WebP estática e válida.'); }

    const provider = input.purpose === 'PORTFOLIO'
      ? must(await this.db.providerProfile.findUnique({ where: { userId: account.id }, select: { id: true } }), 'Crie o perfil antes de enviar imagens.')
      : null;
    const record = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${account.id}::uuid FOR UPDATE`;
      const count = await tx.media.count({ where: {
        ownerId: account.id, purpose: input.purpose, status: { in: ['UPLOADING', 'PENDING', 'READY'] },
        ...(input.purpose === 'EVIDENCE' ? { reportId: null } : {}),
      } });
      if (count >= (input.purpose === 'PORTFOLIO' ? 6 : 5)) throw new BadRequestException('O limite de imagens foi atingido.');
      return tx.media.create({ data: {
        ownerId: account.id, purpose: input.purpose, providerId: provider?.id,
        objectKey: randomUUID() + '.webp', mimeType: 'image/webp', size: buffer.length, status: 'UPLOADING',
      } });
    });
    try {
      await this.put(record.objectKey, buffer);
      await this.db.media.update({ where: { id: record.id }, data: { status: 'PENDING' } });
    } catch (error) {
      await this.remove(record.objectKey).catch(() => undefined);
      await this.db.media.update({ where: { id: record.id }, data: { status: 'FAILED' } });
      throw error;
    }
    return { id: record.id, status: 'PENDING' };
  }

  async confirm(account: Account, id: string) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.media.findFirst({ where: { id, ownerId: account.id, status: { in: ['PENDING', 'READY'] } } }));
      if (row.status === 'READY') return { id, status: 'READY' };
      if (row.providerId) {
        const profile = await lockProvider(tx, row.providerId);
        if (profile.status === 'SUSPENDED') throw new BadRequestException('O perfil está suspenso.');
        if (profile.status === 'PUBLISHED' || profile.status === 'PENDING_REVIEW') {
          await tx.providerProfile.update({ where: { id: profile.id }, data: { status: 'PENDING_REVIEW', submittedAt: new Date() } });
        }
      }
      must(await tx.media.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'READY' } }).then((row) => row.count ? row : null));
      return { id, status: 'READY' };
    });
  }

  async delete(account: Account, id: string) {
    const row = must(await this.db.media.findFirst({ where: {
      id, ownerId: account.id, reportId: null, status: { in: ['PENDING', 'READY', 'REMOVING'] },
    } }));
    const changed = await this.db.media.updateMany({ where: { id, reportId: null, status: row.status }, data: { status: 'REMOVING' } });
    if (!changed.count) throw new NotFoundException();
    await this.remove(row.objectKey);
    await this.db.media.update({ where: { id }, data: { status: 'REMOVED' } });
    return { id };
  }

  async read(id: string, account?: Account) {
    const row = must(await this.db.media.findFirst({
      where: { id, status: 'READY', ...(account ? {
        OR: [{ ownerId: account.id }, ...(hasRole(account, 'MODERATOR', 'ADMIN')
          ? [{ reportId: { not: null } }, { providerId: { not: null } }] : [])],
      } : { purpose: 'PORTFOLIO', provider: { status: 'PUBLISHED', user: { status: 'ACTIVE' } } }) },
    }));
    if (this.r2) {
      const result = await this.r2.send(new GetObjectCommand({ Bucket: this.env.R2_BUCKET, Key: row.objectKey }));
      return Buffer.from(await must(result.Body).transformToByteArray());
    }
    return readFile(resolve(this.local, row.objectKey)).catch(() => { throw new NotFoundException(); });
  }
}

@Controller('media')
@ApiTags('Imagens')
class MediaController {
  constructor(private readonly service: MediaService) {}

  @Post('upload')
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @UseGuards(SessionGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1 } }))
  upload(@CurrentAccount() user: Account, @Body() input: UploadDto, @UploadedFile() file?: Express.Multer.File) {
    return this.service.upload(user, input, file);
  }

  @Post(':id/confirm')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  confirm(@CurrentAccount() user: Account, @Param('id', idParam) id: string) { return this.service.confirm(user, id); }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  remove(@CurrentAccount() user: Account, @Param('id', idParam) id: string) { return this.service.delete(user, id); }

  @Get(':id')
  async publicImage(@Param('id', idParam) id: string, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    return new StreamableFile(await this.service.read(id), { type: 'image/webp' });
  }

  @Get(':id/private')
  @UseGuards(SessionGuard)
  @ApiBearerAuth()
  async privateImage(@Param('id', idParam) id: string, @CurrentAccount() user: Account) {
    return new StreamableFile(await this.service.read(id, user), { type: 'image/webp' });
  }
}

@Module({ controllers: [MediaController], providers: [MediaService] })
export class MediaModule {}

