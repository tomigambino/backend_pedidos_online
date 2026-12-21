import { MessageEvent } from '@nestjs/common';
import { Observable, concatMap, interval, map, merge, startWith } from 'rxjs';
import { takeWhile } from 'rxjs/operators';
import { TERMINAL_STATES } from '../constants/order-transitions';
import { OrderStatus } from '../../../common/enums/order-status.enum';

export type TrackingUpdate = {
  status: OrderStatus;
  estimatedReadyAt: Date | null;
};

// nginx corta por defecto una conexión que pasa 60 segundos sin datos.
const HEARTBEAT_MS = 25_000;

/**
 * Eventos del seguimiento: el estado al conectarse, uno nuevo por cada cambio y
 * una señal periódica para que la conexión no se corte. Termina al llegar a un
 * estado final. Cada aviso vuelve a leer el pedido, así no importa si el cambio
 * ocurrió justo mientras se conectaba.
 */
export function buildTrackingStream(
  load: () => Promise<TrackingUpdate>,
  changes$: Observable<void>,
  heartbeatMs = HEARTBEAT_MS,
): Observable<MessageEvent> {
  const updates$ = changes$.pipe(
    startWith(undefined),
    concatMap(load),
    map((data) => ({
      event: { data },
      isLast: TERMINAL_STATES.includes(data.status),
    })),
  );
  const heartbeat$ = interval(heartbeatMs).pipe(
    map(() => ({ event: { type: 'ping', data: '' }, isLast: false })),
  );
  return merge(updates$, heartbeat$).pipe(
    takeWhile(({ isLast }) => !isLast, true),
    map(({ event }) => event),
  );
}
