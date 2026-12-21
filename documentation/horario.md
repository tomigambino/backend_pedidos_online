# Manejo de horarios y cruce de medianoche

> Documento de análisis. **Estado: implementado — se adoptó la Propuesta A.**
> Implementado en el backend: cruce de medianoche (`closing < opening`), validación de
> solapes sobre la semana circular, resolución del **turno objetivo** para
> `desiredDeliveryTime` y estadísticas por **jornada** (día operativo completo). Las
> secciones que describen "hoy" son el análisis previo a ese cambio.
>
> **Reglas vigentes que cambiaron después de este análisis:**
> - `minimumDeliveryTime` ya no existe. Hay dos demoras: `pickupDelayMinutes` (retiro) y `deliveryDelayMinutes` (envío).
> - `maxOrderTime` es la hora hasta la que se puede **pedir**. Si falta, es el cierre menos la demora.
> - El horario programado puede ir hasta el **cierre**. Con cierre 23:30 y 45 minutos de demora, se pide hasta las
>   22:45 y se programa hasta las 23:30.
> - Un pedido "lo antes posible" se acepta solo dentro del turno. Los que carga el local desde el panel no tienen ese límite.
> - El código está en `schedules.service.ts` (carga y solapes) y `jornada.service.ts` (turno objetivo y jornada).
>
> Contexto: app de pedidos online. El dueño configura horarios de atención; el cliente
> elige un `desiredDeliveryTime` (horario de entrega/retiro) que debe caer dentro de un
> turno válido.

## Índice

1. [El problema](#1-el-problema)
2. [Cómo está implementado hoy](#2-cómo-está-implementado-hoy)
3. [Propuesta A: grilla semanal + línea de tiempo continua (offset +24h)](#3-propuesta-a-grilla-semanal--línea-de-tiempo-continua-offset-24h)
4. [Cómo se adapta a nuestro proyecto](#4-cómo-se-adapta-a-nuestro-proyecto)
5. [Problemas que encuentro en la Propuesta A](#5-problemas-que-encuentro-en-la-propuesta-a)
6. [Propuesta B (alternativa más simple): multi-bloque intra-día](#6-propuesta-b-alternativa-más-simple-multi-bloque-intra-día)
7. [Comparación lado a lado](#7-comparación-lado-a-lado)
8. [Recomendación](#8-recomendación)
9. [Checklist de decisiones antes de implementar](#9-checklist-de-decisiones-antes-de-implementar)

---

## 1. El problema

El modelo actual no puede representar un local que **abre un día y cierra pasada la
medianoche**. Ejemplo real:

> "Viernes abrimos 20:00 y cerramos 02:00 del sábado."

Hoy esto **no se puede cargar**: `closing_time` es un `time` (HH:mm del mismo día) y está
asociado a un `day_of_week`. No hay forma de decir "las 02:00 pertenecen al turno del
viernes".

Además, aunque se pudiera meter `02:00` en el viernes, la comparación actual de strings
`'02:00' >= '20:00'` da `false`, así que la validación rechazaría cualquier pedido de
madrugada.

**Preguntas de negocio afectadas:**

- ¿Está abierto ahora? (para entregas inmediatas)
- ¿Se puede programar un pedido a las 01:00 del sábado?
- ¿Cuál es el próximo turno disponible?

---

## 2. Cómo está implementado hoy

### 2.1 Modelo de datos

`regular_schedules` (recurrente semanal):

| columna          | tipo            | nota                                  |
|------------------|-----------------|---------------------------------------|
| `id`             | uuid            | PK                                    |
| `tenant_id`      | uuid            | FK a tenants                          |
| `day_of_week`    | smallint        | 1 = lunes … 7 = domingo               |
| `opening_time`   | time            | HH:mm o HH:mm:ss                      |
| `closing_time`   | time            | HH:mm o HH:mm:ss                     |
| `max_order_time` | time (nullable) | último horario pedible; default `closing - minimumDeliveryTime` |

`availability_exceptions` (fecha puntual, sobreescribe al recurrence para esa fecha):
mismas columnas de hora + `date` (YYYY-MM-DD) + `is_open` + `reason`.

### 2.2 Resolución: `tenants.service.ts → resolveScheduleForDate()`

Dado un `desired: Date`, hace:

1. `dateStr = getDateInAR(desired)` y `dayOfWeek = getDayOfWeekInAR(desired)`.
2. Si hay `availability_exception` para `dateStr` → usa esas horas (o `null` si `is_open=false`).
3. Si no, busca `regular_schedules` con `dayOfWeek` igual al del desired.
4. Matchea por comparación **de strings**:
   ```ts
   desiredHM >= openingTime && desiredHM <= maxOrderTime
   ```
5. Devuelve `{ openingTime, closingTime, maxOrderTime }` o `null`.

### 2.3 Validación: `orders.service.ts → create()`

```ts
const resolved = await this.tenantsService.resolveScheduleForDate(tenantId, desired);
if (!resolved) throw new BadRequestException('El local está cerrado ese día');
if (desiredHM < resolved.openingTime || desiredHM > resolved.maxOrderTime) {
  throw new BadRequestException(
    `El horario deseado debe estar entre ${resolved.openingTime} y ${resolved.maxOrderTime}`,
  );
}
```

### 2.4 `subtractMinutesFromTime()`

Calcula el `maxOrderTime` por defecto restando `minimumDeliveryTime` a `closing_time`.

```ts
const totalMinutes = parseInt(h) * 60 + parseInt(m) - minutes;
if (totalMinutes <= 0) return '00:00:00'; // ← clamp
```

El clamp a `00:00` oculta el problema de las horas extendidas: nunca produce una hora
"del día anterior".

### 2.5 Lo que ya funciona (y no hay que romper)

El test `test/order-scheduled-delivery.e2e-spec.ts:264-301` ya cubre **dos turnos por día
en el mismo día** (lunes 12:00-15:00 y 20:00-23:30). Es decir, la UI/CRUD ya admite
múltiples filas por `day_of_week`. Lo único que falta es permitir que un turno cruce la
medianoche.

---

## 3. Propuesta A: grilla semanal + línea de tiempo continua (offset +24h)

Idea del equipo. Se mantiene la grilla semanal (`day_of_week`, `opening_time`,
`closing_time`) pero se cambia la **interpretación**:

### 3.1 Regla de datos

> Si `closing_time < opening_time`, el cierre ocurre en la **madrugada del día siguiente**.

| day_of_week | opening | closing | interpretación                         |
|------------:|---------|---------|----------------------------------------|
| 5 (viernes) | 20:00   | 02:00   | abre viernes 20:00, cierra sábado 02:00 |
| 6 (sábado)  | 20:00   | 02:00   | abre sábado 20:00, cierra domingo 02:00 |

### 3.2 Línea de tiempo continua (+24h)

Para validar de forma uniforme, la hora de cierre se lleva a la escala del día de
apertura sumándole 24 horas. Así, comparar rangos es una simple desigualdad.

**Ejemplo 1 — comprar a las 23:00 del viernes**

- `desired = viernes 23:00`. Día del desired = viernes (5).
- Schedule del viernes `20:00-02:00` → rango extendido `20:00 – 26:00`.
- `desiredHM = 23:00`. `20:00 ≤ 23:00 ≤ 26:00` → **aceptado**.

**Ejemplo 2 — comprar a la 01:00 del sábado (madrugada)**

- `desired = sábado 01:00`. El "día operativo" es el **viernes** (turno que abrió ayer).
- Schedule del viernes `20:00-02:00` → rango extendido `20:00 – 26:00`.
- La 01:00 del sábado se expresa como `25:00` (01:00 + 24h) en la misma escala.
- `20:00 ≤ 25:00 ≤ 26:00` → **aceptado**.

**Ejemplo 3 — comprar a las 03:00 del sábado (pasado el cierre)**

- Schedule del viernes → rango `20:00 – 26:00`; `03:00` (que sería `27:00`) → `27:00 > 26:00` → no.
- Schedule del sábado → rango `20:00 – 26:00`; `03:00 < 20:00` → no.
- Sin match → **rechazado**.

### 3.3 Tratamiento de madrugada

Cuando el `desired` cae en la madrugada, además de mirar el schedule del **día del
desired**, hay que mirar el del **día anterior** (porque ahí "vive" el turno que sigue
abierto). La propuesta original sugiere hacerlo cuando el `desired` está entre 00:00 y
06:00.

---

## 4. Cómo se adapta a nuestro proyecto

### 4.1 Lo que se mantiene

- Mismas tablas y columnas (`regular_schedules`, `availability_exceptions`).
- Mismo CRUD y DTOs de horarios (con matices, ver 4.2).
- `orders.service.ts → create()` no cambia de firma: sigue llamando a
  `resolveScheduleForDate` y validando contra el `resolved`.
- Los tests actuales de horarios intra-día (incluidos los dos turnos del lunes) siguen
  verdes, porque para ellos `closing > opening` y el comportamiento no cambia.

### 4.2 Lo que hay que cambiar

**`tenants.service.ts → resolveScheduleForDate()`** (reescritura del core):

1. Convertir `desired` a minutos desde medianoche en TZ AR (ej. 13:30 → `810`).
2. Calcular `dayOfWeek` del desired **y** del día anterior (ambos en TZ AR).
3. Cargar los `regular_schedules` de ambos días (`dayOfWeek IN (anterior, deseado)`).
4. Si hay `availability_exception` para la fecha del desired → **prioridad absoluta**
   (una excepción es puntual; no se "extiende" al día anterior).
5. Por cada fila candidata, normalizar a minutos:
   - `openingMinutes = openingTime → minutos`
   - `closingMinutes = closingTime < openingTime ? closingTime + 1440 : closingTime`
   - `maxOrderMinutes = maxOrderTime ?? (closingMinutes - minimumDeliveryTime)`
   - `desiredMinutes ∈ [openingMinutes, maxOrderMinutes]`
6. Devolver el primer bloque que matchea, o `null`.

**`subtractMinutesFromTime()`** → reescribir a **aritmética de minutos** (hoy trabaja con
string y clampea a `00:00`). Debe poder representar valores > 24h internamente.
Recomendado: dejar de usar strings en el cálculo y formatear recién al devolver.

**DTOs de horarios** — no agregar la validación `closing > opening` (rompería la nueva
semántica). En su lugar, documentar la convención: *"si `closing_time < opening_time`, el
cierre es al día siguiente"*.

**`availability_exceptions`** — decidir explícitamente si admite la misma regla. Caso de
uso válido: *"24/12 abrimos 20:00 y cerramos 02:00 del 25"*. Recomendación: **sí**.

**Frontend/admin** — mostrar texto explícito cuando se carga un horario que cruza:
*"Cierra el día siguiente a las 02:00"*.

### 4.3 Lo que se vuelve confuso (hay que decidirlo)

- **A qué día "pertenece" un pedido de madrugada.** Con esta regla, un pedido de las
  02:00 del sábado pertenece al **día operativo viernes**. Eso impacta reportes,
  estadísticas (`revenueToday`) y la agrupación por fecha si algún día se hace.
- **`getDateInAR` / `getDayOfWeekInAR`** ya formatean en TZ AR. Para el día anterior hay
  que hacer la resta **en TZ AR**, no restando `86_400_000` ms a ciegas (ver 5.5).

---

## 5. Problemas que encuentro en la Propuesta A

### 5.1 La ventana "00:00–06:00" para mirar el día anterior es arbitraria

Contraejemplo: una panadería abre **04:00-12:00**. Un pedido a las 05:00 es intra-día, no
pertenece al día anterior. Si la regla dice "en madrugada consultá siempre el día anterior",
estás mirando un turno que no corresponde (aunque el match fallará, es ruido y un punto de
error).

**Mejora:** no usar ventana. Probar **siempre** el día del desired **y** el anterior, y
dejar que el match `[opening, closing+24h]` decida. Es más simple y más robusto:

- 05:00 del lunes → schedule lunes `04:00-12:00` matchea y listo.
- 02:00 del lunes → schedule lunes no; schedule domingo `22:00-04:00` → `02:00+24=26:00`, `22:00 ≤ 26:00 ≤ 28:00` → matchea.

### 5.2 Ambigüedad con turnos solapados el mismo día

Hoy la búsqueda devuelve "el primero que matchea". Si dos turnos del mismo día se solapan
(ej. `12:00-15:00` y `13:00-18:00`), el resultado depende del orden. La Propuesta A no
resuelve esto.

**Mejora:** rechazar solapamientos en el DTO o definir una regla de desempate (el de mayor
coincidencia). Independiente de A o B.

### 5.3 `maxOrderTime` en horarios extendidos

`maxOrderTime` default = `closing - minimumDeliveryTime`. Si `closing` es 26:00 (escala
extendida), la resta debe ser numérica. La función actual (`subtractMinutesFromTime`)
clampea a `00:00` y **miente**. Hay que reescribirla.

### 5.4 `availability_exceptions` sin regla definida

La propuesta habla de "grilla semanal" y no menciona excepciones. Hay que decidir si un día
puntual también puede cruzar la medianoche. Caso real: 24/12 cierra 02:00 del 25.

### 5.5 Zona horaria al calcular "día anterior"

`getDateInAR()` devuelve `YYYY-MM-DD` en TZ AR. Para el día anterior hay que operar en TZ
AR. Hacer `new Date(desired.getTime() - 86_400_000)` **puede** dar el día equivocado según
el offset. Aunque AR no tiene DST hoy, es una bomba de tiempo. Usar siempre
`Intl.DateTimeFormat` con `timeZone: 'America/Argentina/Buenos_Aires'` para todas las
conversiones de fecha/hora.

### 5.6 Semántica del borde de cierre (`<=` vs `<`)

Hoy se usa `<=`. Con eso, un pedido justo a la hora de cierre (`26:00`) **matchea**. Hay que
decidir si el cierre es inclusivo o exclusivo. Con `desiredDeliveryTime` al minuto, el borde
`02:00` exacto es un caso a cubrir con test.

### 5.7 Riesgo de regresión alto

La reescritura toca el corazón de la validación de horarios (usado por todos los pedidos
programados). Los tests actuales son intra-día, así que un bug en el manejo extendido
podría pasar desapercibido. Requiere tests nuevos y exhaustivos.

---

## 6. Propuesta B (alternativa más simple): multi-bloque intra-día

**Regla: `closing > opening` siempre. Si el local cierra pasada la medianoche, se modela
con dos filas.**

Ejemplo: viernes 20:00 → sábado 02:00:

| day_of_week | opening | closing | maxOrderTime |
|------------:|---------|---------|--------------|
| 5 (viernes) | 20:00   | 23:59   | 23:30        |
| 6 (sábado)  | 00:00   | 02:00   | 01:30        |

El "mismo turno" del negocio queda partido en dos filas contiguas.

### 6.1 Por qué es más simple

- **Cero cambio en la lógica de matching.** La comparación lexicográfica de strings HH:mm
  sigue válida dentro del día.
- **Cero cambio en entidades y en `resolveScheduleForDate`.**
- **Cero cambio en `subtractMinutesFromTime`** (siempre resta dentro del día).
- **El test "dos schedules por día" ya existe** (L264-301): la infraestructura está lista.
- **Bajo riesgo de regresión:** solo se agrega una validación de input.

### 6.2 Por qué podría no alcanzar

- **Locales que cruzan medianoche todos los días** requieren 2× filas (14 en vez de 7).
  Pero el CRUD ya soporta N filas por día, así que es trabajo de carga, no de código.
- **El minuto 23:59→00:00** deja un gap de 1 minuto. Se mitiga con `23:59:59` o
  aceptándolo (marginal para pedidos programados al minuto).
- Si en el futuro se necesita "día operativo" (agrupar por turno que abrió ayer), B no lo
  resuelve de forma nativa: habría que derivarlo. Pero eso hoy no está pedido.

---

## 7. Comparación lado a lado

| Aspecto                                          | A · grilla + offset 24h               | B · multi-bloque intra-día            |
|--------------------------------------------------|---------------------------------------|---------------------------------------|
| Modelo de datos                                  | igual                                 | igual                                 |
| Cambio en DTOs                                   | quitar la validación `closing > opening` | agregar la validación `closing > opening` |
| Cambio en `resolveScheduleForDate`               | reescritura completa (2 días)         | ninguno                               |
| Cambio en `subtractMinutesFromTime`              | sí (numérico, permite > 24h)          | ninguno                               |
| Tests nuevos                                     | muchos (bordes de madrugada)          | pocos (rechazo de input inválido)     |
| UX del dueño para "20-02"                        | 1 fila                                | 2 filas                               |
| UX para "20-02 todos los días"                   | 7 filas                               | 14 filas                              |
| Soporta "está abierto ahora"                     | nativo                                | nativo (resolviendo día del desired)  |
| Soporta "próximo turno disponible"               | nativo                                | con un par de queries                 |
| Riesgo de off-by-one (zona horaria)              | medio                                 | bajo                                  |
| Riesgo de regresión en tests existentes          | medio-alto                            | muy bajo                              |

---

## 8. Recomendación

> **Decisión final:** se implementó la **Propuesta A** (grilla semanal + línea de tiempo
> continua). Además del cruce de medianoche para `desiredDeliveryTime`, quedaron disponibles
> las respuestas de negocio "próximo turno" (turno objetivo) y "jornada" (estadísticas por día
> operativo).

**Depende de la necesidad real:**

- **Si el objetivo es únicamente** resolver "cierra pasada la medianoche" para el
  `desiredDeliveryTime` → **Propuesta B**. Es más simple, más segura y aprovecha la
  infraestructura multi-turno que ya existe. Se implementa endureciendo el DTO y agregando
  tests.

- **Si el objetivo es** una capa de horarios robusta que soporte múltiples preguntas de
  negocio (abierto ahora, próximo turno, duración del turno, agrupar pedidos por "día
  operativo") → **Propuesta A**, pero diseñándola completa antes de codear (ver sección 9).

**Sugerencia de hoja de ruta:**

1. Iteración 1 — **Propuesta B** para cerrar el caso "20-02" ya mismo.
2. Iteración 2 (si aparece la necesidad) — **Propuesta A**, con el diseño de la sección 9.

---

## 9. Checklist de decisiones antes de implementar

Aplican sobre todo a la Propuesta A; varias también a B.

1. [ ] ¿La búsqueda de madrugada prueba **siempre** los dos días, o solo con una ventana?
      (Recomendado: siempre ambos.)
2. [ ] ¿`availability_exceptions` también admite `closing < opening`? (Recomendado: sí.)
3. [ ] ¿El cierre es inclusivo (`<=`) o exclusivo (`<`) en el minuto exacto?
4. [ ] ¿Qué `maxOrderTime` aplica a un turno que cruza medianoche?
5. [ ] ¿La resta de `minimumDeliveryTime` se hace en minutos numéricos (> 24h)?
6. [ ] ¿Se rechazan turnos solapados en el mismo `day_of_week`? (Recomendado: sí.)
7. [ ] Todas las conversiones de fecha/hora usan TZ AR vía `Intl.DateTimeFormat`.
8. [ ] ¿Cómo se refleja en reportes/estadísticas el "día operativo" de un pedido de
       madrugada?
9. [ ] Tests de borde: hora de cierre exacta, minuto anterior, turno inexistente,
       excepción que cruza medianoche, dos turnos contiguos.
