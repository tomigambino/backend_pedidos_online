import { IsBoolean } from 'class-validator';

export class UpdateOrderPaymentDto {
  @IsBoolean()
  paid: boolean;
}
