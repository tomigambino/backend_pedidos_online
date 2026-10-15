export class ExceptionResponseDto {
  id: string;
  date: string;
  isOpen: boolean;
  openingTime: string | null;
  closingTime: string | null;
  maxOrderTime: string | null;
  closesNextDay: boolean;
  reason: string | null;
}
