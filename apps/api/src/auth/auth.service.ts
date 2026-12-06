import { ConflictException, ForbiddenException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { Database } from '../core/database';
import { activity } from '../core/domain';
import { environment } from '../core/env';
import { dbError } from '../core/http';
import type { LoginDto, RegisterDto } from './auth.dto';
import { matchingCounter, staffRequiresMfa } from './staff-mfa';

export const publicUser = { id: true, email: true, displayName: true, roles: { select: { role: true } }, verifiedAt: true } as const;
export const sessionCookie = 'nova_session';
const sessionDuration = 14 * 24 * 60 * 60 * 1000;
const jwtIssuer = 'nova-oportunidades';
const jwtAudience = 'nova-web';
const token = () => randomBytes(32).toString('hex');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export interface AccessClaims { sub: string; sid: string }

@Injectable()
export class AuthService {
  private readonly env = environment();
  private readonly transporter = this.env.MAIL_MODE === 'smtp' ? nodemailer.createTransport({
    host: this.env.SMTP_HOST,
    port: this.env.SMTP_PORT,
    secure: this.env.SMTP_SECURE,
    auth: this.env.SMTP_USER ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASSWORD ?? '' } : undefined,
  }) : null;

  constructor(private readonly db: Database, private readonly jwt: JwtService) {}

  async register(input: RegisterDto) {
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    let user;
    try {
      user = await this.db.user.create({ data: { email: input.email, displayName: input.displayName, passwordHash, roles: { create: { role: 'WORKER' } } }, select: publicUser });
    } catch (error) {
      if (dbError(error, 'P2002')) throw new ConflictException('Já existe uma conta para este e-mail. Entre ou solicite outro link de verificação.');
      throw error;
    }
    return this.issueVerification(user.id, user.email);
  }

  async resend(email: string) {
    const user = await this.db.user.findUnique({ where: { email }, select: { ...publicUser, status: true } });
    if (user && !user.verifiedAt && user.status === 'ACTIVE') return this.issueVerification(user.id, user.email);
    return { message: 'Se a conta aguarda verificação, você receberá um link.' };
  }

  private async issueVerification(userId: string, email: string) {
    const raw = token();
    await this.db.emailVerification.create({ data: {
      userId, tokenHash: digest(raw), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    } });
    const url = new URL('/verificar', this.env.WEB_URL);
    url.hash = new URLSearchParams({ token: raw }).toString();

    const message = 'Confira o link de verificação para ativar a conta.';
    if (!this.transporter) return { message, verificationUrl: url.toString() };

    try {
      await this.transporter.sendMail({
        from: this.env.MAIL_FROM, to: email, subject: 'Confirme sua conta no Nova Oportunidades',
        text: `Abra o link abaixo para verificar sua conta no Nova Oportunidades. O link é válido por 24 horas.\n\n${url}`,
      });
    } catch {
      throw new ServiceUnavailableException('O envio do e-mail está indisponível. Você pode solicitar outro link mais tarde.');
    }
    return { message };
  }

  async verify(raw: string) {
    await this.db.$transaction(async (tx) => {
      const record = await tx.emailVerification.findUnique({ where: { tokenHash: digest(raw) }, include: { user: { select: { status: true, verifiedAt: true } } } });
      const now = new Date();
      if (!record || record.purpose !== 'VERIFY' || record.expiresAt <= now || record.user.status !== 'ACTIVE') throw new ForbiddenException('O link de verificação é inválido ou expirou.');
      if (record.user.verifiedAt) return;

      const consumed = await tx.emailVerification.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: now } });
      if (!consumed.count) throw new ForbiddenException('O link de verificação já foi utilizado.');
      await tx.user.update({ where: { id: record.userId }, data: { verifiedAt: now } });
    });
    return { message: 'E-mail verificado. Você já pode entrar.' };
  }

  async login(input: LoginDto) {
    const user = await this.db.user.findUnique({ where: { email: input.email } });
    if (!user || user.passwordHash === 'account-erased' || !(await argon2.verify(user.passwordHash, input.password))) {
      throw new UnauthorizedException('E-mail ou senha inválidos.');
    }
    if (user.status !== 'ACTIVE') throw new ForbiddenException('A conta está suspensa.');
    if (!user.verifiedAt) throw new ForbiddenException('Verifique seu e-mail antes de entrar.');

    const raw = token();
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + sessionDuration);
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR UPDATE`;
      const current = await tx.user.findUnique({ where: { id: user.id }, include: { roles: true } });
      if (!current || current.status !== 'ACTIVE' || current.passwordHash !== user.passwordHash) {
        throw new UnauthorizedException('As credenciais foram alteradas. Entre novamente.');
      }
      const staff = current.roles.some(({ role }) => role === 'ADMIN' || role === 'MODERATOR');
      const secret = this.env.STAFF_MFA_KEYS[current.email];
      let staffVerified = false;
      if (staff && staffRequiresMfa(this.env.NODE_ENV, secret)) {
        if (!secret) throw new ForbiddenException('A operação precisa configurar o autenticador desta conta.');
        if (!input.code) throw new ForbiddenException('Informe o código do aplicativo autenticador.');
        const counter = matchingCounter(secret, input.code, Date.now());
        if (counter === null || (current.staffMfaCounter !== null && counter <= current.staffMfaCounter)) {
          throw new ForbiddenException('Código do autenticador inválido ou já usado.');
        }
        await tx.user.update({ where: { id: current.id }, data: { staffMfaCounter: counter } });
        staffVerified = true;
      }
      await tx.refreshSession.create({ data: { userId: user.id, familyId, tokenHash: digest(raw), expiresAt, staffVerified } });
      await activity(tx, user.id);
    });
    return { raw, expiresAt, body: await this.sessionBody(user.id, familyId) };
  }

  async refresh(raw?: string) {
    if (!raw || !/^[a-f0-9]{64}$/.test(raw)) throw new UnauthorizedException('Sessão expirada.');
    const next = token();
    const previous = await this.db.$transaction(async (tx) => {
      const now = new Date();
      const where = { tokenHash: digest(raw) };
      const owner = await tx.refreshSession.findUnique({ where, select: { userId: true } });
      if (!owner) throw new UnauthorizedException('Sessão expirada.');
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${owner.userId}::uuid FOR UPDATE`;
      const record = await tx.refreshSession.findUnique({ where, include: { user: { select: { status: true, verifiedAt: true } } } });
      if (!record || record.revokedAt || record.expiresAt <= now || record.user.status !== 'ACTIVE' || !record.user.verifiedAt) {
        throw new UnauthorizedException('Sessão expirada.');
      }
      const rotated = await tx.refreshSession.updateMany({ where: { id: record.id, revokedAt: null }, data: { revokedAt: now } });
      if (!rotated.count) throw new UnauthorizedException('A sessão já foi renovada.');
      await tx.refreshSession.create({ data: { userId: record.userId, familyId: record.familyId, tokenHash: digest(next), expiresAt: record.expiresAt, staffVerified: record.staffVerified } });
      return record;
    });
    return { raw: next, expiresAt: previous.expiresAt, body: await this.sessionBody(previous.userId, previous.familyId) };
  }

  async logout(raw?: string) {
    if (!raw || !/^[a-f0-9]{64}$/.test(raw)) return;
    const session = await this.db.refreshSession.findUnique({ where: { tokenHash: digest(raw) }, select: { familyId: true, userId: true } });
    if (!session) return;
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${session.userId}::uuid FOR UPDATE`;
      await tx.refreshSession.updateMany({ where: { ...session, revokedAt: null }, data: { revokedAt: new Date() } });
    });
  }

  async forgot(email: string) {
    const user = await this.db.user.findUnique({ where: { email }, select: { id: true, status: true, verifiedAt: true } });
    const message = 'Se o e-mail estiver cadastrado e verificado, você receberá um link.';
    if (user?.status !== 'ACTIVE' || !user.verifiedAt) return { message };
    const raw = token();
    await this.db.emailVerification.create({ data: {
      userId: user.id, purpose: 'RESET', tokenHash: digest(raw), expiresAt: new Date(Date.now() + 30 * 60_000),
    } });
    const url = new URL('/recuperar-senha', this.env.WEB_URL);
    url.hash = new URLSearchParams({ token: raw }).toString();
    if (!this.transporter) return { message, resetUrl: url.toString() };
    await this.transporter.sendMail({
      from: this.env.MAIL_FROM, to: email, subject: 'Redefina sua senha no Nova Oportunidades',
      text: 'Use este link em até 30 minutos para redefinir sua senha.\n\n' + url,
    }).catch(() => undefined);
    return { message };
  }

  async reset(raw: string, password: string) {
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await this.db.$transaction(async (tx) => {
      const record = await tx.emailVerification.findUnique({
        where: { tokenHash: digest(raw) }, include: { user: { select: { status: true } } },
      });
      const now = new Date();
      if (!record || record.purpose !== 'RESET' || record.expiresAt <= now || record.user.status !== 'ACTIVE') {
        throw new ForbiddenException('O link é inválido ou expirou.');
      }
      const updated = await tx.user.updateMany({
        where: { id: record.userId, status: 'ACTIVE' }, data: { passwordHash },
      });
      if (!updated.count) throw new ForbiddenException('A conta está indisponível.');
      const consumed = await tx.emailVerification.updateMany({
        where: { id: record.id, usedAt: null }, data: { usedAt: now },
      });
      if (!consumed.count) throw new ForbiddenException('O link já foi usado.');
      await tx.emailVerification.updateMany({ where: { userId: record.userId, purpose: 'RESET', usedAt: null }, data: { usedAt: now } });
      await tx.refreshSession.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: now } });
    });
    return { message: 'Senha redefinida. Você já pode entrar.' };
  }

  async verifyAccess(jwt: string) {
    return this.jwt.verifyAsync<AccessClaims>(jwt, { secret: this.env.JWT_SECRET, issuer: jwtIssuer, audience: jwtAudience, algorithms: ['HS256'] });
  }

  private async sessionBody(userId: string, familyId: string) {
    const [accessToken, user] = await Promise.all([
      this.jwt.signAsync({ sub: userId, sid: familyId }, { secret: this.env.JWT_SECRET, issuer: jwtIssuer, audience: jwtAudience, expiresIn: '15m', algorithm: 'HS256' }),
      this.db.user.findUniqueOrThrow({ where: { id: userId }, select: publicUser }),
    ]);
    return { accessToken, user };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (!(await argon2.verify(user.passwordHash, currentPassword))) throw new ForbiddenException('A senha atual está incorreta.');
    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await this.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({ where: { id: userId, passwordHash: user.passwordHash }, data: { passwordHash } });
      if (!updated.count) throw new ConflictException('A senha já foi alterada. Entre novamente.');
      await tx.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
  }
}

