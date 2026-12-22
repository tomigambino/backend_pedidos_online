import { checkProductionEnv } from './check-production-env';

const VALID = {
  NODE_ENV: 'production',
  CORS_ORIGIN: 'https://pedilo.test',
  APP_URL: 'https://pedilo.test',
  JWT_SECRET: 'secreto',
};

describe('checkProductionEnv', () => {
  it('acepta la configuración completa', () => {
    expect(() => checkProductionEnv(VALID)).not.toThrow();
  });

  it('nombra todas las variables que faltan', () => {
    expect(() =>
      checkProductionEnv({ ...VALID, CORS_ORIGIN: undefined, APP_URL: ' ' }),
    ).toThrow('CORS_ORIGIN, APP_URL');
  });

  it('rechaza el comodín en CORS_ORIGIN', () => {
    expect(() => checkProductionEnv({ ...VALID, CORS_ORIGIN: '*' })).toThrow(
      /no \*/,
    );
  });

  it('fuera de producción no exige nada', () => {
    expect(() => checkProductionEnv({})).not.toThrow();
  });
});
