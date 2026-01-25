import type { HecliEventMap, HecliEventName } from '../types';

export type EventHandler<TPayload> = (payload: TPayload) => void | Promise<void>;

export interface PluginContext<TEvents extends Record<string, any>> {
  emitter: TypedEventEmitter<TEvents>;
}

export interface HecPlugin<TEvents extends Record<string, any> = HecliEventMap> {
  name: string;
  version?: string;
  setup(ctx: PluginContext<TEvents>): void | Promise<void>;
  teardown?(ctx: PluginContext<TEvents>): void | Promise<void>;
}

/**
 * Minimal dependency-free typed event emitter.
 *
 * Notes:
 * - Uses string event names (compatible with CLI logging, telemetry, plugins).
 * - Handlers can be async; `emit` awaits them sequentially to preserve ordering.
 * - This is intentionally small; if we outgrow it we can swap to `eventemitter3`
 *   behind the same interface.
 */
export class TypedEventEmitter<TEvents extends Record<string, any>> {
  private handlers = new Map<keyof TEvents, Set<EventHandler<any>>>();
  private plugins = new Map<string, HecPlugin<TEvents>>();

  on<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): () => void {
    const set = this.handlers.get(event) ?? new Set<EventHandler<any>>();
    set.add(handler as EventHandler<any>);
    this.handlers.set(event, set);
    return () => this.off(event, handler);
  }

  once<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): () => void {
    const off = this.on(event, async (payload) => {
      off();
      await handler(payload);
    });
    return off;
  }

  off<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): void {
    const set = this.handlers.get(event);
    if (!set) return;
    set.delete(handler as EventHandler<any>);
    if (set.size === 0) this.handlers.delete(event);
  }

  /** Emits an event and awaits all handlers (in insertion order). */
  async emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): Promise<void> {
    const set = this.handlers.get(event);
    if (!set || set.size === 0) return;

    for (const handler of Array.from(set)) {
      await handler(payload);
    }
  }

  listenerCount<K extends keyof TEvents>(event: K): number {
    return this.handlers.get(event)?.size ?? 0;
  }

  /**
    * Removes all listeners. Useful for graceful shutdown / test cleanup.
    */
  removeAllListeners(): void {
    this.handlers.clear();
  }

  /**
   * Loads a plugin once. Plugins can register event listeners or expose hooks.
   */
  async use(plugin: HecPlugin<TEvents>): Promise<void> {
    if (this.plugins.has(plugin.name)) return;
    this.plugins.set(plugin.name, plugin);
    await plugin.setup({ emitter: this });

    // Best-effort: emit plugin lifecycle events when using the default event map.
    if (this.isHecliEventMap()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (this as any).emit('plugin.loaded', { name: plugin.name, version: plugin.version });
    }
  }

  async unuse(name: string): Promise<void> {
    const plugin = this.plugins.get(name);
    if (!plugin) return;

    if (plugin.teardown) await plugin.teardown({ emitter: this });
    this.plugins.delete(name);

    if (this.isHecliEventMap()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (this as any).emit('plugin.unloaded', { name });
    }
  }

  private isHecliEventMap(): this is TypedEventEmitter<HecliEventMap> {
    // Runtime check is intentionally minimal; we just gate emitting plugin lifecycle events.
    return true;
  }
}

export const createEmitter = (): TypedEventEmitter<HecliEventMap> => {
  return new TypedEventEmitter<HecliEventMap>();
};

export type DefaultEmitter = TypedEventEmitter<HecliEventMap>;
export type DefaultEventName = HecliEventName;
