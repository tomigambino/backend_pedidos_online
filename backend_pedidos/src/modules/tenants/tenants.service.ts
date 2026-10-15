import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Tenant } from './entities/tenant.entity';
import { RegularSchedule } from './entities/regular-schedule.entity';
import { AvailabilityException } from './entities/availability-exception.entity';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { CreateRegularScheduleDto } from './dto/create-regular-schedule.dto';
import { UpdateRegularScheduleDto } from './dto/update-regular-schedule.dto';
import { RegularScheduleResponseDto } from './dto/regular-schedule-response.dto';
import { CreateExceptionDto } from './dto/create-exception.dto';
import { UpdateExceptionDto } from './dto/update-exception.dto';
import { ExceptionResponseDto } from './dto/exception-response.dto';
import { TenantConfigResponseDto } from './dto/tenant-config-response.dto';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { isHttpUrl } from '../../common/utils/is-http-url.util';

// Offset de Argentina (UTC-03:00) expresado en minutos. Única fuente de verdad:
// sólo lo consume arDateTimeToUtc(). No se usa para formatear en TZ AR.
const AR_OFFSET_MIN = -180;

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

// Rango [open, close] en minutos absolutos. Bordes cerrados: si a.close === b.open
// se considera solape (contigüidad exacta rechazada).
type TimeInterval = { open: number; close: number };

// Turno crudo de una fecha (excepción abierta o regular), sin normalizar a la línea.
type EffectiveSlot = {
  openingTime: string;
  closingTime: string;
  maxOrderTime: string | null;
  sourceType: 'regular' | 'exception';
  sourceId: string;
};

@Injectable()
export class TenantsService {
  constructor(
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
    @InjectRepository(RegularSchedule)
    private readonly scheduleRepo: Repository<RegularSchedule>,
    @InjectRepository(AvailabilityException)
    private readonly exceptionRepo: Repository<AvailabilityException>,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  async update(
    tenantId: string,
    dto: UpdateTenantDto,
    files?: {
      logo?: Express.Multer.File[];
      banner?: Express.Multer.File[];
    },
  ): Promise<Tenant> {
    const tenant = await this.findOneOrFail(tenantId);
    if (dto.name !== undefined) tenant.name = dto.name;
    if (dto.primaryColor !== undefined) tenant.primaryColor = dto.primaryColor;
    if (dto.secondaryColor !== undefined)
      tenant.secondaryColor = dto.secondaryColor;
    if (dto.description !== undefined) tenant.description = dto.description;
    if (dto.whatsapp !== undefined) tenant.whatsapp = dto.whatsapp;
    if (dto.address !== undefined) tenant.address = dto.address;
    if (dto.cbu !== undefined) tenant.cbu = dto.cbu;
    if (dto.alias !== undefined) tenant.alias = dto.alias;
    if (dto.accountHolder !== undefined)
      tenant.accountHolder = dto.accountHolder;
    if (dto.bank !== undefined) tenant.bank = dto.bank;
    if (dto.isOpen !== undefined) tenant.isOpen = dto.isOpen;
    if (dto.deliveryCostEnabled !== undefined)
      tenant.deliveryCostEnabled = dto.deliveryCostEnabled;
    if (dto.deliveryCost !== undefined) tenant.deliveryCost = dto.deliveryCost;
    if (dto.minimumDeliveryTime !== undefined)
      tenant.minimumDeliveryTime = dto.minimumDeliveryTime;
    const folder = `pedilo/${tenant.slug}/branding/`;
    const logo = files?.logo?.[0];
    const banner = files?.banner?.[0];
    if (logo) {
      if (tenant.logo) {
        this.cloudinaryService.deleteImage(tenant.logo).catch(() => {});
      }
      tenant.logo = await this.cloudinaryService.uploadImage(
        logo.buffer,
        folder,
      );
    }
    if (banner) {
      if (tenant.banner) {
        this.cloudinaryService.deleteImage(tenant.banner).catch(() => {});
      }
      tenant.banner = await this.cloudinaryService.uploadImage(
        banner.buffer,
        folder,
      );
    }
    return this.tenantRepo.save(tenant);
  }

  async getConfig(tenantId: string): Promise<TenantConfigResponseDto> {
    const tenant = await this.findOneOrFail(tenantId);
    const regular = await this.scheduleRepo.find({
      where: { tenantId },
      order: { dayOfWeek: 'ASC' },
    });
    const exceptions = await this.exceptionRepo.find({
      where: { tenantId },
      order: { date: 'DESC' },
    });

    return {
      name: tenant.name,
      logo: isHttpUrl(tenant.logo) ? tenant.logo : null,
      banner: isHttpUrl(tenant.banner) ? tenant.banner : null,
      primaryColor: tenant.primaryColor,
      secondaryColor: tenant.secondaryColor,
      description: tenant.description,
      whatsapp: tenant.whatsapp,
      address: tenant.address,
      isOpen: tenant.isOpen,
      deliveryCostEnabled: tenant.deliveryCostEnabled,
      deliveryCost: tenant.deliveryCost ? Number(tenant.deliveryCost) : null,
      minimumDeliveryTime: tenant.minimumDeliveryTime,
      schedule: {
        regular: regular.map((r) => this.toScheduleResponse(r)),
        exceptions: exceptions.map((e) => this.toExceptionResponse(e)),
      },
    };
  }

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

  async removeBrandingImage(
    tenantId: string,
    field: 'logo' | 'banner',
  ): Promise<Tenant> {
    const tenant = await this.findOneOrFail(tenantId);
    if (field === 'logo' && tenant.logo) {
      await this.cloudinaryService.deleteImage(tenant.logo);
      tenant.logo = null;
    } else if (field === 'banner' && tenant.banner) {
      await this.cloudinaryService.deleteImage(tenant.banner);
      tenant.banner = null;
    }
    return this.tenantRepo.save(tenant);
  }

  // Turnos efectivos de ayer y de hoy sobre la línea de tiempo continua.
  // Cada día resuelve por separado (una excepción reemplaza sólo los regulares de
  // ESE día), y recién después se unen y ordenan por inicio.
  async resolveEffectiveShifts(
    tenantId: string,
    now: Date,
    minimumDeliveryTime: number,
  ): Promise<EffectiveShift[]> {
    const todayKey = this.getDateInAR(now);
    const yesterdayKey = this.shiftDateKey(todayKey, -1);

    const yesterdaySlots = await this.effectiveSlotsForDate(
      tenantId,
      yesterdayKey,
    );
    const todaySlots = await this.effectiveSlotsForDate(tenantId, todayKey);

    const shifts: EffectiveShift[] = [];

    // De ayer sólo interesan los turnos que cruzan medianoche: los demás ya
    // terminaron antes de hoy 00:00.
    for (const slot of yesterdaySlots) {
      const opening = this.parseHHmmToMinutes(slot.openingTime);
      const closing = this.parseHHmmToMinutes(slot.closingTime);
      if (closing >= opening) continue;
      const closingExtended = closing + 1440;
      shifts.push(
        this.buildEffectiveShift(
          'yesterday',
          yesterdayKey,
          slot,
          opening,
          closingExtended,
          this.computeMaxOrderMinutes(
            opening,
            closingExtended,
            minimumDeliveryTime,
            slot.maxOrderTime,
          ),
        ),
      );
    }

    for (const slot of todaySlots) {
      const opening = this.parseHHmmToMinutes(slot.openingTime);
      const closing = this.parseHHmmToMinutes(slot.closingTime);
      const closingExtended = closing < opening ? closing + 1440 : closing;
      shifts.push(
        this.buildEffectiveShift(
          'today',
          yesterdayKey,
          slot,
          opening,
          closingExtended,
          this.computeMaxOrderMinutes(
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
    const nowTimeline =
      1440 + this.parseHHmmToMinutes(this.formatHourMinuteInAR(now));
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
      maxOrderTime: this.formatMinutesAsHHmm(maxOrderExtended),
      closesNextDay: this.closesNextDayFor(slot.openingTime, slot.closingTime),
      startTimeline,
      closingTimeline,
      maxOrderTimeline,
      startDate: this.arDateTimeToUtc(anchorDateKey, startTimeline),
      closingDate: this.arDateTimeToUtc(anchorDateKey, closingTimeline),
      maxOrderDate: this.arDateTimeToUtc(anchorDateKey, maxOrderTimeline),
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
      this.jornadaBoundaryAfter(tenantId, this.shiftDateKey(dateKey, -1)),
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
    const calendarDate = this.getDateInAR(now);
    const todayWindow = await this.getJornadaWindowForDate(
      tenantId,
      calendarDate,
    );
    if (now < todayWindow.startDate) {
      return this.getJornadaWindowForDate(
        tenantId,
        this.shiftDateKey(calendarDate, -1),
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
    let boundary = this.arDateTimeToUtc(dateKey, 1440);
    for (const slot of slots) {
      const opening = this.parseHHmmToMinutes(slot.openingTime);
      const closing = this.parseHHmmToMinutes(slot.closingTime);
      if (closing >= opening) continue;
      const closingNextDay = this.arDateTimeToUtc(dateKey, 1440 + closing);
      if (closingNextDay > boundary) boundary = closingNextDay;
    }
    return boundary;
  }

  private async findOneOrFail(tenantId: string): Promise<Tenant> {
    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Tenant no encontrado');
    return tenant;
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
      closesNextDay: this.closesNextDayFor(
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
        this.closesNextDayFor(exception.openingTime, exception.closingTime),
      reason: exception.reason,
    };
  }

  private getDateInAR(date: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }

  private formatHourMinuteInAR(date: Date): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${hour}:${minute}`;
  }

  private parseHHmmToMinutes(time: string): number {
    const [h, m] = time.split(':');
    return parseInt(h, 10) * 60 + parseInt(m, 10);
  }

  private formatMinutesAsHHmm(totalMinutes: number): string {
    const normalized = ((totalMinutes % 1440) + 1440) % 1440;
    const h = Math.floor(normalized / 60);
    const m = normalized % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  private closesNextDayFor(openingTime: string, closingTime: string): boolean {
    return (
      this.parseHHmmToMinutes(closingTime) <
      this.parseHHmmToMinutes(openingTime)
    );
  }

  // Cierre extendido por encima de 1440 minutos, sin clamp. Si el maxOrderTime
  // configurado es anterior a la apertura, vive en la madrugada del día siguiente.
  private computeMaxOrderMinutes(
    openingMinutes: number,
    closingExtendedMinutes: number,
    minimumDeliveryTime: number,
    maxOrderTime?: string | null,
  ): number {
    if (maxOrderTime) {
      const parsed = this.parseHHmmToMinutes(maxOrderTime.slice(0, 5));
      return parsed < openingMinutes ? parsed + 1440 : parsed;
    }
    return closingExtendedMinutes - minimumDeliveryTime;
  }

  // Opera 100% en calendario UTC sobre y/m/d: no formatea en TZ AR.
  private shiftDateKey(dateKey: string, deltaDays: number): string {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + deltaDays))
      .toISOString()
      .slice(0, 10);
  }

  // Convierte un instante local de Argentina (fecha + minutos de medianoche) a UTC.
  // AR_OFFSET_MIN es la única constante de offset; no se usa para formatear.
  private arDateTimeToUtc(dateKey: string, minutesFromMidnight: number): Date {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(
      Date.UTC(y, m - 1, d) + (minutesFromMidnight - AR_OFFSET_MIN) * 60_000,
    );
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

  // Día ISO (1=Lunes..7=Domingo) de una fecha calendario YYYY-MM-DD. Opera en
  // calendario UTC puro: el día de la semana de una fecha no depende del TZ.
  private dayOfWeekFromDateKey(dateKey: string): number {
    const [y, m, d] = dateKey.split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return ((utcDay + 6) % 7) + 1;
  }

  private previousIsoDay(dayOfWeek: number): number {
    return dayOfWeek === 1 ? 7 : dayOfWeek - 1;
  }

  private nextIsoDay(dayOfWeek: number): number {
    return dayOfWeek === 7 ? 1 : dayOfWeek + 1;
  }

  // Intervalo [open, close] desplazado por baseOffset minutos. Si closing < opening,
  // el cierre cae al día siguiente.
  private intervalAt(
    baseOffset: number,
    openingTime: string,
    closingTime: string,
  ): TimeInterval {
    const opening = this.parseHHmmToMinutes(openingTime);
    const closing = this.parseHHmmToMinutes(closingTime);
    const close = closing < opening ? closing + 1440 : closing;
    return { open: baseOffset + opening, close: baseOffset + close };
  }

  // Intervalo en la semana circular ISO: lunes 00:00 = 0, offset (dayOfWeek-1)*1440.
  private circularInterval(
    dayOfWeek: number,
    openingTime: string,
    closingTime: string,
  ): TimeInterval {
    return this.intervalAt((dayOfWeek - 1) * 1440, openingTime, closingTime);
  }

  // Intervalos cerrados: el borde exacto (a.close === b.open) cuenta como solape.
  private intervalsOverlap(a: TimeInterval, b: TimeInterval): boolean {
    return a.open <= b.close && b.open <= a.close;
  }

  // Solape circular sobre la semana (10080 min): prueba natural, +7 y -7 días
  // para que domingo enlace con lunes.
  private intervalsOverlapCircular(a: TimeInterval, b: TimeInterval): boolean {
    const week = 10080;
    for (const shiftA of [0, week, -week]) {
      for (const shiftB of [0, week, -week]) {
        if (
          this.intervalsOverlap(
            { open: a.open + shiftA, close: a.close + shiftA },
            { open: b.open + shiftB, close: b.close + shiftB },
          )
        ) {
          return true;
        }
      }
    }
    return false;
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
    const candidateInterval = this.circularInterval(
      candidate.dayOfWeek,
      candidate.openingTime,
      candidate.closingTime,
    );

    const regulars = await this.scheduleRepo.find({ where: { tenantId } });
    for (const regular of regulars) {
      if (candidate.id && regular.id === candidate.id) continue;
      const interval = this.circularInterval(
        regular.dayOfWeek,
        regular.openingTime,
        regular.closingTime,
      );
      if (this.intervalsOverlapCircular(candidateInterval, interval)) {
        throw new BadRequestException(
          'El turno se solapa con otro horario existente del mismo día',
        );
      }
    }

    // El turno regular se repite semanalmente, así que convive con las
    // excepciones puntuales de los días vecinos (anterior y siguiente).
    const previousDay = this.previousIsoDay(candidate.dayOfWeek);
    const nextDay = this.nextIsoDay(candidate.dayOfWeek);
    const exceptions = await this.exceptionRepo.find({
      where: { tenantId, isOpen: true },
    });
    for (const exception of exceptions) {
      const exceptionDay = this.dayOfWeekFromDateKey(exception.date);
      if (exceptionDay !== previousDay && exceptionDay !== nextDay) continue;
      const interval = this.circularInterval(
        exceptionDay,
        exception.openingTime!,
        exception.closingTime!,
      );
      if (this.intervalsOverlapCircular(candidateInterval, interval)) {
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
    const previousDate = this.shiftDateKey(candidate.date, -1);
    const nextDate = this.shiftDateKey(candidate.date, 1);
    const candidateInterval = this.intervalAt(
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

      const interval = this.intervalAt(
        baseOffset,
        exception.openingTime!,
        exception.closingTime!,
      );
      if (this.intervalsOverlap(candidateInterval, interval)) {
        throw new BadRequestException(
          'La excepción se solapa con otra excepción existente',
        );
      }
    }

    // 2) Turno efectivo del día anterior que cruza hacia esta fecha.
    const previousSlots = await this.effectiveSlotsForDate(
      tenantId,
      previousDate,
    );
    for (const slot of previousSlots) {
      const interval = this.intervalAt(0, slot.openingTime, slot.closingTime);
      if (this.intervalsOverlap(candidateInterval, interval)) {
        throw new BadRequestException(
          'La excepción se solapa con el turno del día anterior que cruza medianoche',
        );
      }
    }

    // 3) Turno efectivo del día siguiente, sólo si esta excepción cruza medianoche.
    if (this.closesNextDayFor(candidate.openingTime, candidate.closingTime)) {
      const nextSlots = await this.effectiveSlotsForDate(tenantId, nextDate);
      for (const slot of nextSlots) {
        const interval = this.intervalAt(
          2880,
          slot.openingTime,
          slot.closingTime,
        );
        if (this.intervalsOverlap(candidateInterval, interval)) {
          throw new BadRequestException(
            'La excepción se solapa con el turno del día siguiente',
          );
        }
      }
    }
  }

  // Turnos efectivos de una fecha concreta: su excepción (si isOpen=true) o, si no
  // hay ninguna excepción para esa fecha, los regulares de ese día de la semana.
  private async effectiveSlotsForDate(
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

    const dayOfWeek = this.dayOfWeekFromDateKey(dateKey);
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
