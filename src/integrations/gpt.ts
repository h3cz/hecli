import OpenAI from 'openai';
import { getConfig } from '../utils/config';

let openaiClient: OpenAI | null = null;

export const getOpenAiClient = (): OpenAI => {
  if (openaiClient) return openaiClient;

  const config = getConfig();
  const apiKey = config.get('openaiApiKey') || process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error('OpenAI API key not configured. Run: hecz init');
  }

  openaiClient = new OpenAI({ apiKey });
  return openaiClient;
};
