# Plan de Acción — Soporte de horarios que cruzan medianoche (Propuesta A) + desiredDeliveryTime y stats por jornada

> **Estado:** aprobado (Rev. 3 + ajustes finales). Documento de trabajo para las iteraciones.
> **Origen:** `/documentation/horario.md` (Propuesta A), `AGENTS.md`, V3 § 6.2 y § 8, `diagrams.md`.

**Caso de uso de referencia:** CU-01 (Registrar pedido) + CU-04 (Configuración de horarios) + Estadísticas del día.
**Skills que se aplicarán:** `tenant-isolation` (todo repositorio filtra por `tenantId`), `order-state-machine` (intacto), `snapshot-order-items` (intacto).
**Secciones de documentación consultadas:** V3 § 6.2 *Manejo de Horarios*, V3 § 8 *Modelo de Datos*, `/documentation/diagrams.md`, `/documentation/horario.md` (Propuesta A).

## Recomendación de orden

Arrancar por la **Iteración 1** (base aritmética y campo derivado `closesNextDay` en respuestas de horarios regulares) y avanzar secuencialmente `1 → 2 → 3 → 4 → 5 → 6a → 6b → 6c`. El frontend se aborda luego en su propio repositorio.

**Límite duro:** máximo 2 archivos por iteración (regla de `AGENTS.md`).

---

## Reglas de negocio aplicadas

1. **Modelo:** sin cambios de tablas ni columna `closes_next_day`. Si `closing_time < opening_time`, el cierre es al día siguiente. `opening == closing` se rechaza en el DTO (y en `PATCH` parcial, en el service). El campo `closesNextDay` se devuelve como derivado en el DTO de respuesta, sin persistirlo.
2. **Turno efectivo:** cada turno pertenece al día en que empieza. Para cada día, una excepción reemplaza a los horarios regulares de ese día. Las excepciones admiten cruce de medianoche igual que los regulares. Una excepción de cerrado solo afecta a los turnos que empiezan ese día, no corta el turno que arrastra el día anterior.
3. **Resolución del desired:** tomar "ahora" en TZ AR. Armar la lista de turnos efectivos de ayer y de hoy, ordenada por inicio. El turno objetivo es el primero cuyo `maxOrderTime` todavía no pasó (si estoy dentro de un turno, ese; si estoy entre turnos, el que viene). El desired debe estar dentro de ese turno y ser `>= ahora + minimumDeliveryTime`. Solo se puede pedir para el turno objetivo, no para el siguiente aunque exista. Si no hay turno objetivo, rechazar. El desired puede caer en fecha calendario distinta a la de "ahora" siempre que caiga dentro del turno objetivo (ej. viernes 22:00 → sábado 01:00 con turno 20–02).
4. **maxOrderTime:** cierre extendido (minutos, puede pasar de 1440) menos `minimumDeliveryTime`. `subtractMinutesFromTime` se reescribe con aritmética numérica, sin clamp a `00:00`. Cierre inclusivo (`<=`).
5. **Solapamientos:** rechazar al crear/editar. Se validan en minutos absolutos sobre la semana circular (domingo enlaza con lunes) usando los rangos extendidos, para que viernes 20:00–02:00 y sábado 00:00–03:00 se detecten como solapados. Aplica también a excepciones de una misma fecha.
6. **Estadísticas por jornada (día operativo completo):** la jornada de la fecha D es la ventana `[inicio(D), fin(D))` donde:
   - `inicio(D)` = cierre del turno efectivo de D-1 que cruza medianoche (si existe), si no `00:00 AR` de D.
   - `fin(D)` = cierre del último turno efectivo de D si cruza medianoche (si existe), si no `00:00 AR` de D+1.
   - "Ahora" y `createdAt` se asignan a la jornada cuya ventana los contiene. Fallback sin turnos: día calendario en TZ AR.
   - `ordersToday`, `revenueToday` y `pendingOrders` acumulan toda la ventana. Fin exclusivo (`createdAt < fin`), nunca `maxOrderDate`.
7. **Zona horaria:** todo con `Intl.DateTimeFormat` y `timeZone: 'America/Argentina/Buenos_Aires'`. Prohibido `getHours()`, `getDay()` y restar `86_400_000` ms. El VPS corre en UTC: agregar un test que se ejecute con `TZ=UTC`.
8. **Tests mínimos:** cierre exacto y +1 minuto, turno 04:00–12:00 con pedido de madrugada, turno 20–02 pedido a las 01:00 del día siguiente, excepción que cruza medianoche, excepción de cerrado sobre un día que arrastra turno, dos turnos contiguos, desired en el 2° turno estando dentro del 1° (rechazado), desired en otra fecha (rechazado), solapamiento viernes/sábado. Los tests existentes de dos turnos el mismo día deben seguir pasando.

---

## Tipos comunes (en `backend_pedidos/src/modules/tenants/tenants.service.ts`)

Línea de tiempo continua anclada en `now` (TZ `America/Argentina/Buenos_Aires`):
- `ayer 00:00 AR = 0`
- `hoy 00:00 AR = 1440`
- `mañana 00:00 AR = 2880`

```ts
// Minutos dentro de un día (0..1439)
type HhMmMinutes = number;
// Minutos sobre la línea continua donde ayer 00:00 = 0 y hoy 00:00 = 1440.
// Ejemplos: 20:00 de ayer = 1200; 02:00 de hoy = 1560; 20:00 de hoy = 2640; 02:00 de mañana = 3000
type TimelineMinutes = number;

export interface EffectiveShift {
  sourceType: 'regular' | 'exception';
  sourceDay: 'yesterday' | 'today';
  sourceId: string;
  openingTime: string;                   // HH:mm
  closingTime: string;                   // HH:mm
  maxOrderTime: string;                  // HH:mm efectivo
  closesNextDay: boolean;                // closing < opening (derivado, no persistido)
  startTimeline: TimelineMinutes;        // ej.: 20:00 de ayer = 1200; 20:00 de hoy = 2640
  closingTimeline: TimelineMinutes;      // ej.: 02:00 de hoy = 1560; 02:00 de mañana = 3000
  maxOrderTimeline: TimelineMinutes;     // ej.: con minDelivery=30 → 1530 (ayer) o 2970 (hoy)
  startDate: Date;                       // instante UTC de apertura
  closingDate: Date;                     // instante UTC de cierre real
  maxOrderDate: Date;                    // instante UTC tope para pedir (<= inclusivo)
}

export interface JornadaWindow {
  operationalDate: string;               // YYYY-MM-DD en TZ AR de la jornada D
  startDate: Date;                       // instante UTC de inicio (inclusivo: createdAt >= startDate)
  endDate: Date;                         // instante UTC de fin (exclusivo: createdAt < endDate)
}
```

---

## Iteración 1 — Base aritmética de horarios y `closesNextDay` en horario regular

**Agente activo:** Dominio
**Caso de uso de referencia:** CU-04 / Infraestructura de horarios
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** V3 § 6.2, `horario.md` § 3–4

### Archivos a crear:
- *(ninguno)*

### Archivos a modificar:
- `backend_pedidos/src/modules/tenants/dto/regular-schedule-response.dto.ts` — agregar `closesNextDay: boolean` derivado.
- `backend_pedidos/src/modules/tenants/tenants.service.ts` — agregar helpers numéricos en minutos y en TZ AR, reescribir `subtractMinutesFromTime` sin clamp a `00:00:00` y exponer `closesNextDay` en `toScheduleResponse()`.

### Boceto de métodos / estructura:
```ts
// Constante única de offset AR (UTC-03:00)
const AR_OFFSET_MIN = -180;

// regular-schedule-response.dto.ts
export class RegularScheduleResponseDto {
  id: string;
  dayOfWeek: number;
  openingTime: string;
  closingTime: string;
  maxOrderTime: string | null;
  closesNextDay: boolean;
}

// tenants.service.ts
private parseHHmmToMinutes(time: string): HhMmMinutes            // "20:30" -> 1230
private formatMinutesAsHHmm(totalMinutes: number): string       // ((m % 1440) + 1440) % 1440 -> "HH:mm"
private closesNextDayFor(openingTime: string, closingTime: string): boolean // closing < opening
private computeMaxOrderMinutes(opening: number, closingExtended: number, minimumDeliveryTime: number, maxOrderTime?: string | null): number

// Corrección Rev. 3: shiftDateKey y arDateTimeToUtc NO formatean Date.UTC en AR.
// Operan 100% en calendario UTC sobre y/m/d:
private shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

private arDateTimeToUtc(dateKey: string, minutesFromMidnight: number): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + (minutesFromMidnight - AR_OFFSET_MIN) * 60_000);
}
```

### Restricciones aplicadas:
- Sin cambios de tablas ni columna `closes_next_day` en BD (Regla 1).
- Prohibido `getHours()`, `getDay()` y restar `86_400_000` ms (Regla 7).
- `subtractMinutesFromTime` sin clamp a `00:00:00` (Regla 4).
- `AR_OFFSET_MIN = -180` definido en un único lugar y usado sólo por `arDateTimeToUtc`; `shiftDateKey` no toca TZ.

---

## Iteración 2 — `closesNextDay` en excepciones y validación `opening != closing` en DTO de horarios

**Agente activo:** Dominio
**Caso de uso de referencia:** CU-04
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** V3 § 6.2, `horario.md` § 3.1

### Archivos a crear:
- *(ninguno)*

### Archivos a modificar:
- `backend_pedidos/src/modules/tenants/dto/exception-response.dto.ts` — agregar `closesNextDay: boolean`.
- `backend_pedidos/src/modules/tenants/dto/create-regular-schedule.dto.ts` — agregar `@ValidatorConstraint` (`OpeningNotEqualClosingConstraint`) que rechaza `openingTime === closingTime` cuando ambos están presentes; permite `closingTime < openingTime`.

### Boceto de métodos / estructura:
```ts
// exception-response.dto.ts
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

// create-regular-schedule.dto.ts
@ValidatorConstraint({ name: 'openingNotEqualClosing', async: false })
export class OpeningNotEqualClosingConstraint implements ValidatorConstraintInterface {
  validate(_: unknown, args: ValidationArguments): boolean {
    const o = args.object as { openingTime?: string; closingTime?: string };
    if (!o.openingTime || !o.closingTime) return true; // PATCH parcial se completa en service
    return o.openingTime.slice(0, 5) !== o.closingTime.slice(0, 5);
  }
}
```

### Restricciones aplicadas:
- `opening == closing` se rechaza en el DTO; `closing < opening` es válido y significa día siguiente (Regla 1).

---

## Iteración 3 — Validación en DTO de excepción, PATCH parcial y solapamientos en semana circular

**Agente activo:** Dominio
**Caso de uso de referencia:** CU-04
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** V3 § 6.2, `horario.md` § 5.2

### Archivos a crear:
- *(ninguno)*

### Archivos a modificar:
- `backend_pedidos/src/modules/tenants/dto/create-exception.dto.ts` — aplicar `OpeningNotEqualClosingConstraint` cuando `isOpen === true`.
- `backend_pedidos/src/modules/tenants/tenants.service.ts` — completar `closesNextDay` en `toExceptionResponse()`; validar `opening !== closing` con los valores fusionados en `updateSchedule()` y `updateException()` (para cubrir `PATCH` parcial); agregar `assertNoScheduleOverlap()` y `assertNoExceptionOverlap()`.

### Boceto de métodos / estructura:
```ts
// tenants.service.ts

// 1) Semana circular para regular_schedules (0..10079, Lunes 00:00 = 0):
//    offsetBase = (dayOfWeek - 1) * 1440
//    openAbs   = offsetBase + openingMin
//    closeAbs  = offsetBase + (closingMin < openingMin ? closingMin + 1440 : closingMin)
//
//    Ejemplo numérico Viernes (dayOfWeek=5) 20:00-02:00 vs Sábado (dayOfWeek=6) 00:00-03:00:
//    - Viernes: offset = (5-1)*1440 = 5760 → openAbs = 5760 + 1200 = 6960; closeAbs = 5760 + 1440 + 120 = 7320
//    - Sábado:  offset = (6-1)*1440 = 7200 → openAbs = 7200 + 0    = 7200; closeAbs = 7200 + 180 = 7380
//    - Solape (borde inclusivo rechazado): 6960 <= 7380 && 7200 <= 7320 → true (solapan en [7200, 7320]).
//    - Domingo (dayOfWeek=7, offset=8640) 22:00-02:00 → [9960, 10200]; desplazado -10080 es [-120, 120],
//      que solapa con Lunes (dayOfWeek=1, offset=0) 00:30-03:00 [30, 180].
private async assertNoScheduleOverlap(
  tenantId: string,
  candidate: { id?: string; dayOfWeek: number; openingTime: string; closingTime: string },
): Promise<void>

// 2) Excepciones: se comparan contra otras availability_exceptions abiertas (isOpen=true)
//    del mismo tenant con date IN (date - 1 día, date, date + 1 día).
//    Escala local: (date - 1) -> offset 0; date -> offset 1440; (date + 1) -> offset 2880.
private async assertNoExceptionOverlap(
  tenantId: string,
  candidate: { id?: string; date: string; openingTime: string; closingTime: string },
): Promise<void>
```

### Solapamientos cruzados entre regulares y excepciones (ajuste Rev. 3)

- Al crear/editar una **excepción** en fecha `D` (`isOpen = true`):
  - comparar contra los **turnos efectivos de `D-1`** (su excepción si existe, o sus `regular_schedules` de `dayOfWeek(D-1)`);
  - comparar contra otras **excepciones de `D`**;
  - si la excepción cruza medianoche, comparar contra los **turnos efectivos de `D+1`** (su excepción si existe, o sus `regular_schedules` de `dayOfWeek(D+1)`).
- Al crear/editar un **horario regular** en `dayOfWeek`:
  - además de la semana circular contra regulares, validar contra las `availability_exceptions` **abiertas** cuyas fechas caigan en `dayOfWeek`;
  - validar contra la excepción de `D-1` **si esa excepción cruza medianoche hacia `dayOfWeek`**;
  - validar contra la excepción de `D+1` **si el horario regular cruza medianoche hacia `D+1`**.
- Test obligatorio en Iter 6b: viernes regular `20:00–02:00` + excepción sábado `00:30–04:00` → `400` (y el inverso: crear primero la excepción y luego el regular).

### Restricciones aplicadas:
- Solapamientos validados en minutos absolutos sobre la semana circular (domingo enlaza con lunes) y para excepciones contra `fecha-1`, `fecha` y `fecha+1` (Regla 5 + ajuste Rev. 3).
- Borde exacto (`closing` del 1ro == `opening` del 2do) se rechaza como solapado (`aStart <= bEnd && bStart <= aEnd`).
- En `PATCH` parcial (`updateSchedule` / `updateException`), `opening !== closing` se valida sobre la entidad resultante después de aplicar los campos del DTO.

---

## Iteración 4 — Turnos efectivos de ayer/hoy y validación del turno objetivo en `create()`

**Agente activo:** Dominio
**Caso de uso de referencia:** CU-01 (Registrar pedido)
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** V3 § 6.2, `horario.md` § 3–5

### Archivos a crear:
- *(ninguno)*

### Archivos a modificar:
- `backend_pedidos/src/modules/tenants/tenants.service.ts` — reemplazar `resolveScheduleForDate()` por `resolveEffectiveShifts(tenantId, now, minimumDeliveryTime)` y `resolveTargetShift(tenantId, now, minimumDeliveryTime)`.
- `backend_pedidos/src/modules/orders/orders.service.ts` — reescribir la validación de `desiredDeliveryTime` en `create()` usando `resolveTargetShift`, eliminando `formatHourMinuteInAR` y la comparación de strings.

### Boceto de métodos / estructura:
```ts
// tenants.service.ts
async resolveEffectiveShifts(
  tenantId: string,
  now: Date,
  minimumDeliveryTime: number,
): Promise<EffectiveShift[]> {
  // 1. todayKey = getDateInAR(now); yesterdayKey = shiftDateKey(todayKey, -1)
  // 2. Resolver slots de yesterdayKey por separado:
  //    - Si hay excepciones para yesterdayKey: si isOpen=false -> []; si isOpen=true -> esas excepciones.
  //    - Si no hay excepciones para yesterdayKey: regular_schedules de dayOfWeek(yesterdayKey).
  //    - Filtrar de ayer SOLO los que cruzan medianoche (closing < opening), mapeados a:
  //      startTimeline    = opening
  //      closingTimeline  = 1440 + closing
  //      maxOrderTimeline = override
  //                          ? (rawMax < opening ? 1440 + rawMax : rawMax)
  //                          : (1440 + closing - minimumDeliveryTime)
  // 3. Resolver slots de todayKey por separado:
  //    - Si hay excepciones para todayKey: si isOpen=false -> []; si isOpen=true -> esas excepciones.
  //      (Una excepción cerrada de hoy NO descarta los turnos que arrastra ayer).
  //    - Si no hay excepciones para todayKey: regular_schedules de dayOfWeek(todayKey).
  //    - Mapear cada turno de hoy a:
  //      startTimeline    = 1440 + opening
  //      si NO cruza:
  //        closingTimeline  = 1440 + closing
  //        maxOrderTimeline = 1440 + (override ?? closing - minimumDeliveryTime)
  //      si cruza:
  //        closingTimeline  = 1440 + closing + 1440
  //        maxOrderTimeline = override
  //                             ? (rawMax < opening ? 1440 + rawMax + 1440 : 1440 + rawMax)
  //                             : (1440 + closing + 1440 - minimumDeliveryTime)
  // 4. Unir turnos de ayer (que cruzan) + turnos de hoy, calcular startDate/closingDate/maxOrderDate UTC
  //    con arDateTimeToUtc(anchorDateKey, timeline) y ordenar por startTimeline ASC.
}

async resolveTargetShift(
  tenantId: string,
  now: Date,
  minimumDeliveryTime: number,
): Promise<EffectiveShift | null> {
  const shifts = await this.resolveEffectiveShifts(tenantId, now, minimumDeliveryTime);
  const nowTimeline = 1440 + this.parseHHmmToMinutes(this.formatHourMinuteInAR(now));
  // El turno objetivo se determina con "ahora": el primero por inicio cuyo maxOrderTime no pasó
  return shifts.find((s) => s.maxOrderTimeline >= nowTimeline) ?? null;
}

// orders.service.ts -> create()
if (dto.desiredDeliveryTime) {
  const now = new Date();
  const desired = new Date(dto.desiredDeliveryTime);
  if (Number.isNaN(desired.getTime())) {
    throw new BadRequestException('desiredDeliveryTime inválido');
  }
  const minThreshold = new Date(now.getTime() + tenant.minimumDeliveryTime * 60_000);
  if (desired < minThreshold) {
    throw new BadRequestException(
      `El horario deseado debe ser al menos ${tenant.minimumDeliveryTime} minutos después de ahora`,
    );
  }
  const target = await this.tenantsService.resolveTargetShift(
    tenantId,
    now,
    tenant.minimumDeliveryTime,
  );
  if (!target) {
    throw new BadRequestException('El local está cerrado ese día');
  }
  if (desired < target.startDate || desired > target.maxOrderDate) {
    throw new BadRequestException(
      `El horario deseado debe estar entre ${target.openingTime} y ${target.maxOrderTime}`,
    );
  }
}
```

### Restricciones aplicadas:
- Sin chequeo `desiredKey !== todayKey`: el desired es válido si cae en `[target.startDate, target.maxOrderDate]`, aunque sea de fecha calendario siguiente (ej. viernes 22:00 → sábado 01:00 con turno 20–02).
- Cota inferior `desired >= target.startDate` y superior inclusiva `desired <= target.maxOrderDate` (Reglas 3 y 4).
- Un `desired` en otra fecha fuera del turno objetivo, o en el 2° turno estando dentro del 1°, queda rechazado por `desired > target.maxOrderDate` (Regla 3).

---

## Iteración 5 — Estadísticas por jornada (día operativo completo)

**Agente activo:** Dominio
**Caso de uso de referencia:** Consultar estadísticas básicas (`GET /:tenant/orders/admin/stats`)
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** `diagrams.md` (Owner → Configuración → Estadísticas), `horario.md` § 4.3

### Archivos a crear:
- *(ninguno)*

### Archivos a modificar:
- `backend_pedidos/src/modules/tenants/tenants.service.ts` — agregar `getJornadaWindowForDate(tenantId, dateKey)` y `getCurrentJornadaWindow(tenantId, now)`.
- `backend_pedidos/src/modules/orders/orders.service.ts` — reescribir `getStats(tenantId)` para consultar sobre `[window.startDate, window.endDate)` con fin exclusivo (`createdAt < endDate`).

### Boceto de métodos / estructura:
```ts
// tenants.service.ts
// Para una fecha calendario D (YYYY-MM-DD en TZ AR), la ventana de la jornada D es [inicio(D), fin(D)):
// - inicio(D): cierre del último turno efectivo de D-1 que cruza medianoche (si existe, en 00:00 AR de D + closingMin),
//              o 00:00 AR de D si D-1 no arrastra turno.
// - fin(D):    cierre del último turno efectivo de D si cruza medianoche (en 00:00 AR de D+1 + closingMin),
//              o 00:00 AR de D+1 si ningún turno de D cruza medianoche.
// (Nota: fin(D) usa closingTime, NO maxOrderTime. Además fin(D-1) === inicio(D): no hay huecos ni solapes.)
async getCurrentJornadaWindow(tenantId: string, now: Date = new Date()): Promise<JornadaWindow> {
  const calDate = this.getDateInAR(now);
  const todayWindow = await this.getJornadaWindowForDate(tenantId, calDate);
  // Si "ahora" es anterior a inicio(calDate) (ej. sábado 01:00 antes del cierre 02:00 del viernes),
  // la jornada activa es la de ayer (calDate - 1):
  if (now < todayWindow.startDate) {
    const yesterdayDate = this.shiftDateKey(calDate, -1);
    return this.getJornadaWindowForDate(tenantId, yesterdayDate);
  }
  return todayWindow;
}

// orders.service.ts -> getStats(tenantId)
async getStats(tenantId: string): Promise<StatsResponseDto> {
  const { startDate, endDate } = await this.tenantsService.getCurrentJornadaWindow(tenantId);
  const rangeFilter = And(MoreThanOrEqual(startDate), LessThan(endDate));
  const [ordersToday, pendingOrders, jornadaOrders] = await Promise.all([
    this.orderRepo.count({ where: { tenantId, createdAt: rangeFilter } }),
    this.orderRepo.count({ where: { tenantId, status: OrderStatus.PENDIENTE, createdAt: rangeFilter } }),
    this.orderRepo.find({
      where: { tenantId, createdAt: rangeFilter, status: Not(OrderStatus.CANCELADO) },
    }),
  ]);
  const revenueToday = jornadaOrders.reduce((sum, o) => sum + Number(o.total), 0);
  return { ordersToday, revenueToday, pendingOrders };
}
```

### Restricciones aplicadas:
- Día operativo completo: acumula todos los turnos del día operativo (mediodía + noche + pedidos manuales intermedios) y cierra en el `closingTime` del último turno si cruza medianoche, o `00:00 AR` de `D+1` si no (Regla 6).
- Fin exclusivo (`createdAt < endDate`) usando el cierre del turno, nunca `maxOrderDate`.

---

## Iteración 6a — Configuración de tests con `TZ=UTC` y helpers de reloj en `e2e-app.ts`

**Agente activo:** QA
**Caso de uso de referencia:** Infraestructura de testing e2e
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** `horario.md` § 5.5

### Archivos a crear:
- *(ninguno)*

### Archivos a modificar:
- `backend_pedidos/package.json` — configurar el script `test:e2e` para que Jest corra con `TZ=UTC`.
- `backend_pedidos/test/e2e-app.ts` — agregar helpers `freezeTime(date)` / `restoreTime()` con `jest.useFakeTimers({ doNotFake: [...] })` y `seedOrderAt()` para insertar pedidos con `created_at` controlado.

### Boceto de métodos / estructura:
```ts
// package.json (script)
// "test:e2e": "cross-env TZ=UTC jest --config ./test/jest-e2e.json --runInBand",
// (si cross-env no está en devDependencies, agregarlo; verificarlo antes de usarlo)

// e2e-app.ts
export function freezeTime(date: Date | string): void {
  jest.useFakeTimers({
    now: typeof date === 'string' ? new Date(date) : date,
    doNotFake: [
      'nextTick',
      'setImmediate',
      'setInterval',
      'setTimeout',
      'clearInterval',
      'clearTimeout',
      'clearImmediate',
    ],
  });
}

export function restoreTime(): void {
  jest.useRealTimers();
}

export async function seedOrderAt(
  app: INestApplication,
  tenantId: string,
  createdAt: Date | string,
  options?: { total?: number; status?: string; customerName?: string },
): Promise<string>
```

### Restricciones aplicadas:
- Correr Jest con `TZ=UTC` desde el script y congelar el reloj con fake timers en lugar de mutar `process.env.TZ` dentro de los tests (Regla 7).

---

## Iteración 6b — Suite nueva `schedule-midnight.e2e-spec.ts`

**Agente activo:** QA
**Caso de uso de referencia:** CU-01 / CU-04 / Estadísticas por jornada
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** `horario.md` § 3–5, § 9

### Archivos a crear:
- `backend_pedidos/test/schedule-midnight.e2e-spec.ts` — suite e2e dedicada a cruce de medianoche, turno objetivo, solapamientos circulares, excepciones, `TZ=UTC` y estadísticas por jornada.

### Archivos a modificar:
- *(ninguno)*

### Casos cubiertos en `schedule-midnight.e2e-spec.ts`:
0. **Helpers de calendario (tests unitarios, sin DB, idénticos con `TZ=UTC` y `TZ=America/Argentina/Buenos_Aires`):**
   - `shiftDateKey('2026-03-01', -1) === '2026-02-28'`
   - `shiftDateKey('2028-03-01', -1) === '2028-02-29'` (año bisiesto)
   - `shiftDateKey('2026-12-31', +1) === '2027-01-01'`
   - `arDateTimeToUtc('2026-10-16', 1560).toISOString() === '2026-10-17T05:00:00.000Z'` (02:00 AR del día siguiente)
1. **Verificación de entorno UTC:** `expect(new Date().getTimezoneOffset()).toBe(0)` (corre con `TZ=UTC`).
2. **DTO `opening == closing` rechazado:** en `POST /admin/schedule`, `POST /admin/exceptions` y en `PATCH` parcial (`updateSchedule` / `updateException`).
3. **Campo derivado `closesNextDay`:** `true` cuando `closing < opening` (`20:00–02:00`), `false` cuando `closing > opening` (`09:00–22:00`).
4. **Cierre exacto (`<=`) y `+1` minuto:**
   - Turno viernes `20:00–02:00` con `minimumDeliveryTime = 0` (o `maxOrderTime = '02:00'`): `now` = viernes `22:00`, `desired` = sábado `02:00` exacto → `201`; `desired` = sábado `02:01` → `400`.
   - Con `minimumDeliveryTime = 30` (default `maxOrderTime = 01:30`): `desired` = sábado `01:30` → `201`; `desired` = sábado `01:31` → `400`.
5. **Viernes 22:00 → `desired` sábado 01:00 (cruce de fecha calendario dentro del mismo turno):**
   - `now` = viernes `22:00 AR`, turno viernes `20:00–02:00`, `desired` = sábado `01:00 AR` → `201` (verificado en Iter 4 con repos mockeados, TZ=UTC).
6. **Turno `20:00–02:00` pedido a la `01:00` del día siguiente:**
   - `now` = sábado `01:00 AR` (04:00 UTC), turno viernes `20:00–02:00`, `desired` = sábado `01:30 AR` → `201`.
7. **Turno `04:00–12:00` con pedido de madrugada:**
   - `now` = martes `04:15 AR`, turno martes `04:00–12:00`, `desired` = martes `05:00 AR` → `201`.
8. **Excepción que cruza medianoche:**
   - Excepción abierta `2026-12-24` de `20:00` a `02:00` (`maxOrderTime: '01:30'`):
     - Con `now = 2026-12-24T22:00:00-03:00` y `desired = 2026-12-25T01:00:00-03:00` → `201`.
     - Con `now = 2026-12-25T00:30:00-03:00` y `desired = 2026-12-25T01:15:00-03:00` → `201` (la excepción de ayer cubre la madrugada de hoy).
9. **Excepción de cerrado sobre un día que arrastra turno:**
   - Turno regular viernes `20:00–02:00` y excepción de cerrado en sábado (`isOpen = false`). Con `now` = sábado `00:30 AR` y `desired` = sábado `01:00 AR` → `201` (la excepción cerrada del sábado no corta el turno iniciado el viernes; caso verificado en Iter 4 con repos mockeados, TZ=UTC). Pasadas las `02:00` del sábado, `now` = sábado `10:00 AR` → `400`.
10. **Dos turnos contiguos y solapamientos (semana circular y excepciones):**
    - Mismo día `12:00–15:00` y `16:00–18:00` → `201` (no contiguos, sin solape).
    - Mismo día `12:00–15:00` y `15:00–18:00` → `400` (borde exacto rechazado).
    - Viernes `20:00–02:00` y sábado `00:00–03:00` → `400`.
    - Domingo `22:00–02:00` y lunes `01:00–04:00` → `400`.
    - Domingo `22:00–02:00` y lunes `02:00–04:00` → `400` (borde exacto `02:00`).
    - Excepción en `fecha` `20:00–02:00` y excepción en `fecha+1` `01:00–04:00` → `400`.
    - **Viernes regular `20:00–02:00` + excepción sábado `00:30–04:00` → `400`** (y el inverso: crear primero la excepción y luego el regular → `400`).
    - Excepción sábado `12:00–15:00` con regular viernes `20:00–02:00` → `201` (no solapan).
11. **`desired` en el 2° turno estando dentro del 1° (rechazado):**
    - Lunes con turnos `12:00–15:00` y `20:00–23:30`. Con `now` = lunes `13:00 AR`, `desired` = lunes `21:00 AR` → `400` (turno objetivo = `12:00–15:00`; caso verificado en Iter 4 con repos mockeados, TZ=UTC).
12. **`desired` en otra fecha fuera del turno objetivo (rechazado):**
    - Con `now` = lunes `13:00 AR`, turno lunes `12:00–15:00`, `desired` = martes `13:00 AR` → `400` (fuera de `[target.startDate, target.maxOrderDate]`, sin chequeo de fecha calendario; caso verificado en Iter 4 con repos mockeados, TZ=UTC).
13. **Estadísticas por jornada (`GET /:tenant/orders/admin/stats`):** todos los pedidos se insertan con `seedOrderAt` (created_at controlado). Ventana `[inicio(D), fin(D))` calculada con el cierre real (`closingDate`, no `maxOrderDate`), independiente de `minimumDeliveryTime`; `fin(D-1) === inicio(D)`.
    - Sábado `01:45 AR` con turno viernes `20:00–02:00` → jornada del viernes (`operationalDate = viernes`), ventana `[viernes 00:00, sábado 02:00)`.
    - Sábado `02:30 AR` → jornada del sábado, ventana `[sábado 02:00, domingo 00:00)`; un pedido de las `01:30 AR` **NO** cuenta.
    - Local con dos turnos el viernes (`12:00–15:00` y `20:00–02:00`): a las `20:30 AR` del viernes la ventana es `[viernes 00:00, sábado 02:00)` e incluye los pedidos del turno del mediodía.
    - Día sin turnos configurados: ventana = día calendario `[00:00 AR, 00:00 AR del día siguiente)`.
    - Sábado con excepción cerrada y arrastre del viernes: `inicio(sábado) = sábado 02:00` y `fin(sábado) = domingo 00:00`; `fin(viernes) === inicio(sábado)`.
    - Casos verificados en Iter 5 con repos mockeados, TZ=UTC (16 asserts ALL PASS).

---

## Iteración 6c — Adaptación de `order-scheduled-delivery.e2e-spec.ts`

**Agente activo:** QA
**Caso de uso de referencia:** CU-01
**Skills que se aplicarán:** `tenant-isolation`
**Secciones de documentación consultadas:** `horario.md` § 2.5, § 9

### Archivos a crear:
- *(ninguno)*

### Archivos a modificar:
- `backend_pedidos/test/order-scheduled-delivery.e2e-spec.ts` — reemplazar el helper `nextDateWithDayOfWeek` (que generaba fechas de días futuros) por reloj congelado (`freezeTime` / `restoreTime`) en el día correspondiente, manteniendo todos los escenarios existentes (incluidos los dos turnos del mismo día).

### Detalle de adaptaciones:
- L176–232 (`con regular_schedules`): congelar `now` en lunes `10:00 AR` (y domingo `10:00 AR` para el test de domingo cerrado).
- L234–262 (`default maxOrderTime`): congelar `now` en lunes `10:00 AR`.
- L264–301 (`dos schedules por día`): mantener los 3 tests adaptando `now`:
  1. `now` = lunes `12:15 AR` → acepta `13:00 AR` en 1er turno.
  2. `now` = lunes `16:00 AR` (entre turnos, turno objetivo = 2do turno `20:00–23:30`) → acepta `21:00 AR` en 2do turno.
  3. `now` = lunes `15:15 AR` → rechaza `16:00 AR` en el gap (`< target.startDate`).
  (El rechazo de pedir para las `21:00` estando a las `13:00` va en `schedule-midnight.e2e-spec.ts`.)
- L303–378 (`availability_exceptions`) y L380–472 (`delivery types y tracking`): congelar `now` a las `10:00 AR` de la fecha probada.

---

## 9. Código a eliminar o reemplazar (Limpieza)

| Archivo | Qué se elimina o reemplaza | Iteración |
|---|---|---|
| `backend_pedidos/src/modules/tenants/tenants.service.ts` (L367–374) | Eliminar `subtractMinutesFromTime()` con clamp `if (totalMinutes <= 0) return '00:00:00'`. Reemplazar por aritmética numérica (`parseHHmmToMinutes`, `computeMaxOrderMinutes`, `formatMinutesAsHHmm`). | Iter 1 |
| `backend_pedidos/src/modules/tenants/dto/create-regular-schedule.dto.ts` y `create-exception.dto.ts` | No tenían validación entre apertura y cierre; se agrega `OpeningNotEqualClosingConstraint` (`opening != closing`) y en `tenants.service.ts` validación en `PATCH` parcial + `assertNoScheduleOverlap` / `assertNoExceptionOverlap`. | Iter 2 y 3 |
| `backend_pedidos/src/modules/tenants/tenants.service.ts` (L18–22, L224–273) | Eliminar `ResolvedSchedule` y `resolveScheduleForDate(tenantId, desired)` (que buscaba por `dayOfWeek` del `desired`, comparaba strings `desiredHM >= openingTime && desiredHM <= maxOrderTime` y hacía fallback a `schedules[0]`). Reemplazar por `resolveEffectiveShifts()` y `resolveTargetShift()` basados en `now`. | Iter 4 |
| `backend_pedidos/src/modules/orders/orders.service.ts` (L96–113, L479–489) | Eliminar la llamada a `resolveScheduleForDate(tenantId, desired)`, la comparación lexicográfica `desiredHM < resolved.openingTime \|\| desiredHM > resolved.maxOrderTime` y el método privado duplicado `formatHourMinuteInAR()`. Reemplazar por validación contra `target.startDate` y `target.maxOrderDate` de `resolveTargetShift()`. | Iter 4 |
| `backend_pedidos/src/modules/orders/orders.service.ts` (L394–423) | Reemplazar el cálculo de `todayStr` / `todayStart` / `todayEnd` de `getStats()` y el conteo global de `pendingOrders` por la ventana `[startDate, endDate)` devuelta por `tenantsService.getCurrentJornadaWindow(tenantId)`. | Iter 5 |
| `backend_pedidos/src/modules/tenants/tenants.service.ts` (L329–365) | `getDateInAR`, `getDayOfWeekInAR` y `formatHourMinuteInAR` **se conservan** en `TenantsService` porque son la base con `Intl.DateTimeFormat` (`America/Argentina/Buenos_Aires`) usada por `resolveEffectiveShifts` y `getCurrentJornadaWindow`. Verificar con `grep` que no exista ningún `getDay()`, `getHours()` ni `86_400_000` en `src/`. | Iter 1–5 |
| `backend_pedidos/test/order-scheduled-delivery.e2e-spec.ts` (L74–93 y tests que usan `nextDateWithDayOfWeek`) | Eliminar `nextDateWithDayOfWeek()` (que pedía para fechas futuras a `1..14` días vista, ahora inválido por regla 3) y adaptar cada bloque `describe` fijando `now` con `freezeTime()`. Detalle en Iteración 6c. | Iter 6c |

**Verificación final con `grep` (corrida con `TZ=UTC`):**
- `grep -rn 'subtractMinutesFromTime\|desiredHM <\|desiredHM >\|"00:00:00"\|closing > opening' backend_pedidos/src` → 0 matches.
- `grep -rn 'getDay()\|getHours()' backend_pedidos/src` → 0 matches.
- `grep -rn '86_400_000\|86400000' backend_pedidos/src` → 0 matches.
- `grep -rn 'resolveScheduleForDate' backend_pedidos/src` → 0 matches.

---

## Impacto en el Frontend (`frontend_pedidos_online`, iteraciones posteriores)

1. **`lib/api/tenants.ts`**:
   - Agregar `closesNextDay: boolean` y `maxOrderTime: string | null` a `RegularScheduleDto` y `ExceptionDto`.
2. **`lib/utils/schedule.ts`**:
   - Eliminar `getTodaySchedule(regular)` (hoy hace `regular.find(...)`, devuelve una sola franja e ignora excepciones y turnos que arrastran desde ayer).
   - Reemplazar por helpers alineados con el backend:
     - `getEffectiveDaySchedule(regular, exceptions, date)` para mostrar todas las franjas efectivas del día (respetando excepciones) y marcando `closesNextDay`.
     - `getTargetShift(regular, exceptions, minimumDeliveryTime, now)` para el selector de horario de entrega del checkout (solo permite elegir dentro del turno objetivo actual y `>= now + minimumDeliveryTime`).
   - Actualizar `buildWeekSchedule()` para exponer `closesNextDay` en cada `ScheduleSlot` y no usar `new Date(Date.UTC(...)).getUTCDay()`.
3. **`app/(public)/[tenant]/page.tsx` y `app/(public)/[tenant]/pedido/[uuid]/PedidoContent.tsx`**:
   - Reemplazar el uso de `getTodaySchedule` y `formatScheduleRange` (que hoy toma `first.openingTime - first.closingTime` asumiendo un único bloque por día) para mostrar múltiples franjas del día y el indicador cuando `closesNextDay === true`.
4. **Admin (`app/(admin)/admin/(protected)/configuracion/schedule-section.tsx` y sección de excepciones)**:
   - Mostrar la leyenda *"Cierra al día siguiente"* cuando `closesNextDay` es `true` (o `closingTime < openingTime`) y reflejar errores de solapamiento devueltos por el backend.
5. **`lib/api/orders.ts`**:
   - Agregar `desiredDeliveryTime?: string` (ISO 8601) a `CreateOrderDto` (hoy no existe).
6. **`app/(public)/[tenant]/checkout/CheckoutContent.tsx`**:
   - Agregar el selector de `desiredDeliveryTime` (pendiente en `PENDING.md`), alimentado por `getTargetShift` y respetando `>= now + minimumDeliveryTime`.

**Orden recomendado de iteraciones de frontend:** F1 tipos + render multi-slot; F2 `page.tsx` / `PedidoContent.tsx` con `(+1)`; F3 `schedule-section.tsx` con hint; F4 selector de `desiredDeliveryTime`; F5 (opt-in) badge "abierto por horario" en portada.
