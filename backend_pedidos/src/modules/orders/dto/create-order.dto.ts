import {
  IsArray,
  IsEnum,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  ValidateIf,
  ValidateNested,
  ArrayMaxSize,
  ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaymentMethod } from '../../../common/enums/payment-method.enum';
import { DeliveryType } from '../../../common/enums/delivery-type.enum';
import { CreateOrderItemDto } from './create-order-item.dto';
import { CreateCustomerDto } from './create-customer.dto';

export const MAX_ORDER_ITEMS = 50;

export class CreateOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_ITEMS, {
    message: `Un pedido puede tener hasta ${MAX_ORDER_ITEMS} productos distintos`,
  })
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items: CreateOrderItemDto[];

  @ValidateNested()
  @Type(() => CreateCustomerDto)
  customer: CreateCustomerDto;

  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(99_999_999)
  cashAmount?: number;

  @IsEnum(DeliveryType)
  deliveryType: DeliveryType;

  @ValidateIf(
    (o: CreateOrderDto) => o.deliveryType === DeliveryType.ENVIO_DOMICILIO,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Matches(/[a-zA-Z]/, {
    message: 'La dirección debe incluir el nombre de la calle, no solo números',
  })
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;

  @ValidateIf(
    (o: CreateOrderDto) => o.deliveryType === DeliveryType.ENVIO_DOMICILIO,
  )
  @IsOptional()
  @IsString()
  @MaxLength(300)
  deliveryNotes?: string;

  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  desiredDeliveryTime?: string;
}
