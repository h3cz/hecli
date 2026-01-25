# hecli

```text
 _               _ _
| |__   ___  ___| (_)
| '_ \ / _ \/ __| | |
| | | |  __/ (__| | |
|_| |_|\___|\___|_|_|
```

AI-powered parallel agent orchestration CLI — plus git workflow helpers.

---

## Installation

Requirements:
- Node.js >= 18
- Git (for git workflow commands)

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

# First-time setup (keys / providers)
hecli init

# Work a task (edge-orchestrated)
hecli work TASK-42
```

---

## Commands (with examples)

### Git workflow

#### `hecli commit`

Smart commit with conventional-commit message generation.

```bash
hecli commit              # AI-generated commit message
hecli commit -m "message" # Use provided message
hecli commit --amend      # Amend last commit
```

Notes:
- If nothing is staged, it can offer to `git add -A`
- Learns from recent commit subject style via `git log`

#### `hecli ship-pr`

Commit + push + create a GitHub Pull Request (and open it).

```bash
hecli ship-pr
hecli ship-pr --draft
hecli ship-pr -m "feat: add onboarding"
```

Requires:
- `GITHUB_TOKEN` or `hecli init` → GitHub Token

#### `hecli clean-branches`

Remove merged / gone local branches.

```bash
hecli clean-branches
hecli clean-branches --yes
```

---

### AI / orchestration

```bash
hecli task ...
hecli work TASK-42
hecli validate ...
hecli parallel ...
hecli spawn ...
hecli sessions ...
hecli dashboard
```

### EZ (fast helpers)

The `ez` binary is included.

```bash
ez explain
ez review
ez fix
ez ship
```

### Config

```bash
hecli init
hecli config get
hecli config set <key> <value>
hecli keys
```

---

## Plugin development guide

hecli supports a simple local plugin directory (default: `~/.hecli/plugins`).

### Create a plugin scaffold

```bash
hecli plugin create my-plugin
```

This creates:
- `~/.hecli/plugins/my-plugin/.hecli-plugin/plugin.json`
- `~/.hecli/plugins/my-plugin/commands/`
- `~/.hecli/plugins/my-plugin/agents/`
- `~/.hecli/plugins/my-plugin/hooks/`

### List / enable / disable plugins

```bash
hecli plugin list
hecli plugin enable my-plugin
hecli plugin disable my-plugin
```

### Install a plugin from a local path

```bash
hecli plugin install ../path/to/plugin
```

---

## Screenshots / GIFs

TODO: add screenshots/GIFs showing:
- first-run welcome
- `hecli ship-pr` creating + opening a PR
- parallel agent dashboard

---

## Contributing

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
