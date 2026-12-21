import { INestApplication } from '@nestjs/common';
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

let app: INestApplication;
const originalAppUrl = process.env.APP_URL;

beforeAll(async () => {
  app = await createE2eApp();
});

beforeEach(async () => {
  await truncateAll(app);
  resetThrottle(app);
});

afterEach(() => {
  process.env.APP_URL = originalAppUrl;
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('Enlace de seguimiento en el mensaje de WhatsApp', () => {
  // APP_URL cambia con la app ya importada: si volviera a leerse al importar el
  // módulo (antes de que se cargue el .env), estos tests fallan.
  it.each([
    ['https://pedidos.example.test', 'sin barra final'],
    ['https://pedidos.example.test/', 'con barra final'],
  ])('usa APP_URL %s (%s)', async (appUrl) => {
    const slug = 'wa-local';
    const tenantId = await seedTenant(app, slug, 'Local WhatsApp', {
      alwaysOpen: true,
    });
    const userId = await seedUser(app, tenantId, 'owner@wa.test');
    const categoryId = await seedCategory(app, tenantId, 'Cat');
    const productId = await seedProduct(app, tenantId, categoryId, 'Producto');
    const order = await request(app.getHttpServer())
      .post(`/${slug}/orders`)
      .send({
        items: [{ productId, quantity: 1 }],
        customer: { name: 'Ana', phone: '1133334444' },
        paymentMethod: 'EFECTIVO',
        deliveryType: 'RETIRO_LOCAL',
      })
      .expect(201);

    process.env.APP_URL = appUrl;
    const res = await request(app.getHttpServer())
      .get(`/${slug}/orders/${order.body.id}/whatsapp-link`)
      .set({ Cookie: cookieFor(signToken(app, userId, tenantId)) })
      .expect(200);

    const link = `https://pedidos.example.test/${slug}/pedido/${order.body.trackingUuid}`;
    expect(res.body.message).toContain(`acá: ${link}.`);
    expect(new URL(res.body.url).searchParams.get('text')).toBe(
      res.body.message,
    );
  });
});
