import { resolve } from 'path';
import * as dotenv from 'dotenv';
import { Client } from 'pg';
import type { Config } from 'jest';

/**
 * Cada worker de Jest usa su propia base, porque las suites vacían las tablas.
 * El worker 1 usa la de .env.test; las demás se crean acá si faltan.
 */
export default async function globalSetup(config: Config): Promise<void> {
  const env = dotenv.config({
    path: resolve(__dirname, '..', '.env.test'),
    override: true,
    quiet: true,
  }).parsed!;
  const client = new Client({
    host: env.DB_HOST,
    port: Number(env.DB_PORT),
    user: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
  });
  await client.connect();
  try {
    for (let id = 2; id <= Number(config.maxWorkers ?? 1); id++) {
      const name = `pedidos_online_${id}_test`;
      const { rowCount } = await client.query(
        'SELECT 1 FROM pg_database WHERE datname = $1',
        [name],
      );
      if (!rowCount) await client.query(`CREATE DATABASE ${name}`);
    }
  } finally {
    await client.end();
  }
}
