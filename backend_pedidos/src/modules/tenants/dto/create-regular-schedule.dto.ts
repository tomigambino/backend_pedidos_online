import {
  IsNumber,
  IsString,
  IsNotEmpty,
  IsOptional,
  Min,
  Max,
  Matches,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
} from 'class-validator';

// Rechaza openingTime === closingTime. Si closing < opening es válido y significa
// que el turno cierra al día siguiente. En PATCH parcial se completa en el service.
@ValidatorConstraint({ name: 'openingNotEqualClosing', async: false })
export class OpeningNotEqualClosingConstraint implements ValidatorConstraintInterface {
  validate(_: unknown, args: ValidationArguments): boolean {
    const candidate = args.object as {
      openingTime?: string;
      closingTime?: string;
    };
    if (!candidate.openingTime || !candidate.closingTime) return true;
    return (
      candidate.openingTime.slice(0, 5) !== candidate.closingTime.slice(0, 5)
    );
  }

  defaultMessage(): string {
    return 'openingTime y closingTime no pueden ser iguales; si closing es menor, representa el día siguiente';
  }
}

export class CreateRegularScheduleDto {
  @IsNumber()
  @Min(1)
  @Max(7)
  dayOfWeek: number;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{2}:\d{2}$/)
  @Validate(OpeningNotEqualClosingConstraint)
  openingTime: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{2}:\d{2}$/)
  closingTime: string;

  @IsString()
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, {
    message: 'maxOrderTime debe estar en formato HH:mm o HH:mm:ss',
  })
  maxOrderTime?: string;
}
