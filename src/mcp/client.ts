import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';

import type { McpConfig, McpServer } from './config';
import type { Resource, Tool } from './types';

type JsonRpcId = number;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: JsonRpcId;
  method: string;
  params?: unknown;
}

interface JsonRpcSuccess {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: unknown;
}

interface JsonRpcError {
  jsonrpc: '2.0';
  id: JsonRpcId;
  error: { code: number; message: string; data?: unknown };
}

type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
};

export interface McpConnection {
  name: string;
  server: McpServer;
  process: ChildProcessWithoutNullStreams;
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
  close(): void;
}

/**
 * MCP uses JSON-RPC 2.0 over stdio with LSP-like framing (Content-Length headers).
 *
 * We implement a minimal decoder/encoder.
 */
class LspMessageCodec {
  private buffer = Buffer.alloc(0);

  push(chunk: Buffer): Array<unknown> {
    this.buffer = Buffer.concat([this.buffer, chunk]);

    const messages: Array<unknown> = [];

    for (;;) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;

      const headerRaw = this.buffer.slice(0, headerEnd).toString('utf-8');
      const m = headerRaw.match(/content-length\s*:\s*(\d+)/i);
      if (!m) {
        // Fallback: newline-delimited JSON (some unofficial servers).
        const text = this.buffer.toString('utf-8');
        const lines = text.split(/\r?\n/).filter(Boolean);
        this.buffer = Buffer.alloc(0);
        for (const line of lines) {
          try {
            messages.push(JSON.parse(line));
          } catch {
            // ignore
          }
        }
        break;
      }

      const contentLength = Number(m[1]);
      const start = headerEnd + 4;
      const end = start + contentLength;
      if (this.buffer.length < end) break;

      const payload = this.buffer.slice(start, end).toString('utf-8');
      this.buffer = this.buffer.slice(end);

      try {
        messages.push(JSON.parse(payload));
      } catch {
        // ignore parse errors
      }
    }

    return messages;
  }

  encode(obj: unknown): Buffer {
    const json = JSON.stringify(obj);
    const len = Buffer.byteLength(json, 'utf-8');
    const header = `Content-Length: ${len}\r\n\r\n`;
    return Buffer.concat([Buffer.from(header, 'utf-8'), Buffer.from(json, 'utf-8')]);
  }
}

class StdioMcpConnection implements McpConnection {
  readonly name: string;
  readonly server: McpServer;
  readonly process: ChildProcessWithoutNullStreams;

  private idCounter = 1;
  private readonly pending = new Map<JsonRpcId, Pending>();
  private readonly codec = new LspMessageCodec();

  constructor(params: { name: string; server: McpServer; process: ChildProcessWithoutNullStreams }) {
    this.name = params.name;
    this.server = params.server;
    this.process = params.process;

    this.process.stdout.on('data', (chunk: Buffer) => {
      for (const msg of this.codec.push(chunk)) {
        this.onMessage(msg);
      }
    });

    this.process.stderr.on('data', () => {
      // Keep stderr silent here; callers can attach their own listeners if needed.
    });

    this.process.on('exit', (code, signal) => {
      const err = new Error(
        `MCP server "${this.name}" exited (code=${code ?? 'null'} signal=${signal ?? 'null'})`
      );
      for (const [id, p] of this.pending.entries()) {
        this.pending.delete(id);
        p.reject(err);
      }
    });
  }

  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    const id = this.idCounter++;
    const req: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      ...(params === undefined ? {} : { params }),
    };

    const buf = this.codec.encode(req);

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
      });

      this.process.stdin.write(buf, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  close(): void {
    try {
      this.process.kill();
    } catch {
      // ignore
    }
  }

  private onMessage(msg: unknown): void {
    if (!msg || typeof msg !== 'object') return;

    const asResp = msg as Partial<JsonRpcResponse>;
    const id = asResp.id;
    if (typeof id !== 'number') return;

    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);

    if ('error' in asResp && (asResp as any).error) {
      const message = String((asResp as any).error?.message ?? 'MCP error');
      p.reject(new Error(message));
      return;
    }

    p.resolve((asResp as any).result);
  }
}

export class McpClient {
  private readonly config: McpConfig;
  private readonly connections = new Map<string, McpConnection>();

  constructor(config: McpConfig) {
    this.config = config;
  }

  async connect(server: McpServer): Promise<McpConnection> {
    const existing = this.connections.get(server.name);
    if (existing) return existing;

    // If args are provided, use non-shell spawn. Otherwise use shell for full-string commands.
    const useShell = !server.args || server.args.length === 0;
    const child = spawn(server.command, server.args ?? [], {
      shell: useShell,
      stdio: 'pipe',
      env: {
        ...process.env,
        ...(server.env ?? {}),
      },
    });

    const conn = new StdioMcpConnection({ name: server.name, server, process: child });

    // Best-effort initialize handshake (servers may ignore or require it).
    try {
      await conn.request('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'hecli', version: '1.0.0' },
        capabilities: {},
      });
      await conn.request('initialized');
    } catch {
      // ignore
    }

    this.connections.set(server.name, conn);
    return conn;
  }

  disconnect(name: string): void {
    const conn = this.connections.get(name);
    if (!conn) return;
    conn.close();
    this.connections.delete(name);
  }

  private getConnection(name: string): McpConnection {
    const conn = this.connections.get(name);
    if (!conn) throw new Error(`Not connected to MCP server: ${name}`);
    return conn;
  }

  async listTools(server: string): Promise<Tool[]> {
    const conn = this.getConnection(server);
    const res = await conn.request<{ tools?: Tool[] }>('tools/list');
    return Array.isArray(res?.tools) ? res.tools : [];
  }

  async callTool(server: string, tool: string, args: unknown): Promise<unknown> {
    const conn = this.getConnection(server);
    return conn.request('tools/call', { name: tool, arguments: args });
  }

  async listResources(server: string): Promise<Resource[]> {
    const conn = this.getConnection(server);
    const res = await conn.request<{ resources?: Resource[] }>('resources/list');
    return Array.isArray(res?.resources) ? res.resources : [];
  }

  async readResource(server: string, uri: string): Promise<unknown> {
    const conn = this.getConnection(server);
    return conn.request('resources/read', { uri });
  }
}
