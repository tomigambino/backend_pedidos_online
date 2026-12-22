import { ConfigService } from '@nestjs/config';

const DEFAULT_APP_URL = 'http://localhost:3000';

/**
 * Dirección pública del frontend, sin barra final. Se lee al usarla y no en una
 * constante: los módulos se importan antes de que ConfigModule cargue el .env.
 */
export function getAppUrl(configService: ConfigService): string {
  return configService
    .get<string>('APP_URL', DEFAULT_APP_URL)
    .replace(/\/+$/, '');
}
