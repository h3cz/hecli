/**
 * Plugin Agent metadata.
 *
 * NOTE: This is separate from the core runtime `Agent` interface in `src/types`,
 * which represents executable agents.
 */
export interface Agent {
  name: string;
  description: string;
  systemPrompt: string;
  /** Keywords that can auto-invoke this agent. */
  triggers?: string[];
  /** Preferred model identifier (provider-specific). */
  model?: string;
}
