import { INestApplication } from '@nestjs/common';
import { get } from 'http';
import { AddressInfo } from 'net';
import * as request from 'supertest';
import {
  closeE2eApp,
  cookieFor,
  createE2eApp,
  freezeTime,
  resetThrottle,
  restoreTime,
  seedCategory,
  seedProduct,
  seedTenant,
  seedUser,
  signToken,
  truncateAll,
} from './e2e-app';

const SLUG = 'tenant-seguimiento';
const NOW = '2026-10-19T21:00:00-03:00';
const inMinutes = (minutes: number) =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

let app: INestApplication;
let productId: string;
let cookie: string;

async function createOrder(overrides: Record<string, unknown> = {}) {
  const res = await request(app.getHttpServer())
    .post(`/${SLUG}/orders`)
    .send({
      items: [{ productId, quantity: 1 }],
      customer: { name: 'Cliente', phone: '1133334444' },
      paymentMethod: 'EFECTIVO',
      deliveryType: 'RETIRO_LOCAL',
      ...overrides,
    })
    .expect(201);
  return res.body as { id: string; trackingUuid: string };
}

const patch = (path: string, body: object) =>
  request(app.getHttpServer())
    .patch(`/${SLUG}/orders/${path}`)
    .set('Cookie', cookie)
    .send(body);

const confirm = (id: string, estimatedMinutes?: number) =>
  patch(`${id}/status`, { status: 'EN_PREPARACION', estimatedMinutes });

beforeAll(async () => {
  app = await createE2eApp();
  await app.listen(0);
});

beforeEach(async () => {
  await truncateAll(app);
  resetThrottle(app);
  const tenantId = await seedTenant(app, SLUG, 'Tenant Seguimiento', {
    alwaysOpen: true,
    delayMinutes: 20,
    deliveryDelayMinutes: 45,
  });
  const userId = await seedUser(app, tenantId, 'owner@seguimiento.test');
  const categoryId = await seedCategory(app, tenantId, 'Cat');
  productId = await seedProduct(app, tenantId, categoryId, 'Producto');
  cookie = cookieFor(signToken(app, userId, tenantId));
});

afterEach(() => {
  restoreTime();
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('Hora estimada', () => {
  it('al confirmar usa la demora habitual de cada tipo de entrega', async () => {
    freezeTime(NOW);
    const pickup = await createOrder();
    expect(pickup).toMatchObject({ estimatedReadyAt: null });
    const delivery = await createOrder({
      deliveryType: 'ENVIO_DOMICILIO',
      address: 'Calle Falsa 123',
    });

    const a = await confirm(pickup.id).expect(200);
    expect(a.body.estimatedReadyAt).toBe(inMinutes(20));
    const b = await confirm(delivery.id).expect(200);
    expect(b.body.estimatedReadyAt).toBe(inMinutes(45));
  });

  it('al confirmar se puede elegir otra demora, y después cambiarla', async () => {
    freezeTime(NOW);
    const { id } = await createOrder();
    const confirmed = await confirm(id, 30).expect(200);
    expect(confirmed.body.estimatedReadyAt).toBe(inMinutes(30));

    const later = await patch(`${id}/estimated-time`, {
      addMinutes: 10,
    }).expect(200);
    expect(later.body.estimatedReadyAt).toBe(inMinutes(40));
    const sooner = await patch(`${id}/estimated-time`, {
      addMinutes: -5,
    }).expect(200);
    expect(sooner.body.estimatedReadyAt).toBe(inMinutes(35));
  });

  it('si la hora ya pasó, suma desde el momento actual', async () => {
    freezeTime(NOW);
    const { id } = await createOrder();
    await confirm(id, 10).expect(200);

    freezeTime(inMinutes(25));
    const res = await patch(`${id}/estimated-time`, { addMinutes: 10 }).expect(
      200,
    );
    expect(res.body.estimatedReadyAt).toBe(inMinutes(35));
  });

  it('un pedido programado no la usa', async () => {
    freezeTime(NOW);
    const { id } = await createOrder({ desiredDeliveryTime: inMinutes(90) });
    const res = await confirm(id, 30).expect(200);
    expect(res.body.estimatedReadyAt).toBeNull();
    await patch(`${id}/estimated-time`, { addMinutes: 10 }).expect(400);
  });

  it('no se cambia antes de confirmar ni sin sesión', async () => {
    const { id } = await createOrder();
    await patch(`${id}/estimated-time`, { addMinutes: 10 }).expect(400);
    await request(app.getHttpServer())
      .patch(`/${SLUG}/orders/${id}/estimated-time`)
      .send({ addMinutes: 10 })
      .expect(401);
  });
});

describe('Seguimiento en vivo', () => {
  it('envía estado y hora estimada, y se cierra al llegar a un estado final', async () => {
    const { id, trackingUuid } = await createOrder();
    const { port } = app.getHttpServer().address() as AddressInfo;

    const received: { status: string; estimatedReadyAt: string | null }[] = [];
    let onEvent = () => {};
    const nextEvent = () => new Promise<void>((done) => (onEvent = done));

    const first = nextEvent();
    const closed = new Promise<void>((done) => {
      get(
        `http://127.0.0.1:${port}/${SLUG}/orders/${trackingUuid}/status-stream`,
        (res) => {
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            for (const [, json] of chunk.matchAll(/^data: (\{.*\})$/gm)) {
              received.push(JSON.parse(json));
              onEvent();
            }
          });
          res.on('end', done);
        },
      );
    });
    await first;

    for (const change of [
      () => confirm(id, 30),
      () => patch(`${id}/estimated-time`, { addMinutes: 10 }),
      () => patch(`${id}/status`, { status: 'LISTO' }),
      () => patch(`${id}/status`, { status: 'ENTREGADO' }),
    ]) {
      const event = nextEvent();
      await change().expect(200);
      await event;
    }
    await closed;

    expect(received.map((e) => e.status)).toEqual([
      'PENDIENTE',
      'EN_PREPARACION',
      'EN_PREPARACION',
      'LISTO',
      'ENTREGADO',
    ]);
    const [, confirmed, changed] = received.map((e) =>
      Date.parse(e.estimatedReadyAt ?? ''),
    );
    expect(changed - confirmed).toBe(10 * 60_000);
  });
});
