import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { CookieOptions, Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { JwtAuthGuard } from './guards/jwt-auth/jwt-auth.guard';

type AuthenticatedRequest = Request & { user: { userId: string } };

const SESSION_COOKIE = 'access_token';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Al borrar la cookie hay que repetir las opciones con las que se creó.
function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  };
}

function setSessionCookie(res: Response, accessToken: string): void {
  res.cookie(SESSION_COOKIE, accessToken, {
    ...sessionCookieOptions(),
    maxAge: SESSION_MAX_AGE_MS,
  });
}

@Controller()
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
  ) {}

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('auth/register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken } = await this.authService.register(dto);
    setSessionCookie(res, accessToken);
    return { success: true };
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('auth/login')
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken } = await this.authService.login(dto);
    setSessionCookie(res, accessToken);
    return { success: true };
  }

  // Sin guard: también tiene que poder borrar una cookie vencida.
  @HttpCode(204)
  @Post('auth/logout')
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions());
  }

  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  @Post('auth/logout-all')
  async logoutAll(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.closeAllSessions(req.user.userId);
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions());
  }

  // Cierra las demás sesiones. Esta sigue abierta con una cookie nueva.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  @Post('auth/change-password')
  async changePassword(
    @Req() req: AuthenticatedRequest,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken } = await this.authService.changePassword(
      req.user.userId,
      dto,
    );
    setSessionCookie(res, accessToken);
  }

  // Público: el código del enlace identifica al usuario.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(204)
  @Post('auth/reset-password')
  async resetPassword(@Body() dto: ResetPasswordDto) {
    await this.passwordResetService.resetPassword(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('auth/me')
  async me(@Req() req: AuthenticatedRequest) {
    return this.authService.getMe(req.user.userId);
  }
}
