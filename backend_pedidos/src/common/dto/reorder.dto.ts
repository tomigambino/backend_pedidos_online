import { ArrayMaxSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

/** Ids en el orden en que se tienen que mostrar. */
export class ReorderDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids: string[];
}
