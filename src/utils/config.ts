import Conf from 'conf';

interface HeczConfig {
  supabaseUrl?: string;
  supabaseKey?: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  githubToken?: string;
  defaultProject?: string;
  currentTimerEntryId?: string;
  currentTimerTaskId?: string;
  currentTimerStartedAt?: string;
  /** First-run welcome gate. */
  hasSeenWelcome?: string;
  /** Last CLI version seen by this user (used for “what’s new” messaging). */
  lastSeenVersion?: string;
  /** Plugin names disabled by the user (persisted locally). */
  disabledPlugins?: string[];
}

let configInstance: Conf<HeczConfig> | null = null;

export const getConfig = (): Conf<HeczConfig> => {
  if (configInstance) return configInstance;

  configInstance = new Conf<HeczConfig>({
    projectName: 'hecz-cli',
    schema: {
      supabaseUrl: { type: 'string' },
      supabaseKey: { type: 'string' },
      openaiApiKey: { type: 'string' },
      anthropicApiKey: { type: 'string' },
      githubToken: { type: 'string' },
      defaultProject: { type: 'string' },
      currentTimerEntryId: { type: 'string' },
      currentTimerTaskId: { type: 'string' },
      currentTimerStartedAt: { type: 'string' },
      hasSeenWelcome: { type: 'string' },
      lastSeenVersion: { type: 'string' },
      disabledPlugins: { type: 'array', items: { type: 'string' } },
    },
  });

  return configInstance;
};

export const setConfigValue = <K extends keyof HeczConfig>(key: K, value: HeczConfig[K]): void => {
  const config = getConfig();
  config.set(key, value);
};

export const getConfigValue = <K extends keyof HeczConfig>(key: K): HeczConfig[K] | undefined => {
  const config = getConfig();
  return config.get(key);
};

export const clearConfig = (): void => {
  const config = getConfig();
  config.clear();
};
