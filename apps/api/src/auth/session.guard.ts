import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Database } from '../core/database';
import { environment } from '../core/env';
import { staffRequiresMfa } from './staff-mfa';
import type { Role } from '../generated/prisma/client';
import { AuthService, publicUser } from './auth.service';

const rolesKey = 'nova:roles';
export const Roles = (...roles: Role[]) => SetMetadata(rolesKey, roles);
export type Account = { id: string; email: string; displayName: string; roles: { role: Role }[]; verifiedAt: Date | null };
type AccountRequest = Request & { account?: Account };
export const CurrentAccount = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<AccountRequest>().account);
export const hasRole = (account: Account, ...roles: Role[]) => account.roles.some(({ role }) => roles.includes(role));

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly db: Database, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AccountRequest>();
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException('Entre para continuar.');

    const claims = await this.auth.verifyAccess(authorization.slice(7)).catch(() => {
      throw new UnauthorizedException('Sessão expirada. Entre novamente.');
    });
    if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string') throw new UnauthorizedException('Sessão inválida.');

    const session = await this.db.refreshSession.findFirst({
      where: { userId: claims.sub, familyId: claims.sid, revokedAt: null, expiresAt: { gt: new Date() }, user: { status: 'ACTIVE' } },
      select: { staffVerified: true, user: { select: publicUser } },
    });
    if (!session) throw new UnauthorizedException('Sessão expirada. Entre novamente.');
    if (!session.user.verifiedAt) throw new ForbiddenException('Verifique seu e-mail para continuar.');
    const env = environment();
    if (hasRole(session.user, 'ADMIN', 'MODERATOR')
      && staffRequiresMfa(env.NODE_ENV, env.STAFF_MFA_KEYS[session.user.email])
      && (!session.staffVerified || !env.STAFF_MFA_KEYS[session.user.email])) {
      throw new ForbiddenException('Entre novamente com o código do autenticador.');
    }
    const roles = this.reflector.getAllAndOverride<Role[]>(rolesKey, [context.getHandler(), context.getClass()]);
    if (roles && !hasRole(session.user, ...roles)) throw new ForbiddenException('Sua conta não tem acesso a essa operação.');
    req.account = session.user;
    return true;
  }
}


