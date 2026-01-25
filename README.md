# hecli

```text
 _               _ _
| |__   ___  ___| (_)
| '_ \ / _ \/ __| | |
| | | |  __/ (__| | |
|_| |_|\___|\___|_|_|
```

A powerful parallel AI orchestration CLI.

`hecli` is designed to run multiple AI agents concurrently, coordinate task dependency graphs (DAGs), and provide a typed event bus for plugins, telemetry, and UI layers.

---

## Installation

Requirements:
- Node.js >= 18

Install globally:

```bash
npm i -g hecli
```

Or locally:

```bash
npm i hecli
```

---

## Quick start

```bash
# Show help
hecli --help

# Work a task (edge-orchestrated)
hecli work TASK-42
```

---

## Commands

The CLI is built on `commander`. Run any command with `--help`:

```bash
hecli --help
hecli work --help
```

Current commands include (subject to change):
- `task`
- `work`
- `validate`
- `status`
- `budget`
- `assign`
- `init`
- `list`
- `analytics`
- `deploy`
- `config`
- `sync`
- `pr`
- `time`

---

## Configuration

### Defaults

Core runtime defaults live in `src/config/defaults.ts`:
- `maxConcurrentAgents` (default: 4)
- timeout settings
- retry policies
- provider rate limits

### Planned: config file support

`hecli` is designed to support a project-level config file:

- `.hecli.json` (or `hecli.config.json`)
- optional per-repo overrides

Example (future):

```json
{
  "maxConcurrentAgents": 8,
  "timeouts": { "taskMs": 600000, "agentIdleMs": 600000, "sessionMs": 7200000 }
}
```

### Planned: environment variable overrides

Recommended pattern (future):
- `HECLI_MAX_CONCURRENT_AGENTS=8`
- `HECLI_TIMEOUT_TASK_MS=600000`

---

## Architecture overview

### 1) Core concepts

- **Task graph (DAG):** tasks can declare `dependsOn` to form a dependency graph.
- **Agents:** workers that execute tasks. Agents can be built-in, system, or plugin-provided.
- **Sessions:** orchestration runs occur within a session state machine (`new` → `running` → `stopped`).
- **Typed event bus:** `src/events/emitter.ts` provides a dependency-free typed emitter.

### 2) Event-driven core

A single typed emitter enables:
- CLI progress output
- log/telemetry sinks
- plugin hooks
- future TUI/GUI layers

Events include:
- `task.start`, `task.complete`, `task.progress`
- `agent.idle`, `agent.busy`, `agent.error`
- `session.start`, `session.stop`, `session.failed`

### 3) Plugins (future-proofing)

The event emitter supports `use(plugin)` so third parties can:
- register custom agents
- observe and persist events
- implement custom routing/scheduling

Planned plugin loading mechanisms:
- explicit `hecli plugin add <pkg>`
- config-based discovery
- Node ESM/CJS compatible entrypoints

---

## Architecture considerations / roadmap

- **Plugin system for custom agents**
  - Define a stable plugin API surface (events + agent registry)
  - Version the plugin API and validate compatibility

- **Config file support (`.hecli.json`)**
  - Merge order: defaults → config file → env → CLI flags
  - Validate with a JSON schema (or Zod if we adopt it)

- **Environment variable overrides**
  - Support `HECLI_*` variables with clear documentation

- **Graceful shutdown**
  - Handle SIGINT/SIGTERM
  - Drain tasks / cancel in-flight work via `AbortController`
  - Flush event sinks/plugins

- **Memory management for long sessions**
  - Avoid keeping full transcripts in memory
  - Stream logs/events to disk
  - Cap in-memory event history (ring buffer)
  - Prefer iterators/streams for large outputs

---

## Contributing

1. Fork and clone
2. Install deps
3. Build

```bash
npm install
npm run build
```

Guidelines:
- keep types in `src/types` dependency-free
- keep the event emitter small and stable
- prefer explicit interfaces over `any`

---

## License

MIT
