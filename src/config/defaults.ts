import type { Id, ISODateTimeString } from '../types';

export type ConfigSource = 'defaults' | 'file' | 'env' | 'cli';

export interface RetryPolicy {
  /** Total attempts including the initial one. */
  maxAttempts: number;
  /** Base delay before retrying (ms). */
  baseDelayMs: number;
  /** Maximum delay (ms). */
  maxDelayMs: number;
  /** Whether to add jitter to reduce thundering herds. */
  jitter: boolean;
}

export interface TimeoutSettings {
  /** Per-task execution timeout (ms). */
  taskMs: number;
  /** Per-agent "idle before recycle" timeout (ms). */
  agentIdleMs: number;
  /** Hard session timeout (ms). */
  sessionMs: number;
}

export interface RateLimitSettings {
  /** Max requests per minute per provider; used by integrations to throttle. */
  requestsPerMinute: number;
  /** Max concurrent in-flight requests. */
  maxInFlight: number;
}

export interface HecliConfig {
  /** Scheduler concurrency; effective maximum parallel agent runs. */
  maxConcurrentAgents: number;

  timeouts: TimeoutSettings;
  retry: RetryPolicy;

  /** Provider-specific soft rate limits (applied client-side). */
  rateLimits: {
    openai: RateLimitSettings;
    anthropic: RateLimitSettings;
    github: RateLimitSettings;
    supabase: RateLimitSettings;
  };

  /** Optional session metadata to include in telemetry/events. */
  session?: {
    id?: Id<'SessionId'>;
    createdAt?: ISODateTimeString;
  };
}

export const defaultConfig: HecliConfig = {
  maxConcurrentAgents: 4,

  timeouts: {
    // 5 minutes per task by default; tune per workload.
    taskMs: 5 * 60 * 1000,
    // If agent stays idle for 10 minutes it can be recycled.
    agentIdleMs: 10 * 60 * 1000,
    // Hard stop after 2 hours.
    sessionMs: 2 * 60 * 60 * 1000,
  },

  retry: {
    maxAttempts: 3,
    baseDelayMs: 500,
    maxDelayMs: 10 * 1000,
    jitter: true,
  },

  rateLimits: {
    openai: { requestsPerMinute: 60, maxInFlight: 4 },
    anthropic: { requestsPerMinute: 60, maxInFlight: 4 },
    github: { requestsPerMinute: 60, maxInFlight: 2 },
    supabase: { requestsPerMinute: 120, maxInFlight: 6 },
  },
};
