/*
 * API Key management for hecli.
 *
 * Stores multiple keys per provider, supports hot-swapping (active key per provider),
 * basic usage tracking, and encrypted export/import.
 */

import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { logger } from '../utils/logger';
import { CreditTracker, type CreditTrackerEvent } from '../utils/credit-tracker';

export type ApiKeyProvider = 'anthropic' | 'openai' | 'github' | 'supabase';

export interface ApiKeyConfig {
  id: string;
  provider: ApiKeyProvider;
  key: string;
  name?: string;
  /** Optional: token-based spending limit (approx). */
  creditLimit?: number;
  /** Tracked usage in tokens (approx). */
  currentUsage?: number;
  /** Lower = used first when auto-selecting/rotating. */
  priority: number;
  enabled: boolean;
}

export interface UsageStats {
  provider: ApiKeyProvider;
  activeKeyId?: string;
  keys: Array<{
    id: string;
    name?: string;
    enabled: boolean;
    priority: number;
    creditLimit?: number;
    currentUsage: number;
    remaining?: number;
    remainingPct?: number;
  }>;
}

interface PersistedKeyState {
  version: 1;
  /** active key per provider */
  active: Partial<Record<ApiKeyProvider, string>>;
  keys: ApiKeyConfig[];
}

interface EncryptedPayloadV1 {
  v: 1;
  algo: 'aes-256-gcm';
  kdf: 'pbkdf2-sha256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  tagB64: string;
  ctB64: string;
}

const DEFAULT_ITERATIONS = 210_000; // reasonable for CLI use (Node18+)

const getDefaultKeyFilePath = (): string => {
  // Per requirement: ~/.hecli/keys.json
  return path.join(os.homedir(), '.hecli', 'keys.json');
};

const ensureDir = (filePath: string): void => {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
};

const sha256 = (input: string): Buffer => crypto.createHash('sha256').update(input, 'utf8').digest();

const deriveKey = (passphrase: string, salt: Buffer, iterations: number): Buffer => {
  // 32 bytes for AES-256
  return crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');
};

const encryptString = (plaintext: string, passphrase: string): string => {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const iterations = DEFAULT_ITERATIONS;
  const key = deriveKey(passphrase, salt, iterations);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  // Bind ciphertext to passphrase-derived context a bit more (optional).
  cipher.setAAD(sha256('hecli.api-keys.v1'));

  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const payload: EncryptedPayloadV1 = {
    v: 1,
    algo: 'aes-256-gcm',
    kdf: 'pbkdf2-sha256',
    iterations,
    saltB64: salt.toString('base64'),
    ivB64: iv.toString('base64'),
    tagB64: tag.toString('base64'),
    ctB64: ct.toString('base64'),
  };

  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
};

const decryptString = (encrypted: string, passphrase: string): string => {
  let decoded: string;
  try {
    decoded = Buffer.from(encrypted, 'base64').toString('utf8');
  } catch {
    throw new Error('Invalid encrypted payload (base64 decode failed)');
  }

  let payload: EncryptedPayloadV1;
  try {
    payload = JSON.parse(decoded) as EncryptedPayloadV1;
  } catch {
    throw new Error('Invalid encrypted payload (JSON parse failed)');
  }

  if (payload.v !== 1 || payload.algo !== 'aes-256-gcm') {
    throw new Error('Unsupported encrypted payload format');
  }

  const salt = Buffer.from(payload.saltB64, 'base64');
  const iv = Buffer.from(payload.ivB64, 'base64');
  const tag = Buffer.from(payload.tagB64, 'base64');
  const ct = Buffer.from(payload.ctB64, 'base64');

  const key = deriveKey(passphrase, salt, payload.iterations);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(sha256('hecli.api-keys.v1'));
  decipher.setAuthTag(tag);

  try {
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
    return pt.toString('utf8');
  } catch {
    throw new Error('Failed to decrypt keys (wrong passphrase?)');
  }
};

const normalizeProvider = (provider: string): ApiKeyProvider => {
  if (provider === 'anthropic' || provider === 'openai' || provider === 'github' || provider === 'supabase') {
    return provider;
  }
  throw new Error(`Unsupported provider: ${provider}`);
};

const nowUsage = (n: number | undefined): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

/**
 * Manages API keys with encrypted persistence.
 *
 * Notes:
 * - For non-interactive usage (integrations), set `HECLI_KEY_PASSPHRASE`.
 * - Backwards compatibility: if no encrypted store is available/unlocked, integrations
 *   may still fall back to the legacy Conf config (openaiApiKey/anthropicApiKey/etc.).
 */
export class ApiKeyManager {
  private readonly keyFilePath: string;
  private state: PersistedKeyState = { version: 1, active: {}, keys: [] };

  private passphrase: string | null = null;
  private loaded = false;

  private readonly creditTracker: CreditTracker;

  constructor(opts?: { keyFilePath?: string }) {
    this.keyFilePath = opts?.keyFilePath ?? getDefaultKeyFilePath();

    this.creditTracker = new CreditTracker({
      lowThresholdPct: 0.1,
      onEvent: (evt) => this.onCreditEvent(evt),
    });
  }

  /** Unlocks (loads + decrypts) the key store. No-op if already unlocked. */
  unlock(passphrase: string): void {
    if (this.passphrase && this.loaded) return;
    this.passphrase = passphrase;
    this.loadFromDisk();
    this.loaded = true;
  }

  /** Locks the manager (clears decrypted keys from memory). */
  lock(): void {
    this.passphrase = null;
    this.state = { version: 1, active: {}, keys: [] };
    this.loaded = false;
  }

  isUnlocked(): boolean {
    return Boolean(this.passphrase) && this.loaded;
  }

  /**
   * Loads store from disk if present. Requires passphrase.
   * If file doesn't exist, initializes empty state.
   */
  private loadFromDisk(): void {
    if (!this.passphrase) throw new Error('ApiKeyManager is locked');

    if (!fs.existsSync(this.keyFilePath)) {
      this.state = { version: 1, active: {}, keys: [] };
      return;
    }

    const raw = fs.readFileSync(this.keyFilePath, 'utf8').trim();
    if (!raw) {
      this.state = { version: 1, active: {}, keys: [] };
      return;
    }

    const plaintext = decryptString(raw, this.passphrase);

    const parsed: unknown = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid keys store');

    const obj = parsed as Partial<PersistedKeyState>;
    if (obj.version !== 1 || !Array.isArray(obj.keys) || typeof obj.active !== 'object') {
      throw new Error('Invalid keys store schema');
    }

    // Normalize minimal defaults.
    const keys = obj.keys
      .filter((k): k is ApiKeyConfig => Boolean(k && typeof k === 'object'))
      .map((k) => ({
        ...k,
        provider: normalizeProvider(String(k.provider)),
        priority: Number.isFinite(k.priority) ? Number(k.priority) : 100,
        enabled: Boolean(k.enabled),
        currentUsage: nowUsage(k.currentUsage),
      }));

    this.state = {
      version: 1,
      active: (obj.active ?? {}) as PersistedKeyState['active'],
      keys,
    };

    // Prime credit tracker.
    for (const key of this.state.keys) {
      this.creditTracker.upsertKey(key.provider, key.id, {
        creditLimit: key.creditLimit,
        currentUsage: nowUsage(key.currentUsage),
        enabled: key.enabled,
      });
    }
  }

  private saveToDisk(): void {
    if (!this.passphrase) throw new Error('ApiKeyManager is locked');
    ensureDir(this.keyFilePath);
    const plaintext = JSON.stringify(this.state);
    const encrypted = encryptString(plaintext, this.passphrase);
    fs.writeFileSync(this.keyFilePath, encrypted, 'utf8');
  }

  private onCreditEvent(evt: CreditTrackerEvent): void {
    if (evt.type === 'low') {
      logger.warn(
        `API key low credits: provider=${evt.provider} key=${evt.keyId} remaining=${evt.remainingTokens} (${Math.round(
          evt.remainingPct * 100
        )}%)`
      );
      return;
    }

    if (evt.type === 'exhausted') {
      logger.warn(`API key exhausted: provider=${evt.provider} key=${evt.keyId}. Rotating...`);
      try {
        this.rotateKey(evt.provider);
      } catch (e) {
        logger.error(
          `Failed to rotate exhausted key for ${evt.provider}: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
  }

  private assertUnlocked(): void {
    if (!this.passphrase || !this.loaded) {
      throw new Error(
        'API keys store is locked. Set HECLI_KEY_PASSPHRASE or run `hecli keys ...` interactively to unlock.'
      );
    }
  }

  addKey(config: Omit<ApiKeyConfig, 'currentUsage'> & { currentUsage?: number }): void {
    this.assertUnlocked();

    if (!config.id || !config.provider || !config.key) {
      throw new Error('Missing required fields: id, provider, key');
    }

    const provider = normalizeProvider(config.provider);
    const priority = Number.isFinite(config.priority) ? config.priority : 100;

    if (this.state.keys.some((k) => k.id === config.id)) {
      throw new Error(`Key with id \"${config.id}\" already exists`);
    }

    const next: ApiKeyConfig = {
      ...config,
      provider,
      priority,
      enabled: Boolean(config.enabled),
      currentUsage: nowUsage(config.currentUsage),
    };

    this.state.keys.push(next);

    // Default active: first key for that provider (lowest priority).
    const hasActive = Boolean(this.state.active[provider]);
    if (!hasActive) {
      const active = this.getPreferredKey(provider);
      if (active) this.state.active[provider] = active.id;
    }

    this.creditTracker.upsertKey(provider, next.id, {
      creditLimit: next.creditLimit,
      currentUsage: nowUsage(next.currentUsage),
      enabled: next.enabled,
    });

    this.saveToDisk();
  }

  removeKey(id: string): void {
    this.assertUnlocked();

    const idx = this.state.keys.findIndex((k) => k.id === id);
    if (idx === -1) throw new Error(`Key not found: ${id}`);

    const removed = this.state.keys[idx];
    this.state.keys.splice(idx, 1);

    // Clear active mapping if it was active.
    if (this.state.active[removed.provider] === id) {
      delete this.state.active[removed.provider];
      const preferred = this.getPreferredKey(removed.provider);
      if (preferred) this.state.active[removed.provider] = preferred.id;
    }

    this.creditTracker.removeKey(removed.provider, removed.id);
    this.saveToDisk();
  }

  /** Returns active key string for provider. */
  getActiveKey(provider: ApiKeyProvider): string {
    this.assertUnlocked();

    const normalized = normalizeProvider(provider);
    const activeId = this.state.active[normalized];
    const enabledKeys = this.getEnabledKeys(normalized);

    if (!enabledKeys.length) {
      throw new Error(`No enabled keys configured for provider: ${normalized}`);
    }

    const active = activeId ? enabledKeys.find((k) => k.id === activeId) : undefined;
    return (active ?? enabledKeys[0]).key;
  }

  /** Switches active key to the next available enabled key (by priority then insertion). */
  rotateKey(provider: ApiKeyProvider): string {
    this.assertUnlocked();

    const normalized = normalizeProvider(provider);
    const enabledKeys = this.getEnabledKeys(normalized);
    if (!enabledKeys.length) throw new Error(`No enabled keys configured for provider: ${normalized}`);

    const activeId = this.state.active[normalized];
    const activeIdx = activeId ? enabledKeys.findIndex((k) => k.id === activeId) : -1;
    const nextIdx = activeIdx >= 0 ? (activeIdx + 1) % enabledKeys.length : 0;

    const next = enabledKeys[nextIdx];
    this.state.active[normalized] = next.id;
    this.saveToDisk();

    return next.key;
  }

  setActiveKey(provider: ApiKeyProvider, id: string): void {
    this.assertUnlocked();

    const normalized = normalizeProvider(provider);
    const exists = this.state.keys.find((k) => k.provider === normalized && k.id === id);
    if (!exists) throw new Error(`Key not found for ${normalized}: ${id}`);
    if (!exists.enabled) throw new Error(`Key is disabled: ${id}`);

    this.state.active[normalized] = id;
    this.saveToDisk();
  }

  trackUsage(provider: ApiKeyProvider, tokens: number): void {
    this.assertUnlocked();

    const normalized = normalizeProvider(provider);
    const activeId = this.state.active[normalized];
    const enabledKeys = this.getEnabledKeys(normalized);
    const active = activeId ? enabledKeys.find((k) => k.id === activeId) : enabledKeys[0];

    if (!active) return;

    const inc = Number(tokens);
    if (!Number.isFinite(inc) || inc <= 0) return;

    active.currentUsage = nowUsage(active.currentUsage) + inc;

    this.creditTracker.trackUsage(normalized, active.id, inc);

    // Persist usage relatively frequently; keys.json is tiny.
    this.saveToDisk();
  }

  getUsage(provider: ApiKeyProvider): UsageStats {
    this.assertUnlocked();

    const normalized = normalizeProvider(provider);
    const activeId = this.state.active[normalized];

    const keys = this.state.keys
      .filter((k) => k.provider === normalized)
      .sort((a, b) => a.priority - b.priority);

    return {
      provider: normalized,
      activeKeyId: activeId,
      keys: keys.map((k) => {
        const currentUsage = nowUsage(k.currentUsage);
        const remaining = typeof k.creditLimit === 'number' ? Math.max(0, k.creditLimit - currentUsage) : undefined;
        const remainingPct =
          typeof k.creditLimit === 'number' && k.creditLimit > 0 ? remaining! / k.creditLimit : undefined;

        return {
          id: k.id,
          name: k.name,
          enabled: k.enabled,
          priority: k.priority,
          creditLimit: k.creditLimit,
          currentUsage,
          remaining,
          remainingPct,
        };
      }),
    };
  }

  /** Returns encrypted string representing current key store. */
  exportKeys(): string {
    this.assertUnlocked();
    // Export is encrypted using the same passphrase as currently unlocked.
    return encryptString(JSON.stringify(this.state), this.passphrase!);
  }

  /** Imports an encrypted string and overwrites current store. */
  importKeys(encrypted: string): void {
    this.assertUnlocked();
    const plaintext = decryptString(encrypted, this.passphrase!);

    const parsed: unknown = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid imported keys payload');

    const obj = parsed as Partial<PersistedKeyState>;
    if (obj.version !== 1 || !Array.isArray(obj.keys) || typeof obj.active !== 'object') {
      throw new Error('Invalid imported keys schema');
    }

    // Normalize.
    const keys = obj.keys.map((k) => ({
      ...k,
      provider: normalizeProvider(String(k.provider)),
      priority: Number.isFinite(k.priority) ? Number(k.priority) : 100,
      enabled: Boolean(k.enabled),
      currentUsage: nowUsage(k.currentUsage),
    }));

    this.state = {
      version: 1,
      active: (obj.active ?? {}) as PersistedKeyState['active'],
      keys,
    };

    this.creditTracker.reset();
    for (const key of this.state.keys) {
      this.creditTracker.upsertKey(key.provider, key.id, {
        creditLimit: key.creditLimit,
        currentUsage: nowUsage(key.currentUsage),
        enabled: key.enabled,
      });
    }

    this.saveToDisk();
  }

  listKeys(provider?: ApiKeyProvider): ApiKeyConfig[] {
    this.assertUnlocked();

    const keys = provider
      ? this.state.keys.filter((k) => k.provider === normalizeProvider(provider))
      : this.state.keys;

    return [...keys].sort((a, b) => {
      if (a.provider !== b.provider) return a.provider.localeCompare(b.provider);
      return a.priority - b.priority;
    });
  }

  getActiveKeyId(provider: ApiKeyProvider): string | undefined {
    this.assertUnlocked();
    return this.state.active[normalizeProvider(provider)];
  }

  private getEnabledKeys(provider: ApiKeyProvider): ApiKeyConfig[] {
    return this.state.keys
      .filter((k) => k.provider === provider && k.enabled)
      .sort((a, b) => a.priority - b.priority);
  }

  private getPreferredKey(provider: ApiKeyProvider): ApiKeyConfig | undefined {
    return this.getEnabledKeys(provider)[0];
  }
}

/** Global singleton used by integrations + commands. */
export const apiKeyManager = new ApiKeyManager();

/** Best-effort unlock helper for non-interactive contexts. */
export const tryUnlockFromEnv = (): boolean => {
  const passphrase = process.env.HECLI_KEY_PASSPHRASE;
  if (!passphrase) return false;
  try {
    apiKeyManager.unlock(passphrase);
    return true;
  } catch {
    return false;
  }
};

