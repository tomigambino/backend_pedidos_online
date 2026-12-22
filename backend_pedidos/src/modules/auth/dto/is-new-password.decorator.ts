import { applyDecorators } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** Reglas de una contraseña nueva. bcrypt ignora lo que pasa de 72 bytes. */
export function IsNewPassword() {
  return applyDecorators(
    IsString(),
    MinLength(8, {
      message: 'La contraseña nueva tiene que tener al menos 8 caracteres',
    }),
    MaxLength(72, {
      message: 'La contraseña nueva puede tener hasta 72 caracteres',
    }),
  );
}
