import { IsInt, Max, Min } from 'class-validator';

export class UpdateEstimatedTimeDto {
  // Minutos que se suman a la hora estimada, o que se restan si es negativo.
  @IsInt()
  @Min(-600)
  @Max(600)
  addMinutes: number;
}
