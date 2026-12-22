import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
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

const SLUG = 'tenant-checkout';
const PRODUCT_PRICE = 1000;
const DELIVERY_FEE = 500;

let app: INestApplication;
let tenantId: string;
let userId: string;
let categoryId: string;
let productId: string;
let token: string;

function auth(t: string) {
  return { Cookie: cookieFor(t) };
}

type TenantOverrides = {
  isOpen?: boolean;
  deliveryCostEnabled?: boolean;
  deliveryCost?: number | null;
};

async function seedBase(overrides: TenantOverrides = {}): Promise<void> {
  tenantId = await seedTenant(app, SLUG, 'Tenant Checkout', {
    alwaysOpen: true,
    ...overrides,
  });
  userId = await seedUser(app, tenantId, 'owner@checkout.test');
  categoryId = await seedCategory(app, tenantId, 'Cat');
  productId = await seedProduct(
    app,
    tenantId,
    categoryId,
    'Producto',
    PRODUCT_PRICE,
  );
  token = signToken(app, userId, tenantId);
}

async function resetDb(overrides: TenantOverrides = {}): Promise<void> {
  await truncateAll(app);
  resetThrottle(app);
  await seedBase(overrides);
}

function buildOrder(
  overrides: {
    deliveryType?: string;
    paymentMethod?: string;
    address?: string;
  } = {},
) {
  const payload: Record<string, unknown> = {
    items: [{ productId, quantity: 1 }],
    customer: { name: 'Cliente', phone: '1133334444' },
    paymentMethod: overrides.paymentMethod ?? 'EFECTIVO',
    deliveryType: overrides.deliveryType ?? 'RETIRO_LOCAL',
  };
  if (overrides.address !== undefined) {
    payload.address = overrides.address;
  }
  return payload;
}

beforeAll(async () => {
  app = await createE2eApp();
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('CU-01 · local cerrado rechaza pedidos', () => {
  beforeEach(async () => {
    await resetDb({ isOpen: false });
  });

  it('rechaza RETIRO_LOCAL con 400', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(buildOrder())
      .expect(400);

    expect(res.body.message).toMatch(/cerrado y no recibe pedidos/);
  });

  it('rechaza ENVIO_DOMICILIO con 400', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(
        buildOrder({
          deliveryType: 'ENVIO_DOMICILIO',
          address: 'Calle Falsa 123',
        }),
      )
      .expect(400);

    expect(res.body.message).toMatch(/cerrado y no recibe pedidos/);
  });

  it('no persiste ningún pedido', async () => {
    await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(buildOrder())
      .expect(400);

    const rows = await app
      .get(DataSource)
      .query('SELECT COUNT(*)::int AS c FROM orders');
    expect(rows[0].c).toBe(0);
  });
});

describe('CU-01 · local abierto acepta pedidos', () => {
  beforeEach(async () => {
    await resetDb({ isOpen: true });
  });

  it('crea RETIRO_LOCAL con 201', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(buildOrder())
      .expect(201);

    expect(res.body.status).toBe('PENDIENTE');
    expect(res.body.delivery).toBeNull();
  });
});

describe('CU-01 · total incluye envío fijo', () => {
  beforeEach(async () => {
    await resetDb({
      isOpen: true,
      deliveryCostEnabled: true,
      deliveryCost: DELIVERY_FEE,
    });
  });

  it('RETIRO_LOCAL no suma envío', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(buildOrder())
      .expect(201);

    expect(res.body.total).toBe(PRODUCT_PRICE);
    expect(res.body.delivery).toBeNull();
  });

  it('ENVIO_DOMICILIO suma el envío al total', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(
        buildOrder({
          deliveryType: 'ENVIO_DOMICILIO',
          address: 'Calle Falsa 123',
        }),
      )
      .expect(201);

    expect(res.body.total).toBe(PRODUCT_PRICE + DELIVERY_FEE);
    expect(res.body.delivery.deliveryFee).toBe(DELIVERY_FEE);
  });
});

describe('CU-01 · envío sin costo configurado', () => {
  beforeEach(async () => {
    await resetDb({
      isOpen: true,
      deliveryCostEnabled: false,
      deliveryCost: null,
    });
  });

  it('ENVIO_DOMICILIO no suma envío y queda fee null', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(
        buildOrder({
          deliveryType: 'ENVIO_DOMICILIO',
          address: 'Calle Falsa 123',
        }),
      )
      .expect(201);

    expect(res.body.total).toBe(PRODUCT_PRICE);
    expect(res.body.delivery.deliveryFee).toBeNull();
  });
});

describe('CU-01 · guard isOpen gana ante envío', () => {
  beforeEach(async () => {
    await resetDb({
      isOpen: false,
      deliveryCostEnabled: true,
      deliveryCost: DELIVERY_FEE,
    });
  });

  it('rechaza ENVIO_DOMICILIO aunque haya costo de envío', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(
        buildOrder({
          deliveryType: 'ENVIO_DOMICILIO',
          address: 'Calle Falsa 123',
        }),
      )
      .expect(400);

    expect(res.body.message).toMatch(/cerrado y no recibe pedidos/);
  });
});

describe('whatsapp-link · código de país', () => {
  beforeEach(async () => {
    await resetDb({ isOpen: true });
  });

  async function getLink(phone: string) {
    const created = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send({ ...buildOrder(), customer: { name: 'Cliente', phone } })
      .expect(201);

    return request(app.getHttpServer())
      .get(`/${SLUG}/orders/${created.body.id}/whatsapp-link`)
      .set(auth(token));
  }

  it.each([
    ['11 2345 6789', '5491123456789'],
    ['011 2345-6789', '5491123456789'],
    ['11 15 2345 6789', '5491123456789'],
    ['011 15 2345 6789', '5491123456789'],
    ['9 11 2345 6789', '5491123456789'],
    ['+54 11 2345 6789', '5491123456789'],
    ['+54 9 11 2345 6789', '5491123456789'],
    ['5491123456789', '5491123456789'],
    ['0351 15 234 5678', '5493512345678'],
    ['2966 15 456789', '5492966456789'],
    ['+598 99 123 456', '59899123456'],
    ['59899123456', '59899123456'],
  ])('%s → wa.me/%s', async (phone, expected) => {
    const res = await getLink(phone);

    expect(res.status).toBe(200);
    expect(res.body.url.split('?')[0]).toBe(`https://wa.me/${expected}`);
  });

  it.each(['2345 6789', '15 2345 6789', '+54 9 11 2345 6'])(
    'no acepta un número sin área o incompleto: %s',
    async (phone) => {
      const created = await request(app.getHttpServer())
        .post(`/${SLUG}/orders`)
        .send({ ...buildOrder(), customer: { name: 'Cliente', phone } })
        .expect(400);
      expect(String(created.body.message)).toMatch(/código de área/);
    },
  );
});

describe('CU-01 · topes y productos del pedido', () => {
  beforeEach(async () => {
    await resetDb({ isOpen: true });
  });

  const send = (items: unknown[]) =>
    request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send({ ...buildOrder(), items });

  it('acepta 50 renglones y rechaza 51', async () => {
    const line = { productId, quantity: 1 };
    const ok = await send(Array(50).fill(line)).expect(201);
    expect(ok.body.items).toHaveLength(50);
    expect(ok.body.subtotal).toBe(50 * PRODUCT_PRICE);

    const res = await send(Array(51).fill(line)).expect(400);
    expect(String(res.body.message)).toMatch(/hasta 50 productos/);
  });

  it('acepta 100 unidades de un producto y rechaza 101', async () => {
    await send([{ productId, quantity: 100 }]).expect(201);

    const res = await send([{ productId, quantity: 101 }]).expect(400);
    expect(String(res.body.message)).toMatch(/más de 100 unidades/);
  });

  it('cada renglón guarda el nombre, el precio y la cantidad de su producto', async () => {
    const otherId = await seedProduct(app, tenantId, categoryId, 'Otro', 250);
    const res = await send([
      { productId: otherId.toUpperCase(), quantity: 3 },
      { productId, quantity: 2 },
    ]).expect(201);

    const lines = res.body.items.map(
      (i: { name: string; price: number; quantity: number }) => [
        i.name,
        i.price,
        i.quantity,
      ],
    );
    expect(lines).toEqual([
      ['Otro', 250, 3],
      ['Producto', PRODUCT_PRICE, 2],
    ]);
    expect(res.body.subtotal).toBe(2 * PRODUCT_PRICE + 3 * 250);
  });

  it('si un solo producto no existe, rechaza todo el pedido', async () => {
    const missing = randomUUID();
    const res = await send([
      { productId, quantity: 1 },
      { productId: missing, quantity: 1 },
    ]).expect(400);

    expect(res.body.message).toBe(`Producto ${missing} no disponible`);
  });
});

describe('teléfono del cliente', () => {
  it('no se puede cambiar con el enlace de seguimiento', async () => {
    await resetDb({ isOpen: true });
    const order = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(buildOrder())
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/${SLUG}/orders/${order.body.trackingUuid}/customer/phone`)
      .send({ phone: '1199998888' })
      .expect(404);
  });
});

describe('CU-01 · tarjeta débito no aplica a envío', () => {
  beforeEach(async () => {
    await resetDb({ isOpen: true });
  });

  it('rechaza ENVIO_DOMICILIO con TARJETA_DEBITO', async () => {
    const res = await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(
        buildOrder({
          deliveryType: 'ENVIO_DOMICILIO',
          paymentMethod: 'TARJETA_DEBITO',
          address: 'Calle Falsa 123',
        }),
      )
      .expect(400);

    expect(res.body.message).toMatch(/tarjeta de débito/i);
  });

  it('acepta ENVIO_DOMICILIO con EFECTIVO', async () => {
    await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(
        buildOrder({
          deliveryType: 'ENVIO_DOMICILIO',
          paymentMethod: 'EFECTIVO',
          address: 'Calle Falsa 123',
        }),
      )
      .expect(201);
  });
});

describe('reglas de la base', () => {
  it.each([
    ['order_items', 'quantity = 0', 'CHK_order_items_quantity'],
    ['order_items', 'price = -1', 'CHK_order_items_price'],
    ['products', 'price = -1', 'CHK_products_price'],
    ['orders', 'total = -1', 'CHK_orders_total'],
    ['deliveries', 'delivery_fee = -1', 'CHK_deliveries_fee'],
    ['tenants', 'delivery_cost = -1', 'CHK_tenants_delivery_cost'],
  ])('%s rechaza %s', async (table, change, constraint) => {
    await resetDb({ isOpen: true });
    await request(app.getHttpServer())
      .post(`/${SLUG}/orders`)
      .send(
        buildOrder({
          deliveryType: 'ENVIO_DOMICILIO',
          address: 'Calle Falsa 123',
        }),
      )
      .expect(201);

    await expect(
      app.get(DataSource).query(`UPDATE ${table} SET ${change}`),
    ).rejects.toThrow(new RegExp(constraint));
  });
});
