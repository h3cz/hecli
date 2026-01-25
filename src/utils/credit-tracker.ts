export type ApiKeyProvider = 'anthropic' | 'openai' | 'github' | 'supabase';

export type CreditTrackerEvent =
  | {
      type: 'low';
      provider: ApiKeyProvider;
      keyId: string;
      remainingTokens: number;
      remainingPct: number;
    }
  | {
      type: 'exhausted';
      provider: ApiKeyProvider;
      keyId: string;
    };

interface CreditTrackerKeyState {
  creditLimit?: number;
  currentUsage: number;
  enabled: boolean;
  /** Used to avoid spamming low warnings. */
  warnedLow: boolean;
}

/**
 * Token-based credit tracker.
 *
 * This is intentionally approximate: different vendors bill differently.
 * We track "tokens" as a common unit and allow users to configure a token limit.
 */
export class CreditTracker {
  private readonly lowThresholdPct: number;
  private readonly onEvent?: (evt: CreditTrackerEvent) => void;

  private keys = new Map<string, CreditTrackerKeyState>();

  constructor(opts?: { lowThresholdPct?: number; onEvent?: (evt: CreditTrackerEvent) => void }) {
    this.lowThresholdPct = typeof opts?.lowThresholdPct === 'number' ? opts.lowThresholdPct : 0.1;
    this.onEvent = opts?.onEvent;
  }

  reset(): void {
    this.keys.clear();
  }

  upsertKey(
    provider: ApiKeyProvider,
    keyId: string,
    state: { creditLimit?: number; currentUsage: number; enabled: boolean }
  ): void {
    const mapKey = this.mapKey(provider, keyId);
    const prev = this.keys.get(mapKey);
    this.keys.set(mapKey, {
      creditLimit: state.creditLimit,
      currentUsage: state.currentUsage,
      enabled: state.enabled,
      warnedLow: prev?.warnedLow ?? false,
    });
  }

  removeKey(provider: ApiKeyProvider, keyId: string): void {
    this.keys.delete(this.mapKey(provider, keyId));
  }

  trackUsage(provider: ApiKeyProvider, keyId: string, tokens: number): void {
    const k = this.keys.get(this.mapKey(provider, keyId));
    if (!k || !k.enabled) return;

    const inc = Number(tokens);
    if (!Number.isFinite(inc) || inc <= 0) return;

    k.currentUsage += inc;

    if (typeof k.creditLimit !== 'number' || !Number.isFinite(k.creditLimit) || k.creditLimit <= 0) {
      return;
    }

    const remaining = k.creditLimit - k.currentUsage;

    if (remaining <= 0) {
      this.onEvent?.({ type: 'exhausted', provider, keyId });
      return;
    }

    const remainingPct = remaining / k.creditLimit;
    if (!k.warnedLow && remainingPct <= this.lowThresholdPct) {
      k.warnedLow = true;
      this.onEvent?.({ type: 'low', provider, keyId, remainingTokens: remaining, remainingPct });
    }
  }

  private mapKey(provider: ApiKeyProvider, keyId: string): string {
    return `${provider}:${keyId}`;
  }
}
