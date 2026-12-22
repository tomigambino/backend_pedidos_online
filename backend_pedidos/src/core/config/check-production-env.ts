const REQUIRED = ['CORS_ORIGIN', 'APP_URL', 'JWT_SECRET'];

/**
 * En producción corta el arranque si falta una variable. Sin ellas la API
 * enciende igual, pero el panel no funciona o los enlaces apuntan a localhost.
 */
export function checkProductionEnv(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV !== 'production') return;

  const missing = REQUIRED.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Faltan variables de entorno: ${missing.join(', ')}`);
  }
  if (env.CORS_ORIGIN === '*') {
    throw new Error('CORS_ORIGIN tiene que ser la dirección del sitio, no *');
  }
}
