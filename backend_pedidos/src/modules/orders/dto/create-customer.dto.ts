import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { HasAreaCode } from '../utils/phone.util';

export class CreateCustomerDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(/^[a-zA-ZÀ-ÿñÑ\s']{2,}$/, {
    message: 'El nombre solo puede contener letras, espacios y apóstrofes',
  })
  name: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[0-9+\-\s()]{6,20}$/, {
    message:
      'El teléfono debe contener solo números, espacios, +, - o paréntesis (6 a 20 caracteres)',
  })
  @HasAreaCode()
  phone: string;

  @IsString()
  @IsOptional()
  @MaxLength(200)
  address?: string;
}
