import { resolve } from 'path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import helmet from 'helmet';
import cookieParser = require('cookie-parser');

dotenv.config({
  path: resolve(__dirname, '..', '.env.test'),
  override: true,
  quiet: true,
});

const EXPECTED_PORT = '5434';

const workerId = Number(process.env.JEST_WORKER_ID ?? 1);
if (workerId > 1) {
  process.env.DB_NAME = `pedidos_online_${workerId}_test`;
}

const dbName = process.env.DB_NAME ?? '';
if (!/_test$/.test(dbName)) {
  throw new Error(
    `ABORT: los e2e nunca corren contra la base "${dbName}". Se esperaba un nombre terminado en _test.`,
  );
}
if (process.env.DB_PORT !== EXPECTED_PORT) {
  throw new Error(
    `ABORT: puerto de base inesperado "${process.env.DB_PORT}". Se esperaba ${EXPECTED_PORT}.`,
  );
}

const TABLES = [
  'order_items',
  'order_status_history',
  'order_adjustments',
  'orders',
  'customers',
  'deliveries',
  'products',
  'categories',
  'availability_exceptions',
  'regular_schedules',
  'password_reset_tokens',
  'users',
  'tenants',
];

export async function createE2eApp(): Promise<INestApplication> {
  // require perezoso a proposito: AppModule lee process.env.DB_* al importarse, asi que
  // tiene que cargarse despues de que dotenv haya inyectado .env.test.
  const { AppModule } =
    require('../src/app.module') as typeof import('../src/app.module');

  const app = await NestFactory.create(AppModule, { logger: false });

  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? '*',
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  await app.init();
  return app;
}

export function closeE2eApp(app: INestApplication): Promise<void> {
  return app.close();
}

export async function truncateAll(app: INestApplication): Promise<void> {
  await app
    .get(DataSource)
    .query(`TRUNCATE TABLE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
}

export function resetThrottle(app: INestApplication): void {
  app.get<ThrottlerStorageService>(getStorageToken()).storage.clear();
}

// ---------------------------------------------------------------------------
// Reloj congelado
// ---------------------------------------------------------------------------
// freezeTime congela SOLO `Date`, dejando reales todos los timers (setTimeout,
// setInterval, setImmediate, nextTick, etc.) para que supertest/HTTP y las
// conexiones de la base no se cuelguen con el reloj falso.
//
// Patrón obligatorio en cada suite que lo use:
//
//   import { freezeTime, restoreTime } from './e2e-app';
//
//   afterEach(() => restoreTime());
//
//   it('...', async () => {
//     freezeTime('2026-10-16T01:00:00-03:00'); // o un Date / epoch ms
//     // ...requests/queries con "ahora" fijo...
//   });
//
// `restoreTime` debe llamarse siempre en afterEach: si no, el reloj falso
// contamina el resto de los tests del worker.
const REAL_TIMER_APIS = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'nextTick',
  'hrtime',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
] as const;

export function freezeTime(date: Date | string | number = new Date()): void {
  const now = date instanceof Date ? date : new Date(date);
  jest.useFakeTimers({ now, doNotFake: [...REAL_TIMER_APIS] });
}

export function restoreTime(): void {
  jest.useRealTimers();
}

export function signToken(
  app: INestApplication,
  userId: string,
  tenantId: string,
  tokenVersion = 0,
): string {
  return app.get(JwtService).sign({ userId, tenantId, tokenVersion });
}

export function cookieFor(token: string): string {
  return `access_token=${token}`;
}

export async function seedTenant(
  app: INestApplication,
  slug: string,
  name: string,
  overrides?: {
    // Misma demora para retiro y para envío, salvo que se aclare la de envío.
    delayMinutes?: number;
    deliveryDelayMinutes?: number;
    // Turno de todo el día, todos los días: "lo antes posible" siempre entra.
    alwaysOpen?: boolean;
    isOpen?: boolean;
    deliveryCostEnabled?: boolean;
    deliveryCost?: number | null;
  },
): Promise<string> {
  const id = randomUUID();
  const pickupDelay = overrides?.delayMinutes ?? 0;
  const deliveryDelay = overrides?.deliveryDelayMinutes ?? pickupDelay;
  const isOpen = overrides?.isOpen ?? true;
  const deliveryCostEnabled = overrides?.deliveryCostEnabled ?? false;
  const deliveryCost = overrides?.deliveryCost ?? null;
  await app.get(DataSource).query(
    `INSERT INTO tenants
       (id, slug, name, is_open, pickup_delay_minutes, delivery_delay_minutes,
        delivery_cost_enabled, delivery_cost)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      slug,
      name,
      isOpen,
      pickupDelay,
      deliveryDelay,
      deliveryCostEnabled,
      deliveryCost,
    ],
  );
  if (overrides?.alwaysOpen) {
    for (let day = 1; day <= 7; day++) {
      await seedSchedule(app, id, day, '00:00', '23:59');
    }
  }
  return id;
}

export async function seedUser(
  app: INestApplication,
  tenantId: string,
  email: string,
): Promise<string> {
  const id = randomUUID();
  await app
    .get(DataSource)
    .query(
      `INSERT INTO users (id, tenant_id, email, password) VALUES ($1, $2, $3, 'no-se-usa-en-e2e')`,
      [id, tenantId, email],
    );
  return id;
}

export async function seedCategory(
  app: INestApplication,
  tenantId: string,
  name: string,
): Promise<string> {
  const id = randomUUID();
  await app
    .get(DataSource)
    .query(
      `INSERT INTO categories (id, tenant_id, name, is_active) VALUES ($1, $2, $3, true)`,
      [id, tenantId, name],
    );
  return id;
}

export async function seedProduct(
  app: INestApplication,
  tenantId: string,
  categoryId: string,
  name: string,
  price = 1000,
): Promise<string> {
  const id = randomUUID();
  await app.get(DataSource).query(
    `INSERT INTO products (id, tenant_id, category_id, name, price, is_active)
     VALUES ($1, $2, $3, $4, $5, true)`,
    [id, tenantId, categoryId, name, price],
  );
  return id;
}

export async function seedSchedule(
  app: INestApplication,
  tenantId: string,
  dayOfWeek: number,
  openingTime: string,
  closingTime: string,
  maxOrderTime?: string | null,
): Promise<string> {
  const id = randomUUID();
  await app.get(DataSource).query(
    `INSERT INTO regular_schedules (id, tenant_id, day_of_week, opening_time, closing_time, max_order_time)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, tenantId, dayOfWeek, openingTime, closingTime, maxOrderTime ?? null],
  );
  return id;
}

export async function seedException(
  app: INestApplication,
  tenantId: string,
  date: string,
  isOpen: boolean,
  openingTime?: string,
  closingTime?: string,
  maxOrderTime?: string | null,
): Promise<string> {
  const id = randomUUID();
  await app.get(DataSource).query(
    `INSERT INTO availability_exceptions (id, tenant_id, date, is_open, opening_time, closing_time, max_order_time)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      tenantId,
      date,
      isOpen,
      isOpen ? openingTime : null,
      isOpen ? closingTime : null,
      isOpen ? (maxOrderTime ?? null) : null,
    ],
  );
  return id;
}

// Mismo criterio que el backend para numerar, salvo la jornada: acá es el día
// calendario AR de `created_at` (no mira los turnos del local).
const seedJornada = (createdAt: string) =>
  `(${createdAt} AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const seedOrderNumber = (createdAt: string) =>
  `(SELECT COALESCE(MAX(order_number) + 1, 100) FROM orders
     WHERE tenant_id = $2 AND jornada_date = ${seedJornada(createdAt)})`;

export async function seedOrder(
  app: INestApplication,
  tenantId: string,
  customerName: string,
  total = 1000,
): Promise<string> {
  const ds = app.get(DataSource);
  const orderId = randomUUID();
  const customerId = randomUUID();

  await ds.query(
    `INSERT INTO customers (id, name, phone) VALUES ($1, $2, '1133334444')`,
    [customerId, customerName],
  );
  await ds.query(
    `INSERT INTO orders (id, tenant_id, status, tracking_uuid, subtotal, total, payment_method,
                         delivery_type, customer_id, jornada_date, order_number)
     VALUES ($1, $2, 'PENDIENTE', $3, $4, $4, 'EFECTIVO', 'RETIRO_LOCAL', $5,
             ${seedJornada('now()')}, ${seedOrderNumber('now()')})`,
    [orderId, tenantId, randomUUID(), total, customerId],
  );
  return orderId;
}

// Inserta un pedido con `created_at` explícito, porque el DEFAULT `now()` de
// Postgres NO respeta el reloj falso de Jest. Se usa con freezeTime para tests
// de estadísticas por jornada. Respeta el tenantId recibido.
export async function seedOrderAt(
  app: INestApplication,
  tenantId: string,
  createdAt: Date | string,
  options?: { total?: number; status?: string; customerName?: string },
): Promise<string> {
  const ds = app.get(DataSource);
  const orderId = randomUUID();
  const customerId = randomUUID();
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  const total = options?.total ?? 1000;
  const status = options?.status ?? 'PENDIENTE';
  const customerName = options?.customerName ?? 'Cliente jornada';

  await ds.query(
    `INSERT INTO customers (id, name, phone) VALUES ($1, $2, '1133334444')`,
    [customerId, customerName],
  );
  await ds.query(
    `INSERT INTO orders (id, tenant_id, status, tracking_uuid, subtotal, total, payment_method,
                         delivery_type, customer_id, created_at, updated_at,
                         jornada_date, order_number)
     VALUES ($1, $2, $3::orders_status_enum, $4, $5, $5, 'EFECTIVO', 'RETIRO_LOCAL', $6, $7, $7,
             ${seedJornada('$7::timestamptz')}, ${seedOrderNumber('$7::timestamptz')})`,
    [orderId, tenantId, status, randomUUID(), total, customerId, created],
  );
  return orderId;
}

export async function productNameById(
  app: INestApplication,
  productId: string,
): Promise<string> {
  const rows = await app
    .get(DataSource)
    .query(`SELECT name FROM products WHERE id = $1`, [productId]);
  return rows[0].name;
}
