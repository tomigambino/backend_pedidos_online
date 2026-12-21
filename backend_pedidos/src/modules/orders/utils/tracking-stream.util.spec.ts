import { Subject, firstValueFrom, take, toArray } from 'rxjs';
import { OrderStatus } from '../../../common/enums/order-status.enum';
import { buildTrackingStream, TrackingUpdate } from './tracking-stream.util';

const update = (status: OrderStatus): TrackingUpdate => ({
  status,
  estimatedReadyAt: null,
});

describe('buildTrackingStream', () => {
  it('emite el estado inicial, los cambios, y termina en un estado final', async () => {
    const states = [
      OrderStatus.PENDIENTE,
      OrderStatus.LISTO,
      OrderStatus.ENTREGADO,
    ];
    const changes$ = new Subject<void>();
    const events = firstValueFrom(
      buildTrackingStream(
        () => Promise.resolve(update(states.shift()!)),
        changes$,
      ).pipe(toArray()),
    );
    changes$.next();
    changes$.next();

    expect(
      (await events).map((e) => (e.data as TrackingUpdate).status),
    ).toEqual([
      OrderStatus.PENDIENTE,
      OrderStatus.LISTO,
      OrderStatus.ENTREGADO,
    ]);
  });

  it('manda señales mientras no hay cambios', async () => {
    const events = await firstValueFrom(
      buildTrackingStream(
        () => Promise.resolve(update(OrderStatus.PENDIENTE)),
        new Subject<void>(),
        5,
      ).pipe(take(3), toArray()),
    );
    expect(events.slice(1)).toEqual([
      { type: 'ping', data: '' },
      { type: 'ping', data: '' },
    ]);
  });
});
