import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { checkProductionEnv } from './core/config/check-production-env';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- el paquete exporta con module.exports
import cookieParser = require('cookie-parser');

async function bootstrap() {
  checkProductionEnv(process.env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.set('trust proxy', 1);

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
  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
