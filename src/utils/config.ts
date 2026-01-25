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
    },
  });

  return configInstance;
};

export const setConfigValue = (key: keyof HeczConfig, value: string): void => {
  const config = getConfig();
  config.set(key, value);
};

export const getConfigValue = (key: keyof HeczConfig): string | undefined => {
  const config = getConfig();
  return config.get(key);
};

export const clearConfig = (): void => {
  const config = getConfig();
  config.clear();
};
