import { IsInt, IsNotEmpty, IsUUID, Max, Min } from 'class-validator';

export const MAX_ITEM_QUANTITY = 100;

export class CreateOrderItemDto {
  @IsUUID()
  @IsNotEmpty()
  productId: string;

  @IsInt()
  @Min(1)
  @Max(MAX_ITEM_QUANTITY, {
    message: `No se pueden pedir más de ${MAX_ITEM_QUANTITY} unidades de un producto`,
  })
  quantity: number;
}
