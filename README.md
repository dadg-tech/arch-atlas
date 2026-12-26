# DADG Arch Atlas

Fast, local architecture & task chronicle explorer built on [LikeC4](https://likec4.dev) DSL. Pre-layouts C4 topology and dynamic flow views at build time, links them to real Git/PR history, and serves a lightweight static UI on `127.0.0.1:5199` (standalone or embedded in T3 Code Glasshouse).

## Quick Install

Requires `git` and [`bun`](https://bun.sh).

```bash
curl -fsSL https://raw.githubusercontent.com/dadg-tech/arch-atlas/main/install.sh | bash
```

Start the local server right away (or pass `--start` to the installer):

```bash
arch-atlas start
arch-atlas open
```

The installer is idempotent — re-running it updates the repo, rebuilds the static UI, and refreshes links without touching your local `projects/`.

## What Gets Installed & Where

| Path | What it is |
| --- | --- |
| `~/arch-atlas/` | Cloned repository, dependencies, static UI (`dist-ui/`), pre-layouted data (`dist-data/`), and your local `projects/<slug>/` models |
| `~/.local/bin/arch-atlas` | Symlink to `~/arch-atlas/bin/arch-atlas` (operator CLI) |
| `~/.agents/skills/atlas-explainer` | Symlink to `~/arch-atlas/skills/atlas-explainer` (read-only AI architecture explainer skill) |
| `~/.cache/arch-atlas/` | Runtime state created on `arch-atlas start` (`server.pid`, `server.log`) |
| `http://127.0.0.1:5199/` | Loopback-only Bun static server (`X-Atlas-Server: dadg-arch-atlas`) |

Optional installer overrides: `ARCH_ATLAS_DIR`, `ARCH_ATLAS_BIN_DIR`, `ARCH_ATLAS_SKILLS_DIR`, `ARCH_ATLAS_START=1`.  
Optional runtime overrides: `ARCH_ATLAS_PORT` (default `5199`), `ARCH_ATLAS_DIR`, `ARCH_ATLAS_CACHE_DIR`.

**Uninstall:**

```bash
arch-atlas stop
rm -rf ~/arch-atlas ~/.cache/arch-atlas ~/.local/bin/arch-atlas ~/.agents/skills/atlas-explainer
```

## CLI Commands

| Command | Action |
| --- | --- |
| `arch-atlas start [--port 5199] [--refresh]` | Start the local server idempotently (`--refresh` rebuilds data + UI) |
| `arch-atlas stop` | Stop the atlas server (leaves unrelated processes on the port untouched) |
| `arch-atlas status` | Show running state, URL, PID, log path, and indexed projects |
| `arch-atlas index [slug]` | Refresh git history + pre-layouted LikeC4 views into `dist-data/` |
| `arch-atlas validate` | Run `likec4 validate --layout` across all `.c4` models |
| `arch-atlas open [slug]` | Start if needed and open `http://127.0.0.1:5199/project/<slug>/view/index/` |

## Adding a Project

1. Create `~/arch-atlas/projects/<slug>/` (lowercase `a-z0-9_-`) with:
   - `atlas.json` — repo metadata (`slug`, `title`, `repoPath`, `defaultBranch`, optional `cbmProject`, `kbProject`).
   - `likec4.config.json` — `{ "name": "<slug>", "title": "...", "include": { "paths": ["../../shared"] } }`.
   - `model.c4`, `views-topology.c4`, `views-flows.c4` — C4 elements (reusing `shared/spec.c4`), static views (`index` as entry view), and `dynamic view` flows. Add `watched_paths` in node `metadata` to map Git commits/PRs to nodes.
   - Keep the `index` view to **5–9 C4 Context/Container leaf nodes** and set `navigateTo` on overview nodes to drill into deeper views; the build warns when `index` exceeds 9 leaf nodes.
   - `chronicle/stories/*.md` *(optional)* — human task/PR stories explaining *why* decisions were made.
2. Build and open:

```bash
arch-atlas validate
arch-atlas index <slug>
arch-atlas open <slug>
```

## For AI Agents

If you are an AI coding agent asked to install or set up Arch Atlas for a user:

1. **Install in one non-interactive command** (idempotent; checks `git` and `bun`, clones to `~/arch-atlas`, builds static assets, links CLI to `~/.local/bin/arch-atlas`, and installs the `atlas-explainer` skill to `~/.agents/skills/atlas-explainer`):
   ```bash
   curl -fsSL https://raw.githubusercontent.com/dadg-tech/arch-atlas/main/install.sh | bash -s -- --start
   ```
   - Override paths with `ARCH_ATLAS_DIR`, `ARCH_ATLAS_BIN_DIR`, or `ARCH_ATLAS_SKILLS_DIR` if the environment uses custom locations.
   - If `~/.local/bin` is not in `PATH`, invoke `~/.local/bin/arch-atlas` directly.
2. **Verify health**:
   ```bash
   arch-atlas status
   curl -sf http://127.0.0.1:5199/health
   ```
3. **Onboard a repository `<slug>`**:
   - Create `~/arch-atlas/projects/<slug>/{atlas.json,likec4.config.json,model.c4,views-topology.c4,views-flows.c4}` and optional `chronicle/stories/*.md`.
   - Keep the `index` view to **5–9 C4 Context/Container leaf nodes** and use `navigateTo` drilldowns from overview nodes to deeper views instead of placing the whole system on the entry map.
   - Populate `watched_paths` in node `metadata` so `scripts/index-git.mjs` maps commits/PRs and drift to each node automatically.
   - Run `arch-atlas validate && arch-atlas index <slug>` and confirm `http://127.0.0.1:5199/project/<slug>/view/index/` returns HTTP 200.
4. **Explaining architecture**: use the installed `atlas-explainer` skill (`~/.agents/skills/atlas-explainer/SKILL.md`) — it is strictly read-only and verifies map claims against live `git` and code.

## T3 Code Glasshouse Integration

- Glasshouse embeds `http://127.0.0.1:5199/project/<slug>/view/index/` in its **Atlas** panel and communicates over a loopback-verified `arch-atlas:v1` `postMessage` bridge (`atlas:ready`, `atlas:selection`, `atlas:ask`, `host:navigate`, `host:ping`).
- Clicking **Ask Agent** sends node/task pointers to an isolated read-only `atlas-<slug>` thread powered by `atlas-explainer`.

## License

[MIT](./LICENSE)

## Preview path rule migration

Run `bun scripts/index-git.mjs --preview-paths <slug>` to compare tracked files at HEAD.
The preview lists changed assignments, uncovered paths, overlaps and directory suggestions.
It writes no index. A legacy rule like `src` matches a directory prefix.
Use `src/` for that meaning under v1.

Set `"pathRules": "v1"` in atlas.json after reviewing the preview.
Without this field the index keeps legacy matching.
The index coverage summary counts unique files in indexed commits, which can include removed paths.

## Contract impact

Run bun scripts/contracts.mjs consumers.json changes.json model.json --public.
Omit changes and model for a flat list. Use api, method, path, service, owner, kb_ref, source and kind
(manual, import or test) per consumer. Only explicit public visibility is exported in public mode.
The optional model supplies slug, nodes keyed by ID and normalized results. Pact and Buf envelopes
use pact-result/v1 and buf-result/v1 with api, providerVersion, service, consumerVersion and environment.
Pact requires a boolean success. Buf requires complete and a breaking array and reports schema status only.

Run bun scripts/contracts.mjs --dependencies dependencies.json known.json on dependency-cruiser JSON.
Known edges use from and to paths. Suggested imports need confirmation before joining the registry.
