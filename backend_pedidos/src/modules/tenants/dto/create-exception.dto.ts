import {
  IsString,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  ValidateIf,
  Matches,
  Validate,
} from 'class-validator';
import { OpeningNotEqualClosingConstraint } from './create-regular-schedule.dto';

export class CreateExceptionDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date: string;

  @IsBoolean()
  isOpen: boolean;

  @ValidateIf((o: CreateExceptionDto) => o.isOpen === true)
  @Validate(OpeningNotEqualClosingConstraint)
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{2}:\d{2}$/)
  openingTime?: string;

  @ValidateIf((o: CreateExceptionDto) => o.isOpen === true)
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{2}:\d{2}$/)
  closingTime?: string;

  @ValidateIf((o: CreateExceptionDto) => o.isOpen === true)
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{2}:\d{2}$/)
  maxOrderTime?: string;

  @IsString()
  @IsOptional()
  reason?: string;
}
