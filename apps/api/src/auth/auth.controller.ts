import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response, CookieOptions } from 'express';
import { environment } from '../core/env';
import { AuthService, sessionCookie } from './auth.service';
import { EmailDto, LoginDto, RegisterDto, ResetDto, VerifyDto } from './auth.dto';

@ApiTags('Autenticação')
@Controller('auth')
export class AuthController {
  private readonly cookies: CookieOptions = {
    httpOnly: true, sameSite: 'lax', secure: environment().NODE_ENV === 'production', path: '/api/v1/auth',
  };

  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ApiOperation({ summary: 'Cadastrar conta e solicitar verificação de e-mail' })
  register(@Body() input: RegisterDto) { return this.auth.register(input); }

  @Post('verify-email')
  @HttpCode(200)
  verify(@Body() input: VerifyDto) { return this.auth.verify(input.token); }

  @Post('resend-verification')
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  resend(@Body() input: EmailDto) { return this.auth.resend(input.email); }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  forgot(@Body() input: EmailDto) { return this.auth.forgot(input.email); }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  reset(@Body() input: ResetDto) { return this.auth.reset(input.token, input.password); }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  async login(@Body() input: LoginDto, @Res({ passthrough: true }) res: Response) {
    const { raw, expiresAt, body } = await this.auth.login(input);
    res.cookie(sessionCookie, raw, { ...this.cookies, expires: expiresAt });
    return body;
  }

  @Post('refresh')
  @ApiCookieAuth('session')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { raw, expiresAt, body } = await this.auth.refresh(req.cookies?.[sessionCookie]);
    res.cookie(sessionCookie, raw, { ...this.cookies, expires: expiresAt });
    return body;
  }

  @Post('logout')
  @ApiCookieAuth('session')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[sessionCookie]);
    res.clearCookie(sessionCookie, this.cookies);
  }
}
