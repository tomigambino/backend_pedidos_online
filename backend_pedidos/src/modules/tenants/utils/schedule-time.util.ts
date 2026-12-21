// Offset de Argentina (UTC-03:00) expresado en minutos. Única fuente de verdad:
// sólo lo consume arDateTimeToUtc(). No se usa para formatear en TZ AR.
const AR_OFFSET_MIN = -180;

// Rango [open, close] en minutos absolutos. Bordes cerrados: si a.close === b.open
// se considera solape (contigüidad exacta rechazada).
export type TimeInterval = { open: number; close: number };

export function getDateInAR(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function formatHourMinuteInAR(date: Date): string {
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

export function parseHHmmToMinutes(time: string): number {
  const [h, m] = time.split(':');
  return parseInt(h, 10) * 60 + parseInt(m, 10);
}

export function formatMinutesAsHHmm(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function closesNextDayFor(
  openingTime: string,
  closingTime: string,
): boolean {
  return parseHHmmToMinutes(closingTime) < parseHHmmToMinutes(openingTime);
}

// Hasta cuándo se puede pedir: la hora que cargó el local o, si no cargó ninguna,
// el cierre menos la demora. Cierre extendido por encima de 1440 minutos, sin clamp. Si el maxOrderTime
// configurado es anterior a la apertura, vive en la madrugada del día siguiente.
export function computeMaxOrderMinutes(
  openingMinutes: number,
  closingExtendedMinutes: number,
  delayMinutes: number,
  maxOrderTime?: string | null,
): number {
  if (maxOrderTime) {
    const parsed = parseHHmmToMinutes(maxOrderTime.slice(0, 5));
    return parsed < openingMinutes ? parsed + 1440 : parsed;
  }
  return closingExtendedMinutes - delayMinutes;
}

// Opera 100% en calendario UTC sobre y/m/d: no formatea en TZ AR.
export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

// Convierte un instante local de Argentina (fecha + minutos de medianoche) a UTC.
// AR_OFFSET_MIN es la única constante de offset; no se usa para formatear.
export function arDateTimeToUtc(
  dateKey: string,
  minutesFromMidnight: number,
): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(
    Date.UTC(y, m - 1, d) + (minutesFromMidnight - AR_OFFSET_MIN) * 60_000,
  );
}

// Día ISO (1=Lunes..7=Domingo) de una fecha calendario YYYY-MM-DD. Opera en
// calendario UTC puro: el día de la semana de una fecha no depende del TZ.
export function dayOfWeekFromDateKey(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return ((utcDay + 6) % 7) + 1;
}

export function previousIsoDay(dayOfWeek: number): number {
  return dayOfWeek === 1 ? 7 : dayOfWeek - 1;
}

export function nextIsoDay(dayOfWeek: number): number {
  return dayOfWeek === 7 ? 1 : dayOfWeek + 1;
}

// Intervalo [open, close] desplazado por baseOffset minutos. Si closing < opening,
// el cierre cae al día siguiente.
export function intervalAt(
  baseOffset: number,
  openingTime: string,
  closingTime: string,
): TimeInterval {
  const opening = parseHHmmToMinutes(openingTime);
  const closing = parseHHmmToMinutes(closingTime);
  const close = closing < opening ? closing + 1440 : closing;
  return { open: baseOffset + opening, close: baseOffset + close };
}

// Intervalo en la semana circular ISO: lunes 00:00 = 0, offset (dayOfWeek-1)*1440.
export function circularInterval(
  dayOfWeek: number,
  openingTime: string,
  closingTime: string,
): TimeInterval {
  return intervalAt((dayOfWeek - 1) * 1440, openingTime, closingTime);
}

// Intervalos cerrados: el borde exacto (a.close === b.open) cuenta como solape.
export function intervalsOverlap(a: TimeInterval, b: TimeInterval): boolean {
  return a.open <= b.close && b.open <= a.close;
}

// Solape circular sobre la semana (10080 min): prueba natural, +7 y -7 días
// para que domingo enlace con lunes.
export function intervalsOverlapCircular(
  a: TimeInterval,
  b: TimeInterval,
): boolean {
  const week = 10080;
  for (const shiftA of [0, week, -week]) {
    for (const shiftB of [0, week, -week]) {
      if (
        intervalsOverlap(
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
