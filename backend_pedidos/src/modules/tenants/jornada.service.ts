import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RegularSchedule } from './entities/regular-schedule.entity';
import { AvailabilityException } from './entities/availability-exception.entity';
import {
  getDateInAR,
  formatHourMinuteInAR,
  parseHHmmToMinutes,
  formatMinutesAsHHmm,
  closesNextDayFor,
  computeMaxOrderMinutes,
  shiftDateKey,
  arDateTimeToUtc,
  dayOfWeekFromDateKey,
} from './utils/schedule-time.util';

// Turno efectivo sobre la línea de tiempo continua (ayer 00:00 = 0, hoy 00:00 = 1440).
export type EffectiveShift = {
  sourceType: 'regular' | 'exception';
  sourceDay: 'yesterday' | 'today';
  sourceId: string;
  openingTime: string;
  closingTime: string;
  maxOrderTime: string;
  closesNextDay: boolean;
  startTimeline: number;
  closingTimeline: number;
  maxOrderTimeline: number;
  startDate: Date;
  closingDate: Date;
  maxOrderDate: Date;
};

// Jornada (día operativo completo) de una fecha calendario: [startDate, endDate).
export type JornadaWindow = {
  operationalDate: string;
  startDate: Date;
  endDate: Date;
};

// Turno crudo de una fecha (excepción abierta o regular), sin normalizar a la línea.
export type EffectiveSlot = {
  openingTime: string;
  closingTime: string;
  maxOrderTime: string | null;
  sourceType: 'regular' | 'exception';
  sourceId: string;
};

/** Resuelve los turnos efectivos y la jornada en curso. No modifica horarios. */
@Injectable()
export class JornadaService {
  constructor(
    @InjectRepository(RegularSchedule)
    private readonly scheduleRepo: Repository<RegularSchedule>,
    @InjectRepository(AvailabilityException)
    private readonly exceptionRepo: Repository<AvailabilityException>,
  ) {}

  // Turnos efectivos de ayer y de hoy sobre la línea de tiempo continua.
  // Cada día resuelve por separado (una excepción reemplaza sólo los regulares de
  // ESE día), y recién después se unen y ordenan por inicio.
  async resolveEffectiveShifts(
    tenantId: string,
    now: Date,
    minimumDeliveryTime: number,
  ): Promise<EffectiveShift[]> {
    const todayKey = getDateInAR(now);
    const yesterdayKey = shiftDateKey(todayKey, -1);

    const yesterdaySlots = await this.effectiveSlotsForDate(
      tenantId,
      yesterdayKey,
    );
    const todaySlots = await this.effectiveSlotsForDate(tenantId, todayKey);

    const shifts: EffectiveShift[] = [];

    // De ayer sólo interesan los turnos que cruzan medianoche: los demás ya
    // terminaron antes de hoy 00:00.
    for (const slot of yesterdaySlots) {
      const opening = parseHHmmToMinutes(slot.openingTime);
      const closing = parseHHmmToMinutes(slot.closingTime);
      if (closing >= opening) continue;
      const closingExtended = closing + 1440;
      shifts.push(
        this.buildEffectiveShift(
          'yesterday',
          yesterdayKey,
          slot,
          opening,
          closingExtended,
          computeMaxOrderMinutes(
            opening,
            closingExtended,
            minimumDeliveryTime,
            slot.maxOrderTime,
          ),
        ),
      );
    }

    for (const slot of todaySlots) {
      const opening = parseHHmmToMinutes(slot.openingTime);
      const closing = parseHHmmToMinutes(slot.closingTime);
      const closingExtended = closing < opening ? closing + 1440 : closing;
      shifts.push(
        this.buildEffectiveShift(
          'today',
          yesterdayKey,
          slot,
          opening,
          closingExtended,
          computeMaxOrderMinutes(
            opening,
            closingExtended,
            minimumDeliveryTime,
            slot.maxOrderTime,
          ),
        ),
      );
    }

    return shifts.sort((a, b) => a.startTimeline - b.startTimeline);
  }

  // Turno objetivo: el primero por inicio cuyo maxOrderTime todavía no pasó
  // (si estamos dentro de un turno, ese; si estamos entre turnos, el que viene).
  async resolveTargetShift(
    tenantId: string,
    now: Date,
    minimumDeliveryTime: number,
  ): Promise<EffectiveShift | null> {
    const shifts = await this.resolveEffectiveShifts(
      tenantId,
      now,
      minimumDeliveryTime,
    );
    const nowTimeline = 1440 + parseHHmmToMinutes(formatHourMinuteInAR(now));
    return shifts.find((s) => s.maxOrderTimeline >= nowTimeline) ?? null;
  }

  // anchorDateKey es SIEMPRE el día de ayer (00:00 = 0 de la línea), no el día
  // del turno: los turnos de hoy viven en minutesFromMidnight >= 1440.
  private buildEffectiveShift(
    sourceDay: 'yesterday' | 'today',
    anchorDateKey: string,
    slot: EffectiveSlot,
    opening: number,
    closingExtended: number,
    maxOrderExtended: number,
  ): EffectiveShift {
    const base = sourceDay === 'yesterday' ? 0 : 1440;
    const startTimeline = base + opening;
    const closingTimeline = base + closingExtended;
    const maxOrderTimeline = base + maxOrderExtended;
    return {
      sourceType: slot.sourceType,
      sourceDay,
      sourceId: slot.sourceId,
      openingTime: slot.openingTime.slice(0, 5),
      closingTime: slot.closingTime.slice(0, 5),
      maxOrderTime: formatMinutesAsHHmm(maxOrderExtended),
      closesNextDay: closesNextDayFor(slot.openingTime, slot.closingTime),
      startTimeline,
      closingTimeline,
      maxOrderTimeline,
      startDate: arDateTimeToUtc(anchorDateKey, startTimeline),
      closingDate: arDateTimeToUtc(anchorDateKey, closingTimeline),
      maxOrderDate: arDateTimeToUtc(anchorDateKey, maxOrderTimeline),
    };
  }

  // Jornada (día operativo completo) de una fecha calendario D: [inicio(D), fin(D)).
  //   inicio(D) = frontera que deja atrás el día D-1 (cierre real del turno que
  //               cruza medianoche, o 00:00 AR de D si D-1 no arrastra turno).
  //   fin(D)    = frontera que cierra D hacia D+1.
  // Ambas fronteras salen de la MISMA función, así que fin(D-1) === inicio(D)
  // siempre (sin huecos ni solapes), incluso con excepciones.
  async getJornadaWindowForDate(
    tenantId: string,
    dateKey: string,
  ): Promise<JornadaWindow> {
    const [startDate, endDate] = await Promise.all([
      this.jornadaBoundaryAfter(tenantId, shiftDateKey(dateKey, -1)),
      this.jornadaBoundaryAfter(tenantId, dateKey),
    ]);
    return { operationalDate: dateKey, startDate, endDate };
  }

  // Jornada activa: la de hoy, salvo que "ahora" caiga todavía dentro del arrastre
  // del día anterior (now < inicio(hoy)), en cuyo caso es la de ayer.
  async getCurrentJornadaWindow(
    tenantId: string,
    now: Date = new Date(),
  ): Promise<JornadaWindow> {
    const calendarDate = getDateInAR(now);
    const todayWindow = await this.getJornadaWindowForDate(
      tenantId,
      calendarDate,
    );
    if (now < todayWindow.startDate) {
      return this.getJornadaWindowForDate(
        tenantId,
        shiftDateKey(calendarDate, -1),
      );
    }
    return todayWindow;
  }

  // Frontera que separa la jornada de dateKey de la del día siguiente: el cierre
  // real (closingDate, no maxOrderDate) del turno efectivo de dateKey que cruza
  // medianoche, o 00:00 AR de dateKey+1 si ninguno cruza. No depende de
  // minimumDeliveryTime.
  private async jornadaBoundaryAfter(
    tenantId: string,
    dateKey: string,
  ): Promise<Date> {
    const slots = await this.effectiveSlotsForDate(tenantId, dateKey);
    let boundary = arDateTimeToUtc(dateKey, 1440);
    for (const slot of slots) {
      const opening = parseHHmmToMinutes(slot.openingTime);
      const closing = parseHHmmToMinutes(slot.closingTime);
      if (closing >= opening) continue;
      const closingNextDay = arDateTimeToUtc(dateKey, 1440 + closing);
      if (closingNextDay > boundary) boundary = closingNextDay;
    }
    return boundary;
  }

  // Turnos efectivos de una fecha concreta: su excepción (si isOpen=true) o, si no
  // hay ninguna excepción para esa fecha, los regulares de ese día de la semana.
  async effectiveSlotsForDate(
    tenantId: string,
    dateKey: string,
  ): Promise<EffectiveSlot[]> {
    const exceptions = await this.exceptionRepo.find({
      where: { tenantId, date: dateKey },
    });
    if (exceptions.length > 0) {
      return exceptions
        .filter((e) => e.isOpen && e.openingTime && e.closingTime)
        .map((e) => ({
          openingTime: e.openingTime!,
          closingTime: e.closingTime!,
          maxOrderTime: e.maxOrderTime,
          sourceType: 'exception' as const,
          sourceId: e.id,
        }));
    }

    const dayOfWeek = dayOfWeekFromDateKey(dateKey);
    const regulars = await this.scheduleRepo.find({
      where: { tenantId, dayOfWeek },
    });
    return regulars.map((r) => ({
      openingTime: r.openingTime,
      closingTime: r.closingTime,
      maxOrderTime: r.maxOrderTime,
      sourceType: 'regular' as const,
      sourceId: r.id,
    }));
  }
}
