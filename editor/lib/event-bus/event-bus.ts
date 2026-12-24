import type { EventHandler, Unsubscribe } from "./types";

/**
 * Typed event bus — generic over an event map.
 * Handlers that throw do not break other handlers.
 */
export class EventBus<TEventMap = Record<string, unknown>> {
  private handlers = new Map<keyof TEventMap, Set<EventHandler<unknown>>>();

  on<K extends keyof TEventMap>(event: K, handler: EventHandler<TEventMap[K]>): Unsubscribe {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    const set = this.handlers.get(event)!;
    set.add(handler as EventHandler<unknown>);

    return () => {
      set.delete(handler as EventHandler<unknown>);
      if (set.size === 0) this.handlers.delete(event);
    };
  }

  once<K extends keyof TEventMap>(event: K, handler: EventHandler<TEventMap[K]>): Unsubscribe {
    const unsub = this.on(event, ((payload: TEventMap[K]) => {
      unsub();
      return handler(payload);
    }) as EventHandler<TEventMap[K]>);
    return unsub;
  }

  off<K extends keyof TEventMap>(event: K, handler: EventHandler<TEventMap[K]>): void {
    const set = this.handlers.get(event);
    if (!set) return;
    set.delete(handler as EventHandler<unknown>);
    if (set.size === 0) this.handlers.delete(event);
  }

  emit<K extends keyof TEventMap>(event: K, payload: TEventMap[K]): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch (err) {
        console.error(`EventBus: handler for "${String(event)}" threw:`, err);
      }
    }
  }

  async emitAsync<K extends keyof TEventMap>(event: K, payload: TEventMap[K]): Promise<void> {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        await handler(payload);
      } catch (err) {
        console.error(`EventBus: async handler for "${String(event)}" threw:`, err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
