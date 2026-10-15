export class RegularScheduleResponseDto {
  id: string;
  dayOfWeek: number;
  openingTime: string;
  closingTime: string;
  maxOrderTime: string | null;
  closesNextDay: boolean;
}
