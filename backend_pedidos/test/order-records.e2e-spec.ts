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
    alwaysOpen: true,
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
    await adminPatch(`${body.id}/status`, { status: 'EN_PREPARACION' }).expect(
      200,
    );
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

describe('Pago', () => {
  it('se marca y se desmarca desde el panel', async () => {
    const { body } = await postOrder({ paymentMethod: 'TRANSFERENCIA' }).expect(
      201,
    );
    expect(body.paidAt).toBeNull();

    const paid = await adminPatch(`${body.id}/payment`, { paid: true }).expect(
      200,
    );
    expect(Date.parse(paid.body.paidAt)).not.toBeNaN();

    // Marcarlo otra vez no cambia la fecha.
    const again = await adminPatch(`${body.id}/payment`, { paid: true }).expect(
      200,
    );
    expect(again.body.paidAt).toBe(paid.body.paidAt);

    const undone = await adminPatch(`${body.id}/payment`, {
      paid: false,
    }).expect(200);
    expect(undone.body.paidAt).toBeNull();
  });

  it('el mensaje de WhatsApp pide la transferencia solo mientras falta pagar', async () => {
    await query(
      `UPDATE tenants SET cbu = '1', alias = 'a.b', account_holder = 'T', bank = 'B' WHERE slug = $1`,
      [SLUG],
    );
    const { body } = await postOrder({ paymentMethod: 'TRANSFERENCIA' }).expect(
      201,
    );
    const message = async () => {
      const res = await request(app.getHttpServer())
        .get(`/${SLUG}/orders/${body.id}/whatsapp-link`)
        .set('Cookie', cookie)
        .expect(200);
      return res.body.message as string;
    };

    expect(await message()).toContain('completar el pago');
    await adminPatch(`${body.id}/payment`, { paid: true }).expect(200);
    expect(await message()).not.toContain('completar el pago');
  });

  it('exige sesión y no toca pedidos de otro local', async () => {
    const { body } = await postOrder().expect(201);
    await request(app.getHttpServer())
      .patch(`/${SLUG}/orders/${body.id}/payment`)
      .send({ paid: true })
      .expect(401);

    const otherTenant = await seedTenant(app, 'otro-local', 'Otro');
    const otherUser = await seedUser(app, otherTenant, 'otro@registros.test');
    await request(app.getHttpServer())
      .patch(`/${SLUG}/orders/${body.id}/payment`)
      .set('Cookie', cookieFor(signToken(app, otherUser, otherTenant)))
      .send({ paid: true })
      .expect(404);
  });
});

describe('Con cuánto paga', () => {
  it('guarda el monto si alcanza', async () => {
    const res = await postOrder({ cashAmount: 5000 }).expect(201);
    expect(res.body.cashAmount).toBe(5000);
  });

  it('es opcional', async () => {
    const res = await postOrder().expect(201);
    expect(res.body.cashAmount).toBeNull();
  });

  it('rechaza un monto menor al total, incluido el envío', async () => {
    const res = await postOrder({
      cashAmount: 3400,
      deliveryType: 'ENVIO_DOMICILIO',
      address: 'Calle Falsa 123',
    }).expect(400);
    expect(res.body.message).toMatch(/no alcanza/);
  });

  it('solo se acepta en efectivo', async () => {
    await postOrder({
      cashAmount: 5000,
      paymentMethod: 'TRANSFERENCIA',
    }).expect(400);
  });
});
