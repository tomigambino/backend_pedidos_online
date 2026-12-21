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
  seedCategory,
  seedOrderAt,
  seedProduct,
  seedSchedule,
  seedTenant,
  seedUser,
  signToken,
  truncateAll,
} from './e2e-app';

const AR = '-03:00';

type Local = {
  slug: string;
  tenantId: string;
  token: string;
  productId: string;
};

let app: INestApplication;

async function seedLocal(
  slug: string,
  { isOpen = true, alwaysOpen = true } = {},
): Promise<Local> {
  const tenantId = await seedTenant(app, slug, `Tenant ${slug}`, {
    isOpen,
    alwaysOpen,
  });
  const userId = await seedUser(app, tenantId, `owner-${slug}@numero.test`);
  const categoryId = await seedCategory(app, tenantId, 'Cat');
  const productId = await seedProduct(app, tenantId, categoryId, 'Producto');
  return { slug, tenantId, productId, token: signToken(app, userId, tenantId) };
}

function postOrder(
  local: Local,
  name = 'Cliente',
  overrides: Record<string, unknown> = {},
  path = '',
) {
  return request(app.getHttpServer())
    .post(`/${local.slug}/orders${path}`)
    .send({
      items: [{ productId: local.productId, quantity: 1 }],
      customer: { name, phone: '1133334444' },
      paymentMethod: 'EFECTIVO',
      deliveryType: 'RETIRO_LOCAL',
      ...overrides,
    });
}

// Desde el panel se puede cargar un pedido aunque no haya un turno en curso.
async function createFromPanel(local: Local): Promise<number> {
  const res = await postOrder(local, 'Cliente', {}, '/admin')
    .set({ Cookie: cookieFor(local.token) })
    .expect(201);
  return res.body.orderNumber;
}

async function createNumber(local: Local, name?: string): Promise<number> {
  const res = await postOrder(local, name).expect(201);
  return res.body.orderNumber;
}

function adminGet(local: Local, path: string) {
  return request(app.getHttpServer())
    .get(`/${local.slug}/orders${path}`)
    .set({ Cookie: cookieFor(local.token) });
}

async function jornadaOf(orderId: string): Promise<string> {
  const rows = await app
    .get(DataSource)
    .query(`SELECT jornada_date::text AS jornada FROM orders WHERE id = $1`, [
      orderId,
    ]);
  return rows[0].jornada;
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

describe('Número de pedido', () => {
  describe('asignación', () => {
    it('arranca en 100 y sigue en 101, sin exponer la jornada', async () => {
      const local = await seedLocal('num-a');
      const first = await postOrder(local).expect(201);
      expect(first.body.orderNumber).toBe(100);
      expect(first.body).not.toHaveProperty('jornadaDate');
      expect(await createNumber(local)).toBe(101);

      const track = await request(app.getHttpServer())
        .get(`/num-a/orders/${first.body.trackingUuid}/track`)
        .expect(200);
      expect(track.body.orderNumber).toBe(100);
    });

    it('cada local numera por su cuenta', async () => {
      const a = await seedLocal('num-a');
      const b = await seedLocal('num-b');
      expect(await createNumber(a)).toBe(100);
      expect(await createNumber(a)).toBe(101);
      expect(await createNumber(b)).toBe(100);
      expect(await createNumber(a)).toBe(102);
      expect(await createNumber(b)).toBe(101);
    });

    it('pedidos simultáneos no repiten ni saltean números', async () => {
      const local = await seedLocal('num-a');
      // Más pedidos que conexiones del pool (30), en tandas por IP distinta
      // para no chocar con el rate limit de 10 por minuto.
      const total = 40;
      const server = app.getHttpServer();
      // Un solo listen: supertest abre un puerto por request si no está escuchando.
      await new Promise<void>((done) => server.listen(0, done));

      const responses = await Promise.all(
        Array.from({ length: total }, (_, i) =>
          postOrder(local).set(
            'X-Forwarded-For',
            `10.0.0.${Math.floor(i / 5)}`,
          ),
        ),
      );

      expect(responses.map((r) => r.status)).toEqual(Array(total).fill(201));
      const numbers = responses
        .map((r) => r.body.orderNumber as number)
        .sort((x, y) => x - y);
      expect(numbers).toEqual(Array.from({ length: total }, (_, i) => 100 + i));
    });

    it('un pedido rechazado no consume número', async () => {
      const local = await seedLocal('num-a');
      expect(await createNumber(local)).toBe(100);
      await postOrder(local, 'Cliente', {
        items: [
          { productId: '00000000-0000-4000-8000-000000000000', quantity: 1 },
        ],
      }).expect(400);
      expect(await createNumber(local)).toBe(101);
    });

    it.each(['order_number', 'jornada_date'])(
      'la base exige %s en todos los pedidos',
      async (column) => {
        const local = await seedLocal('num-a');
        await createNumber(local);
        await expect(
          app.get(DataSource).query(`UPDATE orders SET ${column} = NULL`),
        ).rejects.toThrow(/null value/);
      },
    );

    it('la base rechaza un número repetido en la misma jornada', async () => {
      const local = await seedLocal('num-a');
      await createNumber(local);
      const second = await postOrder(local).expect(201);
      await expect(
        app
          .get(DataSource)
          .query(`UPDATE orders SET order_number = 100 WHERE id = $1`, [
            second.body.id,
          ]),
      ).rejects.toThrow(/UQ_orders_tenant_jornada_number/);
    });
  });

  describe('jornada', () => {
    it('turno 22:00-01:00: 23:30 y 00:30 comparten jornada; la siguiente vuelve a 100', async () => {
      const local = await seedLocal('num-a', { alwaysOpen: false });
      // 2026-10-22 es jueves (4)
      await seedSchedule(app, local.tenantId, 4, '22:00', '01:00');
      await seedSchedule(app, local.tenantId, 5, '22:00', '01:00');

      freezeTime(`2026-10-22T23:30:00${AR}`);
      const antes = await postOrder(local).expect(201);
      freezeTime(`2026-10-23T00:30:00${AR}`);
      const despues = await postOrder(local).expect(201);
      freezeTime(`2026-10-23T22:30:00${AR}`);
      const siguiente = await postOrder(local).expect(201);

      expect(antes.body.orderNumber).toBe(100);
      expect(despues.body.orderNumber).toBe(101);
      expect(siguiente.body.orderNumber).toBe(100);
      expect(await jornadaOf(antes.body.id)).toBe('2026-10-22');
      expect(await jornadaOf(despues.body.id)).toBe('2026-10-22');
      expect(await jornadaOf(siguiente.body.id)).toBe('2026-10-23');
    });

    it('usa la misma jornada que las estadísticas', async () => {
      const local = await seedLocal('num-a', { alwaysOpen: false });
      await seedSchedule(app, local.tenantId, 4, '22:00', '01:00');

      freezeTime(`2026-10-22T23:30:00${AR}`);
      const res = await postOrder(local).expect(201);
      expect(res.body.createdAt).toBe('2026-10-23T02:30:00.000Z');
      freezeTime(`2026-10-23T00:30:00${AR}`);
      await postOrder(local).expect(201);

      const during = await adminGet(local, '/admin/stats').expect(200);
      expect(during.body.ordersToday).toBe(2);
      freezeTime(`2026-10-23T01:00:00${AR}`);
      const after = await adminGet(local, '/admin/stats').expect(200);
      expect(after.body.ordersToday).toBe(0);
    });

    it('sin horarios cargados la jornada es el día calendario argentino', async () => {
      const local = await seedLocal('num-a', { alwaysOpen: false });
      freezeTime(`2026-10-22T23:59:00${AR}`);
      expect(await createFromPanel(local)).toBe(100);
      freezeTime(`2026-10-23T00:01:00${AR}`);
      expect(await createFromPanel(local)).toBe(100);
    });

    it('un pedido programado cuenta en la jornada en que se creó', async () => {
      const local = await seedLocal('num-a', { alwaysOpen: false });
      await seedSchedule(app, local.tenantId, 4, '22:00', '01:00');
      freezeTime(`2026-10-22T23:30:00${AR}`);
      const res = await postOrder(local, 'Cliente', {
        desiredDeliveryTime: `2026-10-23T00:45:00${AR}`,
      }).expect(201);
      expect(await jornadaOf(res.body.id)).toBe('2026-10-22');
    });
  });

  describe('búsqueda del panel', () => {
    async function seedSearch() {
      const a = await seedLocal('num-a');
      const b = await seedLocal('num-b');
      await createNumber(a, 'Ana');
      await createNumber(a, 'Beto');
      await createNumber(b, 'Carla');
      await createNumber(b, 'Beto');
      return a;
    }

    it.each([
      ['101', ['Beto']],
      ['#101', ['Beto']],
      [' #101 ', ['Beto']],
      ['ana', ['Ana']],
      ['10', []],
      ['Carla', []],
      ['99999999999999', []],
    ])('"%s" encuentra %j, solo del local', async (text, names) => {
      const local = await seedSearch();
      const q = `search=${encodeURIComponent(text)}`;

      const list = await adminGet(local, `?${q}`).expect(200);
      expect(
        list.body.data.map(
          (o: { customer: { name: string } }) => o.customer.name,
        ),
      ).toEqual(names);
      expect(list.body.total).toBe(names.length);
      for (const order of list.body.data) {
        expect(order.tenantId).toBe(local.tenantId);
      }

      const counts = await adminGet(local, `/admin/counts?${q}`).expect(200);
      expect(counts.body.PENDIENTE).toBe(names.length);
    });

    it('combina con los demás filtros y sigue buscando el número en el nombre', async () => {
      const local = await seedSearch();
      await seedOrderAt(app, local.tenantId, new Date(), {
        customerName: 'Mesa 101',
      });

      const all = await adminGet(local, '?search=101').expect(200);
      expect(
        all.body.data
          .map((o: { customer: { name: string } }) => o.customer.name)
          .sort(),
      ).toEqual(['Beto', 'Mesa 101']);

      const none = await adminGet(local, '?search=101&status=LISTO').expect(
        200,
      );
      expect(none.body.total).toBe(0);
    });

    it('ninguna ruta pública busca por número', async () => {
      const local = await seedSearch();
      const server = app.getHttpServer();
      await request(server).get(`/${local.slug}/orders/101/track`).expect(400);
      await request(server).get(`/${local.slug}/orders?search=101`).expect(401);
      await request(server)
        .get(`/${local.slug}/orders/admin/counts?search=101`)
        .expect(401);
    });
  });

  describe('WhatsApp', () => {
    it('el mensaje usa el mismo número que la respuesta', async () => {
      const local = await seedLocal('num-a');
      await createNumber(local);
      const order = await postOrder(local).expect(201);
      const res = await adminGet(
        local,
        `/${order.body.id}/whatsapp-link`,
      ).expect(200);

      expect(order.body.orderNumber).toBe(101);
      expect(res.body.message).toContain('Tu pedido #101 en');
      expect(res.body.message).toContain(`/pedido/${order.body.trackingUuid}`);
      expect(decodeURIComponent(res.body.url)).toContain('#101');
    });

    it('el mensaje de transferencia también usa el número', async () => {
      const local = await seedLocal('num-a');
      await app
        .get(DataSource)
        .query(
          `UPDATE tenants SET cbu = '1', alias = 'a', account_holder = 't', bank = 'b' WHERE id = $1`,
          [local.tenantId],
        );
      const order = await postOrder(local, 'Cliente', {
        paymentMethod: 'TRANSFERENCIA',
      }).expect(201);
      const res = await adminGet(
        local,
        `/${order.body.id}/whatsapp-link`,
      ).expect(200);
      expect(res.body.message).toContain('Tu pedido #100 en');
      expect(res.body.message).toContain('Alias: a');
    });
  });
});
