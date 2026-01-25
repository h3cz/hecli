export type HookEvent =
  | 'pre-command'
  | 'post-command'
  | 'pre-file-write'
  | 'post-file-write'
  | 'bash-command'
  | 'session-start'
  | 'session-end';

export interface HookContext {
  /** Free-form payload; event-specific. */
  payload: unknown;
}

export interface HookResult {
  hook: string;
  event: HookEvent;
  action: Hook['action'];
  /** Whether this hook blocked the operation. */
  blocked?: boolean;
  /** Optional message emitted by the hook. */
  message?: string;
  /** Optional transformed payload. */
  transformedPayload?: unknown;
}

export interface Hook {
  name: string;
  event: HookEvent;
  /** Optional trigger condition. If provided, hook only runs when pattern matches context payload. */
  pattern?: RegExp;
  action: 'warn' | 'block' | 'transform' | 'notify';
  message?: string;
  handler?: (context: HookContext) => Promise<HookResult>;
}

const contextToSearchString = (payload: unknown): string => {
  if (payload == null) return '';
  if (typeof payload === 'string') return payload;
  try {
    return JSON.stringify(payload);
  } catch {
    return String(payload);
  }
};

export class HookManager {
  private readonly hooks: Hook[] = [];

  register(hook: Hook): void {
    this.hooks.push(hook);
  }

  listHooks(): Hook[] {
    return [...this.hooks];
  }

  async trigger(event: HookEvent, context: unknown): Promise<HookResult[]> {
    const payload = context;
    const search = contextToSearchString(payload);

    const relevant = this.hooks.filter((h) => {
      if (h.event !== event) return false;
      if (!h.pattern) return true;
      return h.pattern.test(search);
    });

    const results: HookResult[] = [];

    for (const hook of relevant) {
      if (hook.handler) {
        // eslint-disable-next-line no-await-in-loop
        const res = await hook.handler({ payload });
        results.push(res);
        continue;
      }

      const base: HookResult = {
        hook: hook.name,
        event,
        action: hook.action,
        message: hook.message,
      };

      if (hook.action === 'block') {
        results.push({ ...base, blocked: true });
      } else {
        results.push(base);
      }
    }

    return results;
  }
}
