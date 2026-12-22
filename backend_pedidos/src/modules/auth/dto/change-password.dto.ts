import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword: string;

  // bcrypt ignora lo que pasa de 72 bytes.
  @IsString()
  @MinLength(8, {
    message: 'La contraseña nueva tiene que tener al menos 8 caracteres',
  })
  @MaxLength(72, {
    message: 'La contraseña nueva puede tener hasta 72 caracteres',
  })
  newPassword: string;
}
