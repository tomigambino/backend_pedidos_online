import { TransformFnParams } from 'class-transformer';

/** Para @Transform: los emails se guardan y se comparan siempre en minúsculas. */
export function normalizeEmail({ value }: TransformFnParams): unknown {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}
