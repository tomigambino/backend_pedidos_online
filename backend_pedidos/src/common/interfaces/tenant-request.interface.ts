import { Request } from 'express';

/** Pedido HTTP con lo que agregan TenantMiddleware y JwtAuthGuard. */
export interface TenantRequest extends Request {
  tenantId?: string;
  user?: { userId: string; tenantId: string };
}
