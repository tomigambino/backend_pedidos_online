/**
 * Genera a mano el enlace para que un dueño elija una contraseña nueva. Sirve
 * cuando no le llega el email.
 *
 *   npm run password-link -- duenio@local.com
 */
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { User } from '../modules/auth/entities/user.entity';
import {
  PasswordResetService,
  RESET_LINK_MINUTES,
} from '../modules/auth/password-reset.service';

async function run(): Promise<void> {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error('Falta el email del dueño.');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  try {
    const user = await app.get(DataSource).manager.findOne(User, {
      where: { email, isActive: true },
      relations: { tenant: true },
    });
    if (!user)
      throw new Error(`No hay un usuario activo con el email ${email}.`);

    const link = await app.get(PasswordResetService).createLink(user.id);
    console.log(`Local: ${user.tenant.name}`);
    console.log(`Vence en ${RESET_LINK_MINUTES} minutos y sirve una sola vez:`);
    console.log(link);
  } finally {
    await app.close();
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
