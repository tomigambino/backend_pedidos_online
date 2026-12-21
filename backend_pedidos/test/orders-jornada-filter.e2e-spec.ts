import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import {
  closeE2eApp,
  cookieFor,
  createE2eApp,
  freezeTime,
  resetThrottle,
  restoreTime,
  seedOrderAt,
  seedSchedule,
  seedTenant,
  seedUser,
  signToken,
  truncateAll,
} from './e2e-app';

const AR = '-03:00';

type Local = { slug: string; tenantId: string; token: string };

let app: INestApplication;

async function seedLocal(slug: string): Promise<Local> {
  const tenantId = await seedTenant(app, slug, `Tenant ${slug}`);
  const userId = await seedUser(app, tenantId, `owner-${slug}@jornada.test`);
  return { slug, tenantId, token: signToken(app, userId, tenantId) };
}

function adminGet(local: Local, path: string) {
  return request(app.getHttpServer())
    .get(`/${local.slug}/orders${path}`)
    .set({ Cookie: cookieFor(local.token) });
}

async function listNames(local: Local, query: string): Promise<string[]> {
  const res = await adminGet(local, `?${query}`).expect(200);
  return res.body.data
    .map((o: { customer: { name: string } }) => o.customer.name)
    .sort();
}

async function countsOf(local: Local, query: string) {
  const res = await adminGet(local, `/admin/counts?${query}`).expect(200);
  return res.body as Record<string, number>;
}

const total = (counts: Record<string, number>) =>
  Object.values(counts).reduce((a, b) => a + b, 0);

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

describe('Filtro de pedidos por jornada actual', () => {
  // 2026-10-22 es jueves (4). Turno de miércoles a viernes, de 22:00 a 01:00.
  async function seedTurnoNocturno(): Promise<Local> {
    const local = await seedLocal('jor-a');
    const otro = await seedLocal('jor-b');
    for (const { tenantId } of [local, otro]) {
      for (const day of [3, 4, 5]) {
        await seedSchedule(app, tenantId, day, '22:00', '01:00');
      }
    }
    const seed = (who: Local, at: string, customerName: string, status?: string) =>
      seedOrderAt(app, who.tenantId, `${at}${AR}`, { customerName, status });

    await seed(local, '2026-10-22T00:30:00', 'miercoles 00:30');
    await seed(local, '2026-10-22T23:30:00', 'jueves 23:30', 'LISTO');
    await seed(local, '2026-10-23T00:30:00', 'jueves 00:30');
    await seed(otro, '2026-10-22T23:45:00', 'otro local');
    return local;
  }

  it('después de medianoche trae todo el turno, y los contadores coinciden', async () => {
    const local = await seedTurnoNocturno();
    freezeTime(`2026-10-23T00:30:00${AR}`);

    expect(await listNames(local, 'jornada=actual')).toEqual([
      'jueves 00:30',
      'jueves 23:30',
    ]);

    const counts = await countsOf(local, 'jornada=actual');
    expect(counts).toMatchObject({ PENDIENTE: 1, LISTO: 1 });
    expect(total(counts)).toBe(2);

    const stats = await adminGet(local, '/admin/stats').expect(200);
    expect(stats.body.ordersToday).toBe(2);
  });

  it('al cerrar el turno empieza otra jornada', async () => {
    const local = await seedTurnoNocturno();
    freezeTime(`2026-10-23T01:00:00${AR}`);

    expect(await listNames(local, 'jornada=actual')).toEqual([]);
    expect(total(await countsOf(local, 'jornada=actual'))).toBe(0);
  });

  it('incluye pedidos anteriores a la numeración', async () => {
    const local = await seedTurnoNocturno();
    await app
      .get(DataSource)
      .query(`UPDATE orders SET order_number = NULL, jornada_date = NULL`);
    freezeTime(`2026-10-23T00:30:00${AR}`);

    expect(await listNames(local, 'jornada=actual')).toHaveLength(2);
    expect(total(await countsOf(local, 'jornada=actual'))).toBe(2);
  });

  it('se combina con estado y búsqueda', async () => {
    const local = await seedTurnoNocturno();
    freezeTime(`2026-10-23T00:30:00${AR}`);

    expect(await listNames(local, 'jornada=actual&status=LISTO')).toEqual([
      'jueves 23:30',
    ]);
    expect(await listNames(local, 'jornada=actual&search=00:30')).toEqual([
      'jueves 00:30',
    ]);
    expect(total(await countsOf(local, 'jornada=actual&search=00:30'))).toBe(1);
  });

  it('las fechas elegidas a mano siguen por día calendario', async () => {
    const local = await seedTurnoNocturno();
    freezeTime(`2026-10-23T00:30:00${AR}`);
    const query = 'dateFrom=2026-10-22&dateTo=2026-10-22';

    expect(await listNames(local, query)).toEqual([
      'jueves 23:30',
      'miercoles 00:30',
    ]);
    expect(total(await countsOf(local, query))).toBe(2);
  });

  it('rechaza un valor de jornada desconocido', async () => {
    const local = await seedLocal('jor-a');
    await adminGet(local, '?jornada=ayer').expect(400);
  });
});
