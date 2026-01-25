export interface Tool {
  name: string;
  description?: string;
  /** JSON Schema object (as provided by MCP servers). */
  inputSchema?: unknown;
}

export interface Resource {
  uri: string;
  name?: string;
  description?: string;
  mimeType?: string;
}
