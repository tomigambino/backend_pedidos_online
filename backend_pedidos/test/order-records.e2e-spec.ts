import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import {
  closeE2eApp,
  cookieFor,
  createE2eApp,
  resetThrottle,
  seedCategory,
  seedProduct,
  seedTenant,
  seedUser,
  signToken,
  truncateAll,
} from './e2e-app';

const SLUG = 'tenant-registros';
const PRICE = 1000.1;
const DELIVERY_FEE = 500;

let app: INestApplication;
let userId: string;
let productId: string;
let cookie: string;

function buildOrder(overrides: Record<string, unknown> = {}) {
  return {
    items: [{ productId, quantity: 3 }],
    customer: { name: 'Cliente', phone: '1133334444' },
    paymentMethod: 'EFECTIVO',
    deliveryType: 'RETIRO_LOCAL',
    ...overrides,
  };
}

const postOrder = (overrides?: Record<string, unknown>) =>
  request(app.getHttpServer())
    .post(`/${SLUG}/orders`)
    .send(buildOrder(overrides));

const track = (trackingUuid: string) =>
  request(app.getHttpServer())
    .get(`/${SLUG}/orders/${trackingUuid}/track`)
    .expect(200);

const adminPatch = (path: string, body: Record<string, unknown>) =>
  request(app.getHttpServer())
    .patch(`/${SLUG}/orders/${path}`)
    .set('Cookie', cookie)
    .send(body);

const query = <T>(sql: string, params: unknown[] = []): Promise<T[]> =>
  app.get(DataSource).query(sql, params);

beforeAll(async () => {
  app = await createE2eApp();
});

beforeEach(async () => {
  await truncateAll(app);
  resetThrottle(app);
  const tenantId = await seedTenant(app, SLUG, 'Tenant Registros', {
    deliveryCostEnabled: true,
    deliveryCost: DELIVERY_FEE,
  });
  userId = await seedUser(app, tenantId, 'owner@registros.test');
  const categoryId = await seedCategory(app, tenantId, 'Cat');
  productId = await seedProduct(app, tenantId, categoryId, 'Producto', PRICE);
  cookie = cookieFor(signToken(app, userId, tenantId));
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('Desglose del total', () => {
  it('guarda el subtotal aparte del envío, sin errores de redondeo', async () => {
    const res = await postOrder({
      deliveryType: 'ENVIO_DOMICILIO',
      address: 'Calle Falsa 123',
    }).expect(201);

    expect(res.body.subtotal).toBe(3000.3);
    expect(res.body.delivery.deliveryFee).toBe(DELIVERY_FEE);
    expect(res.body.adjustments).toEqual([]);
    expect(res.body.total).toBe(3500.3);
  });

  it('devuelve los recargos y descuentos con su motivo', async () => {
    const order = await postOrder().expect(201);
    await query(
      `INSERT INTO order_adjustments (order_id, reason, amount)
       VALUES ($1, 'Descuento por efectivo', -300)`,
      [order.body.id],
    );

    const res = await track(order.body.trackingUuid);
    expect(res.body.adjustments).toEqual([
      { reason: 'Descuento por efectivo', amount: -300 },
    ]);
  });
});

describe('Origen e historial de estados', () => {
  const history = (orderId: string) =>
    query<{ status: string; user_id: string | null; created_at: Date }>(
      `SELECT status, user_id, created_at FROM order_status_history
       WHERE order_id = $1 ORDER BY created_at`,
      [orderId],
    );

  it('un pedido del menú queda como WEB y sin usuario', async () => {
    const res = await postOrder().expect(201);
    expect(res.body.origin).toBe('WEB');

    const rows = await history(res.body.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'PENDIENTE', user_id: null });
    expect(rows[0].created_at.toISOString()).toBe(res.body.createdAt);
  });

  it('un pedido cargado en el panel queda como PANEL y con su usuario', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders/admin`)
      .set('Cookie', cookie)
      .send(buildOrder())
      .expect(201);
    expect(res.body.origin).toBe('PANEL');
    expect((await history(res.body.id))[0].user_id).toBe(userId);
  });

  it('cargar un pedido en el panel exige sesión', async () => {
    await request(app.getHttpServer())
      .post(`/${SLUG}/orders/admin`)
      .send(buildOrder())
      .expect(401);
  });

  it('registra cada cambio con su usuario, y no los rechazados', async () => {
    const { body } = await postOrder().expect(201);
    await adminPatch(`${body.id}/status`, { status: 'EN_PREPARACION' }).expect(200);
    await adminPatch(`${body.id}/status`, { status: 'PENDIENTE' }).expect(400);
    await adminPatch(`${body.id}/status`, { status: 'LISTO' }).expect(200);

    const rows = await history(body.id);
    expect(rows.map((r) => [r.status, r.user_id])).toEqual([
      ['PENDIENTE', null],
      ['EN_PREPARACION', userId],
      ['LISTO', userId],
    ]);
  });
});
