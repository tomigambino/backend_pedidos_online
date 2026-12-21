import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { TenantRequest } from '../interfaces/tenant-request.interface';

/** Usuario de la sesión. Solo tiene valor en rutas con JwtAuthGuard. */
export const UserId = createParamDecorator(
  (data: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<TenantRequest>().user?.userId,
);
