import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/** Usuario de la sesión. Solo tiene valor en rutas con JwtAuthGuard. */
export const UserId = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): string =>
    ctx.switchToHttp().getRequest().user?.userId,
);
