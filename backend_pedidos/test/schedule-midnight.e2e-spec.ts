import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import {
  arDateTimeToUtc,
  shiftDateKey,
} from '../src/modules/tenants/utils/schedule-time.util';
import {
  closeE2eApp,
  cookieFor,
  createE2eApp,
  freezeTime,
  resetThrottle,
  restoreTime,
  seedCategory,
  seedException,
  seedOrderAt,
  seedProduct,
  seedSchedule,
  seedTenant,
  seedUser,
  signToken,
  truncateAll,
} from './e2e-app';

const AR = '-03:00';
const FRI = '2026-10-16';
const SAT = '2026-10-17';

let app: INestApplication;

async function seedBase(
  slug: string,
  delayMinutes = 30,
): Promise<{ tenantId: string; token: string; productId: string }> {
  const tenantId = await seedTenant(app, slug, `Tenant ${slug}`, {
    delayMinutes,
  });
  const userId = await seedUser(app, tenantId, `owner-${slug}@midnight.test`);
  const categoryId = await seedCategory(app, tenantId, 'Cat');
  const productId = await seedProduct(
    app,
    tenantId,
    categoryId,
    'Producto',
    1000,
  );
  const token = signToken(app, userId, tenantId);
  return { tenantId, token, productId };
}

function auth(token: string) {
  return { Cookie: cookieFor(token) };
}

function orderBody(productId: string, desired?: string) {
  const body: Record<string, unknown> = {
    items: [{ productId, quantity: 1 }],
    customer: { name: 'Cliente', phone: '1133334444' },
    paymentMethod: 'EFECTIVO',
    deliveryType: 'RETIRO_LOCAL',
  };
  if (desired !== undefined) body.desiredDeliveryTime = desired;
  return body;
}

function postSchedule(
  slug: string,
  token: string,
  dto: Record<string, unknown>,
) {
  return request(app.getHttpServer())
    .post(`/${slug}/admin/schedule`)
    .set(auth(token))
    .send(dto);
}

function postException(
  slug: string,
  token: string,
  dto: Record<string, unknown>,
) {
  return request(app.getHttpServer())
    .post(`/${slug}/admin/exceptions`)
    .set(auth(token))
    .send(dto);
}

function postOrder(slug: string, productId: string, desired?: string) {
  return request(app.getHttpServer())
    .post(`/${slug}/orders`)
    .send(orderBody(productId, desired));
}

function getStats(slug: string, token: string) {
  return request(app.getHttpServer())
    .get(`/${slug}/orders/admin/stats`)
    .set(auth(token));
}

beforeAll(async () => {
  app = await createE2eApp();
});

beforeEach(async () => {
  await truncateAll(app);
  resetThrottle(app);
});

afterEach(() => {
  restoreTime();
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('00 · helpers de calendario', () => {
  it('shiftDateKey opera en calendario UTC (incluye bisiesto)', () => {
    expect(shiftDateKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDateKey('2028-03-01', -1)).toBe('2028-02-29');
    expect(shiftDateKey('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('arDateTimeToUtc convierte AR local a UTC', () => {
    expect(arDateTimeToUtc('2026-10-16', 1560).toISOString()).toBe(
      '2026-10-17T05:00:00.000Z',
    );
  });
});

describe('01 · entorno TZ=UTC', () => {
  it('corre en UTC', () => {
    expect(process.env.TZ).toBe('UTC');
    expect(new Date().getTimezoneOffset()).toBe(0);
  });
});

describe('02 · closesNextDay y opening != closing', () => {
  it('closesNextDay true (cruza) y false (normal)', async () => {
    const { token } = await seedBase('mid-02a');

    const wrap = await postSchedule('mid-02a', token, {
      dayOfWeek: 5,
      openingTime: '20:00',
      closingTime: '02:00',
    }).expect(201);
    expect(wrap.body.closesNextDay).toBe(true);

    const normal = await postSchedule('mid-02a', token, {
      dayOfWeek: 2,
      openingTime: '09:00',
      closingTime: '22:00',
    }).expect(201);
    expect(normal.body.closesNextDay).toBe(false);
  });

  it('opening == closing rechazado en create', async () => {
    const { token } = await seedBase('mid-02b');
    await postSchedule('mid-02b', token, {
      dayOfWeek: 3,
      openingTime: '10:00',
      closingTime: '10:00',
    }).expect(400);
  });

  it('PATCH parcial que deja opening == closing rechazado', async () => {
    const { token } = await seedBase('mid-02c');
    const created = await postSchedule('mid-02c', token, {
      dayOfWeek: 1,
      openingTime: '10:00',
      closingTime: '12:00',
    }).expect(201);

    await request(app.getHttpServer())
      .patch(`/mid-02c/admin/schedule/${created.body.id}`)
      .set(auth(token))
      .send({ closingTime: '10:00' })
      .expect(400);
  });

  it('excepción isOpen=true con opening == closing rechazada', async () => {
    const { token } = await seedBase('mid-02d');
    await postException('mid-02d', token, {
      date: '2026-12-24',
      isOpen: true,
      openingTime: '20:00',
      closingTime: '20:00',
      maxOrderTime: '19:30',
    }).expect(400);
  });
});

describe('03 · solapamientos', () => {
  it('viernes 20:00-02:00 vs sábado 00:00-03:00 → 400', async () => {
    const { tenantId, token } = await seedBase('mid-03a');
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    await postSchedule('mid-03a', token, {
      dayOfWeek: 6,
      openingTime: '00:00',
      closingTime: '03:00',
    }).expect(400);
  });

  it('domingo 22:00-02:00 vs lunes 01:00-04:00 → 400', async () => {
    const { tenantId, token } = await seedBase('mid-03b');
    await seedSchedule(app, tenantId, 7, '22:00', '02:00');
    await postSchedule('mid-03b', token, {
      dayOfWeek: 1,
      openingTime: '01:00',
      closingTime: '04:00',
    }).expect(400);
  });

  it('domingo 22:00-02:00 vs lunes 02:00-04:00 (borde exacto) → 400', async () => {
    const { tenantId, token } = await seedBase('mid-03c');
    await seedSchedule(app, tenantId, 7, '22:00', '02:00');
    await postSchedule('mid-03c', token, {
      dayOfWeek: 1,
      openingTime: '02:00',
      closingTime: '04:00',
    }).expect(400);
  });

  it('mismo día: 12-15 vs 16-18 acepta; 12-15 vs 15-18 rechaza', async () => {
    const a = await seedBase('mid-03d');
    await postSchedule('mid-03d', a.token, {
      dayOfWeek: 1,
      openingTime: '12:00',
      closingTime: '15:00',
    }).expect(201);
    await postSchedule('mid-03d', a.token, {
      dayOfWeek: 1,
      openingTime: '16:00',
      closingTime: '18:00',
    }).expect(201);

    const b = await seedBase('mid-03e');
    await postSchedule('mid-03e', b.token, {
      dayOfWeek: 1,
      openingTime: '12:00',
      closingTime: '15:00',
    }).expect(201);
    await postSchedule('mid-03e', b.token, {
      dayOfWeek: 1,
      openingTime: '15:00',
      closingTime: '18:00',
    }).expect(400);
  });

  it('excepción sábado 00:30-04:00 con regular viernes 20:00-02:00 → 400', async () => {
    const { tenantId, token } = await seedBase('mid-03f');
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    await postException('mid-03f', token, {
      date: SAT,
      isOpen: true,
      openingTime: '00:30',
      closingTime: '04:00',
      maxOrderTime: '03:30',
    }).expect(400);
  });

  it('inversa: regular viernes 20:00-02:00 con excepción sábado 00:30-04:00 → 400', async () => {
    const { token } = await seedBase('mid-03g');
    await postException('mid-03g', token, {
      date: SAT,
      isOpen: true,
      openingTime: '00:30',
      closingTime: '04:00',
      maxOrderTime: '03:30',
    }).expect(201);
    await postSchedule('mid-03g', token, {
      dayOfWeek: 5,
      openingTime: '20:00',
      closingTime: '02:00',
    }).expect(400);
  });

  it('excepción viernes 20:00-02:00 y excepción sábado 01:00-04:00 → 400', async () => {
    const { token } = await seedBase('mid-03h');
    await postException('mid-03h', token, {
      date: FRI,
      isOpen: true,
      openingTime: '20:00',
      closingTime: '02:00',
      maxOrderTime: '01:30',
    }).expect(201);
    await postException('mid-03h', token, {
      date: SAT,
      isOpen: true,
      openingTime: '01:00',
      closingTime: '04:00',
      maxOrderTime: '03:30',
    }).expect(400);
  });
});

describe('04 · resolución del turno objetivo y desired', () => {
  it('cierre inclusivo: desired exacto en el cierre → 201, +1 min → 400', async () => {
    const { tenantId, productId } = await seedBase('mid-04a', 0);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    freezeTime(`2026-10-16T22:00:00${AR}`);

    await postOrder('mid-04a', productId, `2026-10-17T02:00:00${AR}`).expect(
      201,
    );
    await postOrder('mid-04a', productId, `2026-10-17T02:01:00${AR}`).expect(
      400,
    );
  });

  it('la demora no recorta el horario programable: se elige hasta el cierre', async () => {
    const { tenantId, productId } = await seedBase('mid-04b', 30);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    freezeTime(`2026-10-16T22:00:00${AR}`);

    await postOrder('mid-04b', productId, `2026-10-17T02:00:00${AR}`).expect(
      201,
    );
    await postOrder('mid-04b', productId, `2026-10-17T02:01:00${AR}`).expect(
      400,
    );
  });

  it('se puede pedir hasta el cierre menos la demora, también de madrugada', async () => {
    const { tenantId, productId } = await seedBase('mid-04j', 30);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');

    freezeTime(`2026-10-17T01:30:00${AR}`);
    await postOrder('mid-04j', productId).expect(201);
    await postOrder('mid-04j', productId, `2026-10-17T02:00:00${AR}`).expect(
      201,
    );
    freezeTime(`2026-10-17T01:31:00${AR}`);
    await postOrder('mid-04j', productId).expect(400);
  });

  it('viernes 22:00 con turno 20:00-02:00 y desired sábado 01:00 → 201', async () => {
    const { tenantId, productId } = await seedBase('mid-04c', 30);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    freezeTime(`2026-10-16T22:00:00${AR}`);

    await postOrder('mid-04c', productId, `2026-10-17T01:00:00${AR}`).expect(
      201,
    );
  });

  it('sábado 01:00 con turno del viernes y desired sábado 01:30 → 201', async () => {
    const { tenantId, productId } = await seedBase('mid-04d', 30);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    freezeTime(`2026-10-17T01:00:00${AR}`);

    await postOrder('mid-04d', productId, `2026-10-17T01:30:00${AR}`).expect(
      201,
    );
  });

  it('turno 04:00-12:00 con pedido a las 05:00 → 201', async () => {
    const { tenantId, productId } = await seedBase('mid-04e', 30);
    await seedSchedule(app, tenantId, 2, '04:00', '12:00');
    freezeTime(`2026-10-20T04:15:00${AR}`);

    await postOrder('mid-04e', productId, `2026-10-20T05:00:00${AR}`).expect(
      201,
    );
  });

  it('excepción que cruza medianoche cubre la madrugada', async () => {
    const { tenantId, productId } = await seedBase('mid-04f', 30);
    await seedException(
      app,
      tenantId,
      '2026-12-24',
      true,
      '20:00',
      '02:00',
      '01:30',
    );

    freezeTime(`2026-12-24T22:00:00${AR}`);
    await postOrder('mid-04f', productId, `2026-12-25T01:00:00${AR}`).expect(
      201,
    );

    resetThrottle(app);
    freezeTime(`2026-12-25T00:30:00${AR}`);
    await postOrder('mid-04f', productId, `2026-12-25T01:15:00${AR}`).expect(
      201,
    );
  });

  it('excepción abierta 20:00-02:00 sin maxOrderTime se programa hasta el cierre', async () => {
    const { tenantId, productId } = await seedBase('mid-b1', 30);
    await seedException(app, tenantId, '2026-12-24', true, '20:00', '02:00');

    const persisted = await app
      .get(DataSource)
      .query(
        `SELECT max_order_time FROM availability_exceptions WHERE tenant_id = $1 AND date = $2`,
        [tenantId, '2026-12-24'],
      );
    expect(persisted).toHaveLength(1);
    expect(persisted[0].max_order_time).toBeNull();

    freezeTime(`2026-12-24T22:00:00${AR}`);

    await postOrder('mid-b1', productId, `2026-12-25T02:00:00${AR}`).expect(
      201,
    );

    await postOrder('mid-b1', productId, `2026-12-25T02:01:00${AR}`)
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toMatch(/entre 20:00 y 02:00/);
      });
  });

  it('excepción de cerrado no corta el turno que arrastra ayer', async () => {
    const { tenantId, productId } = await seedBase('mid-04g', 30);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    await seedException(app, tenantId, SAT, false);

    freezeTime(`2026-10-17T00:30:00${AR}`);
    await postOrder('mid-04g', productId, `2026-10-17T01:00:00${AR}`).expect(
      201,
    );

    resetThrottle(app);
    freezeTime(`2026-10-17T10:00:00${AR}`);
    await postOrder('mid-04g', productId, `2026-10-17T10:30:00${AR}`).expect(
      400,
    );
  });

  it('desired en el 2° turno estando dentro del 1° → 400', async () => {
    const { tenantId, productId } = await seedBase('mid-04h', 30);
    await seedSchedule(app, tenantId, 1, '12:00', '15:00');
    await seedSchedule(app, tenantId, 1, '20:00', '23:30');
    freezeTime(`2026-10-19T13:00:00${AR}`);

    await postOrder('mid-04h', productId, `2026-10-19T21:00:00${AR}`).expect(
      400,
    );
  });

  it('desired en otra fecha → 400', async () => {
    const { tenantId, productId } = await seedBase('mid-04i', 30);
    await seedSchedule(app, tenantId, 1, '12:00', '15:00');
    freezeTime(`2026-10-19T13:00:00${AR}`);

    await postOrder('mid-04i', productId, `2026-10-20T13:00:00${AR}`).expect(
      400,
    );
  });

  it('PATCH { isOpen: false } deja opening/closing/maxOrderTime en null', async () => {
    const { token } = await seedBase('mid-04j');
    const created = await postException('mid-04j', token, {
      date: '2026-12-24',
      isOpen: true,
      openingTime: '20:00',
      closingTime: '02:00',
      maxOrderTime: '01:30',
    }).expect(201);

    const patched = await request(app.getHttpServer())
      .patch(`/mid-04j/admin/exceptions/${created.body.id}`)
      .set(auth(token))
      .send({ isOpen: false })
      .expect(200);

    expect(patched.body.isOpen).toBe(false);
    expect(patched.body.openingTime).toBeNull();
    expect(patched.body.closingTime).toBeNull();
    expect(patched.body.maxOrderTime).toBeNull();
    expect(patched.body.closesNextDay).toBe(false);
  });
});

describe('05 · estadísticas por jornada', () => {
  it('sábado 01:45 con turno viernes 20:00-02:00 → jornada del viernes', async () => {
    const { tenantId, token } = await seedBase('mid-05a', 0);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    await seedOrderAt(app, tenantId, new Date(`2026-10-17T01:30:00${AR}`));
    freezeTime(`2026-10-17T01:45:00${AR}`);

    const res = await getStats('mid-05a', token).expect(200);
    expect(res.body.ordersToday).toBe(1);
  });

  it('sábado 02:30 es jornada del sábado y el pedido de 01:30 no cuenta', async () => {
    const { tenantId, token } = await seedBase('mid-05b', 0);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    await seedOrderAt(app, tenantId, new Date(`2026-10-17T01:30:00${AR}`));
    freezeTime(`2026-10-17T02:30:00${AR}`);

    const res = await getStats('mid-05b', token).expect(200);
    expect(res.body.ordersToday).toBe(0);
  });

  it('a las 20:30 del viernes la jornada incluye el turno del mediodía', async () => {
    const { tenantId, token } = await seedBase('mid-05c', 0);
    await seedSchedule(app, tenantId, 5, '12:00', '15:00');
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    await seedOrderAt(app, tenantId, new Date(`2026-10-16T13:00:00${AR}`));
    freezeTime(`2026-10-16T20:30:00${AR}`);

    const res = await getStats('mid-05c', token).expect(200);
    expect(res.body.ordersToday).toBe(1);
  });

  it('día sin turnos usa el día calendario', async () => {
    const { tenantId, token } = await seedBase('mid-05d', 0);
    await seedOrderAt(app, tenantId, new Date(`2026-10-16T09:00:00${AR}`));
    freezeTime(`2026-10-16T10:00:00${AR}`);

    const res = await getStats('mid-05d', token).expect(200);
    expect(res.body.ordersToday).toBe(1);
  });

  it('sábado con excepción cerrada y arrastre del viernes', async () => {
    const { tenantId, token } = await seedBase('mid-05e', 0);
    await seedSchedule(app, tenantId, 5, '20:00', '02:00');
    await seedException(app, tenantId, SAT, false);
    await seedOrderAt(app, tenantId, new Date(`2026-10-17T01:30:00${AR}`));
    await seedOrderAt(app, tenantId, new Date(`2026-10-17T03:00:00${AR}`));
    freezeTime(`2026-10-17T03:00:00${AR}`);

    const res = await getStats('mid-05e', token).expect(200);
    expect(res.body.ordersToday).toBe(1);
  });
});
