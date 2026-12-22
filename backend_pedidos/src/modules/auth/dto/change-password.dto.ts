import { IsNotEmpty, IsString } from 'class-validator';
import { IsNewPassword } from './is-new-password.decorator';

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword: string;

  @IsNewPassword()
  newPassword: string;
}
