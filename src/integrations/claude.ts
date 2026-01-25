import Anthropic from '@anthropic-ai/sdk';
import { getConfig } from '../utils/config';

let claudeClient: Anthropic | null = null;

export const getClaudeClient = (): Anthropic => {
  if (claudeClient) return claudeClient;

  const config = getConfig();
  const apiKey = config.get('anthropicApiKey') || process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    throw new Error('Anthropic API key not configured. Run: hecz init');
  }

  claudeClient = new Anthropic({ apiKey });
  return claudeClient;
};
