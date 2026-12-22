import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import { PasswordResetService } from '../src/modules/auth/password-reset.service';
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

const EMAIL = 'duenio@negocio.test';
const PASSWORD = 'secreto123';
const NEW_PASSWORD = 'nueva-clave-456';
const INVALID_LINK = 'El enlace venció o ya se usó. Pedí uno nuevo.';

let app: INestApplication;
let tenantId: string;
let userId: string;

const db = () => app.get(DataSource);
const createLink = () => app.get(PasswordResetService).createLink(userId);
const tokenOf = (link: string) => new URL(link).hash.slice(1);

const reset = (token: string, newPassword = NEW_PASSWORD) =>
  request(app.getHttpServer())
    .post('/auth/reset-password')
    .send({ token, newPassword });
const loginWith = (password: string, email = EMAIL) =>
  request(app.getHttpServer()).post('/auth/login').send({ email, password });

async function setPassword(id: string, password: string): Promise<void> {
  await db().query('UPDATE users SET password = $1 WHERE id = $2', [
    await bcrypt.hash(password, 4),
    id,
  ]);
}

async function expectInvalid(token: string): Promise<void> {
  const res = await reset(token).expect(400);
  expect(res.body.message).toBe(INVALID_LINK);
}

beforeAll(async () => {
  app = await createE2eApp();
});

beforeEach(async () => {
  await truncateAll(app);
  resetThrottle(app);
  tenantId = await seedTenant(app, 'negocio-test', 'Negocio Test');
  userId = await seedUser(app, tenantId, EMAIL);
  await setPassword(userId, PASSWORD);
});

afterAll(async () => {
  await truncateAll(app);
  await closeE2eApp(app);
});

describe('POST /auth/reset-password', () => {
  it('el enlace apunta al panel y el código no queda en la base', async () => {
    const link = await createLink();
    expect(link).toMatch(
      /^http:\/\/localhost:3001\/admin\/restablecer#[\w-]{43}$/,
    );

    const rows = await db().query('SELECT * FROM password_reset_tokens');
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(tokenOf(link));
  });

  it('cambia la contraseña y cierra las sesiones abiertas', async () => {
    const session = cookieFor(signToken(app, userId, tenantId));
    const me = () =>
      request(app.getHttpServer()).get('/auth/me').set('Cookie', session);
    await me().expect(200);

    await reset(tokenOf(await createLink())).expect(204);

    await me().expect(401);
    await loginWith(PASSWORD).expect(401);
    await loginWith(NEW_PASSWORD).expect(201);
  });

  it('sirve una sola vez', async () => {
    const token = tokenOf(await createLink());
    await reset(token).expect(204);
    await expectInvalid(token);
  });

  it('dos usos simultáneos: vale uno solo', async () => {
    const token = tokenOf(await createLink());
    const results = await Promise.all([
      reset(token, 'primera-clave'),
      reset(token, 'segunda-clave'),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
    const winner =
      results[0].status === 204 ? 'primera-clave' : 'segunda-clave';
    await loginWith(winner).expect(201);
  });

  it('dos enlaces de la misma cuenta a la vez: vale uno solo', async () => {
    const tokens = [tokenOf(await createLink()), tokenOf(await createLink())];
    const results = await Promise.all(tokens.map((token) => reset(token)));
    expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
  });

  it('vence a los 30 minutos', async () => {
    const token = tokenOf(await createLink());
    const [{ minutes }] = await db().query(
      `SELECT EXTRACT(EPOCH FROM expires_at - now()) / 60 AS minutes
         FROM password_reset_tokens`,
    );
    expect(Number(minutes)).toBeGreaterThan(29);
    expect(Number(minutes)).toBeLessThanOrEqual(30.1);

    await db().query(
      `UPDATE password_reset_tokens SET expires_at = now() - interval '1 second'`,
    );
    await expectInvalid(token);
    await loginWith(PASSWORD).expect(201);
  });

  it('rechaza un código inventado', async () => {
    await createLink();
    await expectInvalid('a'.repeat(43));
  });

  it('usar un enlace anula los demás de esa cuenta, y no los de otra', async () => {
    const other = tokenOf(await createLink());
    const otherUserId = await seedUser(app, tenantId, 'otro@negocio.test');
    const foreign = tokenOf(
      await app.get(PasswordResetService).createLink(otherUserId),
    );

    await reset(tokenOf(await createLink())).expect(204);

    await expectInvalid(other);
    await reset(foreign).expect(204);
  });

  it('cambiar la contraseña desde el panel anula los enlaces', async () => {
    const token = tokenOf(await createLink());
    await request(app.getHttpServer())
      .post('/auth/change-password')
      .set('Cookie', cookieFor(signToken(app, userId, tenantId)))
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
      .expect(204);

    await expectInvalid(token);
  });

  it('no sirve para un usuario desactivado, ni gasta el enlace', async () => {
    const token = tokenOf(await createLink());
    await db().query('UPDATE users SET is_active = false');
    await expectInvalid(token);

    await db().query('UPDATE users SET is_active = true');
    await loginWith(PASSWORD).expect(201);
    await reset(token).expect(204);
  });

  it('una contraseña corta no gasta el enlace', async () => {
    const token = tokenOf(await createLink());
    await reset(token, 'corta').expect(400);
    await reset(token).expect(204);
  });

  it('pasado el límite de intentos → 429', async () => {
    for (let i = 0; i < 10; i++) await reset('inventado').expect(400);
    await reset('inventado').expect(429);
  });
});
