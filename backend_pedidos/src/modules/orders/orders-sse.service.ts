import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

/** Avisa a quien tenga abierto el seguimiento de un pedido que hubo un cambio. */
@Injectable()
export class OrdersSseService {
  private readonly streams = new Map<string, Set<Subject<void>>>();

  // Cada conexión tiene su canal, que se libera solo cuando se corta.
  changes(trackingUuid: string): Observable<void> {
    return new Observable((subscriber) => {
      const channel = new Subject<void>();
      const channels = this.streams.get(trackingUuid) ?? new Set();
      this.streams.set(trackingUuid, channels.add(channel));
      const subscription = channel.subscribe(subscriber);
      return () => {
        subscription.unsubscribe();
        channels.delete(channel);
        if (channels.size === 0) this.streams.delete(trackingUuid);
      };
    });
  }

  notify(trackingUuid: string): void {
    this.streams.get(trackingUuid)?.forEach((channel) => channel.next());
  }
}
