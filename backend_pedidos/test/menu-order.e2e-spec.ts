import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import {
  closeE2eApp,
  cookieFor,
  createE2eApp,
  resetThrottle,
  seedTenant,
  seedUser,
  signToken,
  truncateAll,
} from './e2e-app';

const SLUG = 'tenant-orden';

let app: INestApplication;
let cookie: string;

const post = async (path: string, body: object): Promise<string> => {
  const res = await request(app.getHttpServer())
    .post(`/${SLUG}/${path}`)
    .set('Cookie', cookie)
    .send(body)
    .expect(201);
  return res.body.id;
};

const patch = (path: string, body: object, as = cookie) =>
  request(app.getHttpServer())
    .patch(`/${SLUG}/${path}`)
    .set('Cookie', as)
    .send(body);

const names = async (path: string): Promise<string[]> => {
  const res = await request(app.getHttpServer())
    .get(`/${SLUG}/${path}`)
    .set('Cookie', cookie)
    .expect(200);
  return res.body.data.map((row: { name: string }) => row.name);
};

beforeAll(async () => {
  app = await createE2eApp();
});

beforeEach(async () => {
  await truncateAll(app);
  resetThrottle(app);
  const tenantId = await seedTenant(app, SLUG, 'Tenant Orden');
  const userId = await seedUser(app, tenantId, 'owner@orden.test');
  cookie = cookieFor(signToken(app, userId, tenantId));
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('Orden del menú', () => {
  it('las categorías nuevas van al final y se pueden reordenar', async () => {
    const pizzas = await post('categories', { name: 'Pizzas' });
    const bebidas = await post('categories', { name: 'Bebidas' });
    const postres = await post('categories', { name: 'Postres' });
    expect(await names('categories')).toEqual(['Pizzas', 'Bebidas', 'Postres']);

    await patch('categories/admin/order', {
      ids: [postres, pizzas, bebidas],
    }).expect(204);
    const expected = ['Postres', 'Pizzas', 'Bebidas'];
    expect(await names('categories')).toEqual(expected);
    expect(await names('categories/admin')).toEqual(expected);
  });

  it('los productos siguen el orden elegido, y al cambiar de categoría van al final', async () => {
    const pizzas = await post('categories', { name: 'Pizzas' });
    const otras = await post('categories', { name: 'Otras' });
    const product = (name: string, categoryId: string) =>
      post('products', { name, price: 100, categoryId });
    const muzza = await product('Muzza', pizzas);
    const fuga = await product('Fugazzeta', pizzas);
    await product('A', otras);
    await product('B', otras);

    await patch('products/admin/order', { ids: [fuga, muzza] }).expect(204);
    const all = await names('products');
    expect(all.indexOf('Fugazzeta')).toBeLessThan(all.indexOf('Muzza'));

    await patch(`products/${fuga}`, { categoryId: otras }).expect(200);
    expect((await names('products')).at(-1)).toBe('Fugazzeta');
  });

  it('exige sesión y rechaza ids de otro local sin cambiar nada', async () => {
    const a = await post('categories', { name: 'A' });
    const b = await post('categories', { name: 'B' });
    await request(app.getHttpServer())
      .patch(`/${SLUG}/categories/admin/order`)
      .send({ ids: [b, a] })
      .expect(401);

    const otherTenant = await seedTenant(app, 'otro-local', 'Otro');
    const otherUser = await seedUser(app, otherTenant, 'otro@orden.test');
    const other = cookieFor(signToken(app, otherUser, otherTenant));
    await patch('categories/admin/order', { ids: [b, a] }, other).expect(400);
    expect(await names('categories')).toEqual(['A', 'B']);
  });
});
