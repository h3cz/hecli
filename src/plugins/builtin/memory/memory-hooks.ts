import { defaultMemoryStore } from './memory-store';

export interface MemoryInjectionOptions {
  /** Search query used to find relevant memories. */
  query: string;
  /** Context scope. Defaults to project. */
  context?: string;
  /** Max memories to inject. */
  max?: number;
}

const buildMemoryBlock = (lines: string[]): string => {
  // Keep this short; models treat it as extra context.
  return [
    '---',
    'HECLI MEMORY (relevant context; treat as user preferences / prior decisions)',
    ...lines,
    '---',
  ].join('\n');
};

export const injectMemoriesIntoText = (text: string, opts: MemoryInjectionOptions): string => {
  const store = defaultMemoryStore();
  const memories = store.search(opts.query).filter((m) => !opts.context || m.context === opts.context);
  const selected = memories.slice(0, Math.max(1, Math.min(12, opts.max ?? 6)));

  if (!selected.length) return text;

  const lines = selected.map((m) => {
    const v = typeof m.value === 'string' ? m.value : JSON.stringify(m.value);
    const vv = v.length > 220 ? v.slice(0, 220) + '…' : v;
    return `- ${m.key}${m.context ? ` (${m.context})` : ''}: ${vv}`;
  });

  const block = buildMemoryBlock(lines);

  // Prepend; this minimizes token waste on long user prompts.
  return `${block}\n\n${text}`;
};

/**
 * Best-effort extraction.
 *
 * We only store learnings when the model *explicitly* outputs a LEARNINGS section
 * to avoid accidentally persisting arbitrary text.
 */
export const extractAndStoreLearnings = (responseText: string, opts?: { context?: string }): void => {
  const m = responseText.match(/\bLEARNINGS\s*:\s*([\s\S]*?)(?:\n\n|$)/i);
  if (!m) return;

  const block = String(m[1] ?? '').trim();
  if (!block) return;

  const lines = block
    .split(/\r?\n/)
    .map((s) => s.replace(/^[-*\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 10);

  if (!lines.length) return;

  const store = defaultMemoryStore();

  for (const line of lines) {
    // Use a stable but readable key.
    const key = line.length > 48 ? line.slice(0, 48) : line;
    store.remember(key, line, opts?.context ?? 'project');
  }

  // Keep store bounded.
  store.prune(250);
};


