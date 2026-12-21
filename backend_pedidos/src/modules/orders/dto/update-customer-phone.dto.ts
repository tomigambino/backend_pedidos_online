import { PickType } from '@nestjs/mapped-types';
import { CreateCustomerDto } from './create-customer.dto';

export class UpdateCustomerPhoneDto extends PickType(CreateCustomerDto, [
  'phone',
]) {}
