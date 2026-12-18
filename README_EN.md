![xh-draftboard canvas screenshot: a teaching canvas about engineering writing, with 4 vector blueprints, 6 cards and 4 labelled edges](assets/canvas-teaching.jpg)

# XH Draftboard · xh-draftboard

*Local-first thinking canvas for AI agents — JSON Canvas 1.0, Obsidian-compatible, permissioned MCP writes.*

**A thinking canvas for local AI agents: the file stays in your own folder, and the AI has to ask permission before it writes.**

[中文](README.md) · [English](README_EN.md)

[![CI](https://github.com/Dragon-01-you/xh-draftboard/actions/workflows/ci.yml/badge.svg)](https://github.com/Dragon-01-you/xh-draftboard/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-20%2B-brightgreen.svg)](#requirements)
[![Version](https://img.shields.io/badge/version-1.2.0-blue.svg)](mcp-canvas-app/package.json)
[![Stars](https://img.shields.io/github/stars/Dragon-01-you/xh-draftboard?style=social)](https://github.com/Dragon-01-you/xh-draftboard)

---

## What is this

An infinite thinking canvas that lives in a plain local folder and sits next to any MCP-capable AI agent (Antigravity, Claude Code, Cursor, …).

- **Open files**: standard JSON Canvas 1.0 `.canvas` files (Obsidian opens them natively). Style and approval metadata lives in a sibling `.canvas.meta.json`.
- **Bounded AI writes**: the local MCP server is the single writer — three permission modes (open / smart protect / step intercept), node locking, pre-write approval, and mtime conflict refusal.
- **Teaching method lives in cards**: `DEFAULT-AGENT-PLAYBOOK.md` is a thin harness; `test-vault/skills/*.card.md` are method cards with a `trigger`. Swap cards, not code.

### Questions it answers

| # | Question | Answer |
|:---:|---|---|
| 1 | Can a local AI edit my canvas directly? | Yes, through three permission modes, node locking and pre-write approval (`mcp-canvas-app/server.mjs`) |
| 2 | Where is my data, and am I locked in? | Plain `.canvas` files in a local folder — open them in Obsidian any time; export is just a folder copy |
| 3 | Do I have to change code to change the teaching method? | No. Edit `test-vault/skills/*.card.md` method cards |
| 4 | Does it only work with Antigravity? | Any MCP host can connect; the UI is a single `dist/app.html` (< 1 MiB, zero external links) |
| 5 | What if the AI messes up my canvas? | Pre-write approval + 30-step snapshot undo + conflict refusal that saves `.conflict.canvas` |

## Screenshots

| Day · teaching canvas | Night · same canvas |
|---|---|
| ![day teaching canvas](assets/canvas-teaching.jpg) | ![night teaching canvas](assets/canvas-night.jpg) |

![mixed canvas: text cards, image card, long-text card, group frame, decision card](assets/canvas-lab.jpg)

Real screenshots from `test-vault/05-工程思维写作.canvas` and the mixed test canvas.

## Quick start

### Requirements

| Dependency | Version | Notes |
|---|---|---|
| Node.js | ≥ 20 | Runs the local MCP server and build script |
| npm | ≥ 10 | Installs dependencies (`npm ci`) |
| An MCP host | — | Antigravity (`aux_pane`), Claude Code, Cursor, … |

### Three steps

```bash
# 1. Install and run the 75 smoke assertions
cd mcp-canvas-app
npm ci
npm test

# 2. Start the local MCP server (single writer for the canvas)
node server.mjs --root ../test-vault

# 3. Rebuild the single-file canvas (optional; dist/app.html ≈ 868 KiB, zero external links)
npm run build
```

Register the MCP server in your host (use absolute paths):

```json
{
  "mcpServers": {
    "xh-draftboard": {
      "command": "node",
      "args": [
        "/absolute/path/to/xh-draftboard/mcp-canvas-app/server.mjs",
        "--root", "/absolute/path/to/your-vault"
      ]
    }
  }
}
```

`--root` points at your canvas folder; without it, the repo's `test-vault/` is used. You can also open `mcp-canvas-app/dist/app.html` in a browser for a read-only standalone preview.

## How it works

```mermaid
flowchart LR
    H["MCP host<br/>Antigravity / Claude Code"] <--> S["Local MCP server server.mjs<br/>single writer · permissions · conflict check"]
    S <--> C["xxx.canvas<br/>standard JSON Canvas 1.0"]
    S <--> M["xxx.canvas.meta.json<br/>style · permission mode · approvals"]
    S --> A["dist/app.html<br/>single-file UI (React + @xyflow/react)"]
    C -. "opens natively" .-> O["Obsidian"]
```

| Layer | Role | File |
|---|---|---|
| Software | Physical safety and open parts only; no teaching steps hard-coded | `mcp-canvas-app/` |
| Thin harness | Pre-session check, keyword matching, ambiguity routing, model boundaries | `DEFAULT-AGENT-PLAYBOOK.md` |
| Method cards | Each has a `trigger` and "problem / how / boundary" | `test-vault/skills/*.card.md` |

**Three write-permission modes** (switchable from the top pill):

| Mode | Hand-written / locked nodes | Edit, move, delete old cards | Add to empty space |
|---|---|---|---|
| Open | Allowed, undoable | Written directly | Written directly |
| Smart protect (default) | Untouchable | Preview & approve first | Allowed, undoable |
| Step intercept | Untouchable | Confirm every step | Confirm every step |

## Comparison

| Capability | xh-draftboard | Obsidian Canvas | Heptabase | Miro |
|---|:---:|:---:|:---:|:---:|
| Local folder / open format | ✅ JSON Canvas 1.0 | ✅ | ❌ cloud | ❌ cloud |
| AI reads/writes the same canvas via MCP | ✅ | ❌ no official API | ⚠️ cloud AI | ⚠️ AI, no write permission |
| AI write approval / node locking | ✅ three modes | ❌ | ❌ | ❌ |
| Replaceable method cards | ✅ | ❌ | ❌ | ❌ |
| Real-time collaboration | ❌ | ❌ | ⚠️ | ✅ |
| Mobile / cloud sync | ❌ | ⚠️ | ✅ | ✅ |
| Maturity | 🚧 v1.x, in development | ✅ years | ✅ | ✅ |

## Real example

`test-vault/05-工程思维写作.canvas` is a full teaching canvas that rewrites "I think…" into "a choice under constraints".

The canvas file is plain JSON Canvas 1.0 (excerpt):

```json
{
  "nodes": [
    { "id": "b_overview", "type": "text", "x": 36, "y": 36, "width": 864, "height": 298,
      "text": "<svg viewBox=\"0 0 1040 360\" ...>" }
  ],
  "edges": [
    { "id": "e_overview_case", "fromNode": "b_overview", "fromSide": "bottom",
      "toNode": "b_case", "toSide": "top", "toEnd": "arrow", "label": "拿一个真实选择来量" }
  ]
}
```

- 4 inline SVG blueprints + 6 cards + 4 labelled edges + 1 group frame;
- 11 nodes, 1 decision card, 1 long-text card with a 363-character sample (double-click to open the sheet);
- 0 hard-coded white rectangles in night mode;
- 4 default method cards in `test-vault/skills/`.

## FAQ

<details>
<summary>How does it relate to Obsidian?</summary>

The canvas is standard JSON Canvas 1.0 — Obsidian can open, drag and save it. Extended styles live in the sibling `.canvas.meta.json`, so saving from Obsidian does not drop them.
</details>

<details>
<summary>Will the AI really change my stuff?</summary>

Default "smart protect": hand-written content and locked nodes are untouchable; editing, moving or deleting old cards needs preview approval; additions to empty space are allowed and undoable. Every write carries `expectedMtimeMs`; if the file changed elsewhere the write is refused and saved as `.conflict.canvas`.
</details>

<details>
<summary>Where is the data?</summary>

In the folder you pass as `--root`: `xxx.canvas` + `xxx.canvas.meta.json`. No account, no cloud database; the MCP server runs over stdio on your machine.
</details>

<details>
<summary>Is it usable today?</summary>

In development (v1.2.0). The core path works: MCP reads/writes, three permission modes, dual-track storage, method cards, knowledge-card closeout and rollback, 75 assertions. See the roadmap for what is left.
</details>

## Roadmap

- [x] Local MCP server + dual-track storage (`.canvas` + `.canvas.meta.json`)
- [x] Three permission modes / node locking / pre-write approval / conflict refusal
- [x] React + `@xyflow/react` canvas, single file < 1 MiB, zero external links
- [x] Method cards: `DEFAULT-AGENT-PLAYBOOK.md` + 4 default cards
- [x] Knowledge-card library, closeout, 30-step snapshot & rollback
- [x] Teaching canvas: engineering writing
- [x] CI: Node 20 / 22 matrix + 75 smoke assertions
- [ ] Full-text reader for large files
- [ ] Group frames as real containers
- [ ] Semantic zoom for blueprint nodes
- [ ] Freehand brush / ink layer
- [ ] Palette swap (Flexoki mapping)
- [ ] English UI
- [ ] V2: sub-canvas navigation
- [ ] One-step install (npm / single-file download)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Run `npm test` inside `mcp-canvas-app/` before opening a PR (75 assertions, all in temp dirs, never touches `test-vault/`).

## Known limitations

- No real-time collaboration, cloud sync or mobile app;
- Requires Node 20+ and the command line;
- The interactive UI has only been verified in Antigravity's `aux_pane`;
- UI text is Chinese only;
- v1.x: APIs and file details may still change.

## Docs

- [Positioning (POSITIONING.md, Chinese)](POSITIONING.md)
- [Message architecture (MESSAGE.md, Chinese)](MESSAGE.md)
- [Internal master design (original README, Chinese)](docs/design/MASTER-DESIGN.md)
- [ADRs](docs/adr/) · [Glossary](GLOSSARY.md) · [Agent playbook](DEFAULT-AGENT-PLAYBOOK.md)
- [Machine entry point (llms.txt)](llms.txt)

## License

[MIT](LICENSE) © 2026 Dragon-01-you
