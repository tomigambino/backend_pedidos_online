import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import {
  closeE2eApp,
  cookieFor,
  createE2eApp,
  resetThrottle,
  seedCategory,
  seedOrderAt,
  seedProduct,
  seedTenant,
  seedUser,
  signToken,
  truncateAll,
} from './e2e-app';

const SLUG = 'paginado';
const TOTAL = 25;

type ListedOrder = { id: string; items: unknown[] };

let app: INestApplication;
let token: string;
let orderIds: string[];

function getPage(page: number, limit: number) {
  return request(app.getHttpServer())
    .get(`/${SLUG}/orders?page=${page}&limit=${limit}`)
    .set({ Cookie: cookieFor(token) })
    .expect(200);
}

beforeAll(async () => {
  app = await createE2eApp();
  await truncateAll(app);
  resetThrottle(app);

  const tenantId = await seedTenant(app, SLUG, 'Paginado');
  const userId = await seedUser(app, tenantId, 'owner@paginado.test');
  token = signToken(app, userId, tenantId);
  const categoryId = await seedCategory(app, tenantId, 'Categoría');
  const productId = await seedProduct(app, tenantId, categoryId, 'Producto');

  // Todos en el mismo instante: el orden depende solo del desempate.
  orderIds = [];
  for (let i = 0; i < TOTAL; i++) {
    const orderId = await seedOrderAt(
      app,
      tenantId,
      '2026-10-22T20:00:00-03:00',
      { customerName: `Cliente ${i}` },
    );
    orderIds.push(orderId);
    for (const name of ['A', 'B', 'C']) {
      await app.get(DataSource).query(
        `INSERT INTO order_items (order_id, product_id, name, price, quantity)
         VALUES ($1, $2, $3, 1000, 1)`,
        [orderId, productId, name],
      );
    }
  }
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('Paginación de GET /:tenant/orders', () => {
  it('recorre todos los pedidos sin repetir ni saltear, aunque compartan createdAt', async () => {
    const seen: ListedOrder[] = [];
    for (const [page, expected] of [
      [1, 10],
      [2, 10],
      [3, 5],
    ]) {
      const res = await getPage(page, 10);
      expect(res.body).toMatchObject({ total: TOTAL, page, totalPages: 3 });
      expect(res.body.data).toHaveLength(expected);
      seen.push(...(res.body.data as ListedOrder[]));
    }

    // Postgres ordena los uuid igual que su texto en minúsculas.
    expect(seen.map((o) => o.id)).toEqual([...orderIds].sort().reverse());
  });

  it('el límite cuenta pedidos y no filas: cada uno llega con todos sus productos', async () => {
    const res = await getPage(1, 10);

    expect((res.body.data as ListedOrder[]).map((o) => o.items.length)).toEqual(
      Array(10).fill(3),
    );
  });

  it('una página posterior a la última llega vacía y conserva el total', async () => {
    const res = await getPage(4, 10);

    expect(res.body).toMatchObject({ data: [], total: TOTAL, totalPages: 3 });
  });
});
