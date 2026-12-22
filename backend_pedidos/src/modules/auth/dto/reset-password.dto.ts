import { IsNotEmpty, IsString } from 'class-validator';
import { IsNewPassword } from './is-new-password.decorator';

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  token: string;

  @IsNewPassword()
  newPassword: string;
}
