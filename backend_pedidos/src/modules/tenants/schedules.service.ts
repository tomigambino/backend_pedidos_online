import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RegularSchedule } from './entities/regular-schedule.entity';
import { AvailabilityException } from './entities/availability-exception.entity';
import { CreateRegularScheduleDto } from './dto/create-regular-schedule.dto';
import { UpdateRegularScheduleDto } from './dto/update-regular-schedule.dto';
import { RegularScheduleResponseDto } from './dto/regular-schedule-response.dto';
import { CreateExceptionDto } from './dto/create-exception.dto';
import { UpdateExceptionDto } from './dto/update-exception.dto';
import { ExceptionResponseDto } from './dto/exception-response.dto';
import { JornadaService } from './jornada.service';
import {
  closesNextDayFor,
  shiftDateKey,
  dayOfWeekFromDateKey,
  previousIsoDay,
  nextIsoDay,
  intervalAt,
  circularInterval,
  intervalsOverlapCircular,
  intervalsOverlap,
} from './utils/schedule-time.util';

/** Alta, baja y modificación de los horarios regulares y las excepciones. */
@Injectable()
export class SchedulesService {
  constructor(
    @InjectRepository(RegularSchedule)
    private readonly scheduleRepo: Repository<RegularSchedule>,
    @InjectRepository(AvailabilityException)
    private readonly exceptionRepo: Repository<AvailabilityException>,
    private readonly jornadaService: JornadaService,
  ) {}

  async findSchedule(tenantId: string): Promise<RegularScheduleResponseDto[]> {
    const schedules = await this.scheduleRepo.find({
      where: { tenantId },
      order: { dayOfWeek: 'ASC' },
    });
    return schedules.map((r) => this.toScheduleResponse(r));
  }

  async createSchedule(
    dto: CreateRegularScheduleDto,
    tenantId: string,
  ): Promise<RegularScheduleResponseDto> {
    this.assertOpeningNotEqualClosing(dto.openingTime, dto.closingTime);
    await this.assertNoScheduleOverlap(tenantId, {
      dayOfWeek: dto.dayOfWeek,
      openingTime: dto.openingTime,
      closingTime: dto.closingTime,
    });

    const schedule = new RegularSchedule();
    schedule.dayOfWeek = dto.dayOfWeek;
    schedule.openingTime = dto.openingTime;
    schedule.closingTime = dto.closingTime;
    schedule.maxOrderTime = dto.maxOrderTime ?? null;
    schedule.tenantId = tenantId;
    const saved = await this.scheduleRepo.save(schedule);
    return this.toScheduleResponse(saved);
  }

  async updateSchedule(
    id: string,
    dto: UpdateRegularScheduleDto,
    tenantId: string,
  ): Promise<RegularScheduleResponseDto> {
    const schedule = await this.findScheduleOrFail(id, tenantId);
    if (dto.dayOfWeek !== undefined) schedule.dayOfWeek = dto.dayOfWeek;
    if (dto.openingTime !== undefined) schedule.openingTime = dto.openingTime;
    if (dto.closingTime !== undefined) schedule.closingTime = dto.closingTime;
    if (dto.maxOrderTime !== undefined)
      schedule.maxOrderTime = dto.maxOrderTime;

    this.assertOpeningNotEqualClosing(
      schedule.openingTime,
      schedule.closingTime,
    );
    await this.assertNoScheduleOverlap(tenantId, {
      id,
      dayOfWeek: schedule.dayOfWeek,
      openingTime: schedule.openingTime,
      closingTime: schedule.closingTime,
    });

    const saved = await this.scheduleRepo.save(schedule);
    return this.toScheduleResponse(saved);
  }

  async deleteSchedule(id: string, tenantId: string): Promise<void> {
    const schedule = await this.findScheduleOrFail(id, tenantId);
    await this.scheduleRepo.remove(schedule);
  }

  async findExceptions(tenantId: string): Promise<ExceptionResponseDto[]> {
    const exceptions = await this.exceptionRepo.find({
      where: { tenantId },
      order: { date: 'DESC' },
    });
    return exceptions.map((e) => this.toExceptionResponse(e));
  }

  async createException(
    dto: CreateExceptionDto,
    tenantId: string,
  ): Promise<ExceptionResponseDto> {
    if (dto.isOpen) {
      this.assertOpeningNotEqualClosing(dto.openingTime!, dto.closingTime!);
      await this.assertNoExceptionOverlap(tenantId, {
        date: dto.date,
        openingTime: dto.openingTime!,
        closingTime: dto.closingTime!,
      });
    }

    const exception = new AvailabilityException();
    exception.date = dto.date;
    exception.isOpen = dto.isOpen;
    exception.openingTime = dto.isOpen ? (dto.openingTime ?? null) : null;
    exception.closingTime = dto.isOpen ? (dto.closingTime ?? null) : null;
    exception.maxOrderTime = dto.isOpen ? (dto.maxOrderTime ?? null) : null;
    exception.reason = dto.reason ?? null;
    exception.tenantId = tenantId;
    const saved = await this.exceptionRepo.save(exception);
    return this.toExceptionResponse(saved);
  }

  async updateException(
    id: string,
    dto: UpdateExceptionDto,
    tenantId: string,
  ): Promise<ExceptionResponseDto> {
    const exception = await this.findExceptionOrFail(id, tenantId);
    if (dto.date !== undefined) exception.date = dto.date;
    if (dto.isOpen !== undefined) exception.isOpen = dto.isOpen;
    if (dto.openingTime !== undefined) exception.openingTime = dto.openingTime;
    if (dto.closingTime !== undefined) exception.closingTime = dto.closingTime;
    if (dto.maxOrderTime !== undefined)
      exception.maxOrderTime = dto.maxOrderTime;
    if (dto.isOpen === false) {
      exception.openingTime = null;
      exception.closingTime = null;
      exception.maxOrderTime = null;
    }
    if (dto.reason !== undefined) exception.reason = dto.reason;

    if (exception.isOpen) {
      if (!exception.openingTime || !exception.closingTime) {
        throw new BadRequestException(
          'Una excepción abierta requiere openingTime y closingTime',
        );
      }
      this.assertOpeningNotEqualClosing(
        exception.openingTime,
        exception.closingTime,
      );
      await this.assertNoExceptionOverlap(tenantId, {
        id,
        date: exception.date,
        openingTime: exception.openingTime,
        closingTime: exception.closingTime,
      });
    }

    const saved = await this.exceptionRepo.save(exception);
    return this.toExceptionResponse(saved);
  }

  async deleteException(id: string, tenantId: string): Promise<void> {
    const exception = await this.findExceptionOrFail(id, tenantId);
    await this.exceptionRepo.remove(exception);
  }

  private async findScheduleOrFail(
    id: string,
    tenantId: string,
  ): Promise<RegularSchedule> {
    const schedule = await this.scheduleRepo.findOne({
      where: { id, tenantId },
    });
    if (!schedule) throw new NotFoundException('Horario no encontrado');
    return schedule;
  }

  private async findExceptionOrFail(
    id: string,
    tenantId: string,
  ): Promise<AvailabilityException> {
    const exception = await this.exceptionRepo.findOne({
      where: { id, tenantId },
    });
    if (!exception) throw new NotFoundException('Excepción no encontrada');
    return exception;
  }

  private toScheduleResponse(
    schedule: RegularSchedule,
  ): RegularScheduleResponseDto {
    return {
      id: schedule.id,
      dayOfWeek: schedule.dayOfWeek,
      openingTime: schedule.openingTime,
      closingTime: schedule.closingTime,
      maxOrderTime: schedule.maxOrderTime,
      closesNextDay: closesNextDayFor(
        schedule.openingTime,
        schedule.closingTime,
      ),
    };
  }

  private toExceptionResponse(
    exception: AvailabilityException,
  ): ExceptionResponseDto {
    return {
      id: exception.id,
      date: exception.date,
      isOpen: exception.isOpen,
      openingTime: exception.openingTime,
      closingTime: exception.closingTime,
      maxOrderTime: exception.maxOrderTime,
      closesNextDay:
        exception.isOpen &&
        !!exception.openingTime &&
        !!exception.closingTime &&
        closesNextDayFor(exception.openingTime, exception.closingTime),
      reason: exception.reason,
    };
  }

  private assertOpeningNotEqualClosing(
    openingTime: string,
    closingTime: string,
  ): void {
    if (openingTime.slice(0, 5) === closingTime.slice(0, 5)) {
      throw new BadRequestException(
        'openingTime y closingTime no pueden ser iguales; si closing es menor, representa el día siguiente',
      );
    }
  }

  private async assertNoScheduleOverlap(
    tenantId: string,
    candidate: {
      id?: string;
      dayOfWeek: number;
      openingTime: string;
      closingTime: string;
    },
  ): Promise<void> {
    const candidateInterval = circularInterval(
      candidate.dayOfWeek,
      candidate.openingTime,
      candidate.closingTime,
    );

    const regulars = await this.scheduleRepo.find({ where: { tenantId } });
    for (const regular of regulars) {
      if (candidate.id && regular.id === candidate.id) continue;
      const interval = circularInterval(
        regular.dayOfWeek,
        regular.openingTime,
        regular.closingTime,
      );
      if (intervalsOverlapCircular(candidateInterval, interval)) {
        throw new BadRequestException(
          'El turno se solapa con otro horario existente del mismo día',
        );
      }
    }

    // El turno regular se repite semanalmente, así que convive con las
    // excepciones puntuales de los días vecinos (anterior y siguiente).
    const previousDay = previousIsoDay(candidate.dayOfWeek);
    const nextDay = nextIsoDay(candidate.dayOfWeek);
    const exceptions = await this.exceptionRepo.find({
      where: { tenantId, isOpen: true },
    });
    for (const exception of exceptions) {
      const exceptionDay = dayOfWeekFromDateKey(exception.date);
      if (exceptionDay !== previousDay && exceptionDay !== nextDay) continue;
      const interval = circularInterval(
        exceptionDay,
        exception.openingTime!,
        exception.closingTime!,
      );
      if (intervalsOverlapCircular(candidateInterval, interval)) {
        throw new BadRequestException(
          'El turno se solapa con una excepción existente en un día vecino',
        );
      }
    }
  }

  private async assertNoExceptionOverlap(
    tenantId: string,
    candidate: {
      id?: string;
      date: string;
      openingTime: string;
      closingTime: string;
    },
  ): Promise<void> {
    const previousDate = shiftDateKey(candidate.date, -1);
    const nextDate = shiftDateKey(candidate.date, 1);
    const candidateInterval = intervalAt(
      1440,
      candidate.openingTime,
      candidate.closingTime,
    );

    // 1) Otras excepciones abiertas de fecha-1, fecha y fecha+1.
    const openExceptions = await this.exceptionRepo.find({
      where: { tenantId, isOpen: true },
    });
    for (const exception of openExceptions) {
      if (candidate.id && exception.id === candidate.id) continue;
      let baseOffset: number | null = null;
      if (exception.date === candidate.date) baseOffset = 1440;
      else if (exception.date === previousDate) baseOffset = 0;
      else if (exception.date === nextDate) baseOffset = 2880;
      if (baseOffset === null) continue;

      const interval = intervalAt(
        baseOffset,
        exception.openingTime!,
        exception.closingTime!,
      );
      if (intervalsOverlap(candidateInterval, interval)) {
        throw new BadRequestException(
          'La excepción se solapa con otra excepción existente',
        );
      }
    }

    // 2) Turno efectivo del día anterior que cruza hacia esta fecha.
    const previousSlots = await this.jornadaService.effectiveSlotsForDate(
      tenantId,
      previousDate,
    );
    for (const slot of previousSlots) {
      const interval = intervalAt(0, slot.openingTime, slot.closingTime);
      if (intervalsOverlap(candidateInterval, interval)) {
        throw new BadRequestException(
          'La excepción se solapa con el turno del día anterior que cruza medianoche',
        );
      }
    }

    // 3) Turno efectivo del día siguiente, sólo si esta excepción cruza medianoche.
    if (closesNextDayFor(candidate.openingTime, candidate.closingTime)) {
      const nextSlots = await this.jornadaService.effectiveSlotsForDate(
        tenantId,
        nextDate,
      );
      for (const slot of nextSlots) {
        const interval = intervalAt(2880, slot.openingTime, slot.closingTime);
        if (intervalsOverlap(candidateInterval, interval)) {
          throw new BadRequestException(
            'La excepción se solapa con el turno del día siguiente',
          );
        }
      }
    }
  }
}
