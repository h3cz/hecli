import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

export interface Memory {
  key: string;
  value: any;
  context?: string; // project, global, session
  createdAt: Date;
  accessedAt: Date;
  importance: number; // 0-1
}

interface PersistedMemory {
  key: string;
  value: any;
  context?: string;
  createdAt: string;
  accessedAt: string;
  importance: number;
}

interface PersistedEmbedding {
  key: string;
  context?: string;
  tokens: Record<string, number>;
}

const ensureDir = (dir: string) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
};

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

const safeJsonParse = <T>(raw: string): T | null => {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

const tokenize = (text: string): Record<string, number> => {
  const out: Record<string, number> = {};
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9_]+/g)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && t.length <= 40);

  for (const t of tokens) out[t] = (out[t] ?? 0) + 1;
  return out;
};

const cosineSim = (a: Record<string, number>, b: Record<string, number>): number => {
  let dot = 0;
  let a2 = 0;
  let b2 = 0;

  for (const [k, v] of Object.entries(a)) {
    a2 += v * v;
    const bv = b[k];
    if (bv) dot += v * bv;
  }
  for (const v of Object.values(b)) b2 += v * v;

  if (a2 === 0 || b2 === 0) return 0;
  return dot / (Math.sqrt(a2) * Math.sqrt(b2));
};

const stableKey = (key: string, context?: string) => {
  const h = crypto.createHash('sha256');
  h.update(String(context ?? 'global'));
  h.update('::');
  h.update(key);
  return h.digest('hex').slice(0, 32);
};

export class MemoryStore {
  private readonly rootDir: string;
  private readonly memoriesDir: string;
  private readonly embeddingsDir: string;

  constructor(rootDir?: string) {
    this.rootDir = rootDir ?? path.join(os.homedir(), '.hecli', 'memory');
    this.memoriesDir = path.join(this.rootDir, 'items');
    this.embeddingsDir = path.join(this.rootDir, 'embeddings');

    ensureDir(this.memoriesDir);
    ensureDir(this.embeddingsDir);
  }

  private memoryPath(key: string, context?: string): string {
    return path.join(this.memoriesDir, `${stableKey(key, context)}.json`);
  }

  private embeddingPath(key: string, context?: string): string {
    return path.join(this.embeddingsDir, `${stableKey(key, context)}.json`);
  }

  private loadPersisted(key: string, context?: string): PersistedMemory | null {
    const p = this.memoryPath(key, context);
    if (!fs.existsSync(p)) return null;
    const raw = fs.readFileSync(p, 'utf-8');
    return safeJsonParse<PersistedMemory>(raw);
  }

  private toMemory(pm: PersistedMemory): Memory {
    return {
      key: pm.key,
      value: pm.value,
      context: pm.context,
      createdAt: new Date(pm.createdAt),
      accessedAt: new Date(pm.accessedAt),
      importance: pm.importance,
    };
  }

  private save(m: Memory): void {
    const pm: PersistedMemory = {
      key: m.key,
      value: m.value,
      context: m.context,
      createdAt: m.createdAt.toISOString(),
      accessedAt: m.accessedAt.toISOString(),
      importance: clamp01(m.importance),
    };

    fs.writeFileSync(this.memoryPath(m.key, m.context), JSON.stringify(pm, null, 2) + '\n', 'utf-8');

    const textForEmbedding = `${m.key}\n${typeof m.value === 'string' ? m.value : JSON.stringify(m.value)}`;
    const emb: PersistedEmbedding = { key: m.key, context: m.context, tokens: tokenize(textForEmbedding) };
    fs.writeFileSync(this.embeddingPath(m.key, m.context), JSON.stringify(emb, null, 2) + '\n', 'utf-8');
  }

  remember(key: string, value: any, context?: string): void {
    const existing = this.loadPersisted(key, context);
    const now = new Date();

    const m: Memory = existing
      ? {
          ...this.toMemory(existing),
          value,
          accessedAt: now,
          // bump importance slightly on update
          importance: clamp01((existing.importance ?? 0.5) + 0.1),
        }
      : {
          key,
          value,
          context,
          createdAt: now,
          accessedAt: now,
          importance: 0.6,
        };

    this.save(m);
  }

  recall(key: string, context?: string): any {
    const existing = this.loadPersisted(key, context);
    if (!existing) return undefined;
    const m = this.toMemory(existing);
    m.accessedAt = new Date();
    // bump importance on recall
    m.importance = clamp01(m.importance + 0.05);
    this.save(m);
    return m.value;
  }

  forget(key: string, context?: string): void {
    const mp = this.memoryPath(key, context);
    const ep = this.embeddingPath(key, context);
    if (fs.existsSync(mp)) fs.unlinkSync(mp);
    if (fs.existsSync(ep)) fs.unlinkSync(ep);
  }

  listAll(): Memory[] {
    const out: Memory[] = [];
    const files = fs.existsSync(this.memoriesDir) ? fs.readdirSync(this.memoriesDir) : [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const raw = fs.readFileSync(path.join(this.memoriesDir, f), 'utf-8');
      const pm = safeJsonParse<PersistedMemory>(raw);
      if (!pm) continue;
      out.push(this.toMemory(pm));
    }

    out.sort((a, b) => b.importance - a.importance || b.accessedAt.getTime() - a.accessedAt.getTime());
    return out;
  }

  search(query: string): Memory[] {
    const qTokens = tokenize(query);

    // Use embeddings if available; otherwise fall back to string match.
    const embFiles = fs.existsSync(this.embeddingsDir) ? fs.readdirSync(this.embeddingsDir) : [];
    const scores: Array<{ mem: Memory; score: number }> = [];

    for (const f of embFiles) {
      if (!f.endsWith('.json')) continue;
      const embRaw = fs.readFileSync(path.join(this.embeddingsDir, f), 'utf-8');
      const emb = safeJsonParse<PersistedEmbedding>(embRaw);
      if (!emb) continue;

      const pm = this.loadPersisted(emb.key, emb.context);
      if (!pm) continue;

      const mem = this.toMemory(pm);
      const score = cosineSim(qTokens, emb.tokens) * 0.75 + mem.importance * 0.25;
      scores.push({ mem, score });
    }

    scores.sort((a, b) => b.score - a.score);
    return scores.slice(0, 10).map((s) => s.mem);
  }

  summarize(): string {
    const all = this.listAll();
    if (!all.length) return 'No memories stored.';

    const top = all.slice(0, 15);
    const lines = top.map((m) => {
      const val = typeof m.value === 'string' ? m.value : JSON.stringify(m.value);
      const v = val.length > 180 ? val.slice(0, 180) + '…' : val;
      const ctx = m.context ? ` (${m.context})` : '';
      return `- ${m.key}${ctx}: ${v}`;
    });

    if (all.length > top.length) {
      lines.push(`- …and ${all.length - top.length} more.`);
    }

    return lines.join('\n');
  }

  prune(maxSize: number): void {
    const all = this.listAll();
    if (all.length <= maxSize) return;

    // Keep highest importance, then most recently accessed.
    const keep = all
      .slice()
      .sort((a, b) => b.importance - a.importance || b.accessedAt.getTime() - a.accessedAt.getTime())
      .slice(0, maxSize);

    const keepSet = new Set(keep.map((m) => stableKey(m.key, m.context)));

    const memFiles = fs.readdirSync(this.memoriesDir);
    for (const f of memFiles) {
      if (!f.endsWith('.json')) continue;
      const base = f.replace(/\.json$/i, '');
      if (!keepSet.has(base)) {
        try {
          fs.unlinkSync(path.join(this.memoriesDir, f));
        } catch {
          // ignore
        }
      }
    }

    const embFiles = fs.readdirSync(this.embeddingsDir);
    for (const f of embFiles) {
      if (!f.endsWith('.json')) continue;
      const base = f.replace(/\.json$/i, '');
      if (!keepSet.has(base)) {
        try {
          fs.unlinkSync(path.join(this.embeddingsDir, f));
        } catch {
          // ignore
        }
      }
    }
  }

  clear(): void {
    for (const dir of [this.memoriesDir, this.embeddingsDir]) {
      const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        try {
          fs.unlinkSync(path.join(dir, f));
        } catch {
          // ignore
        }
      }
    }
  }
}

export const defaultMemoryStore = (): MemoryStore => new MemoryStore();
