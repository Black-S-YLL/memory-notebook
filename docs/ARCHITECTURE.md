# Architecture

Memory Notebook is a small Windows desktop shell around a local Markdown memory
vault. It deliberately has no web server, no account system, no telemetry and
no external network requests.

## Runtime shape

```text
MemoryNotebook.exe
  ├─ WinForms host (src/App)
  │    ├─ HostConfig      environment and local-data paths
  │    ├─ HostForm        window, WebView2 setup, virtual host, message bridge
  │    └─ HostLog         local diagnostics
  └─ Core adapter (src/Core)
       ├─ MemoryStore     read vault, validate drafts, health check
       ├─ MemCli          isolated child process for scripts/mem.py
       └─ Frontmatter     small YAML-like frontmatter reader

wwwroot/
  index.html · styles.css · app.js
  native HTML/CSS/JS, no frontend framework and no CDN
```

The regular build compiles `MemoryNotebook.Core.dll` and `MemoryNotebook.exe`
and keeps the frontend in a sibling `wwwroot` directory.

The single-file build embeds the managed libraries, the native
`WebView2Loader.dll`, the icon and four static UI files into one executable.
On startup it extracts that small runtime into
`%LOCALAPPDATA%\MemoryNotebook\runtime\<content-hash>\` (or the data directory
selected by `MEMORY_NOTEBOOK_DATA_DIR`) after checking a content hash. The
same folder holds WebView2 user data and logs. Nothing is extracted into the
memory vault.

## View and write path

- **Reading**: `MemoryStore` scans `memory/**/*.md`, parses frontmatter and
  returns DTOs. The UI filters and searches only this in-memory snapshot.
  No Markdown file is opened for writing by the host. Health runs read-only
  `mem.py verify`.
- **Writing**: a draft is validated in the host and handed to
  `python -X utf8 scripts/mem.py add --stdin-json` in a child process. The user
  sees the draft in the inbox, not in formal memory.
- **Consolidating**: the host calls `mem.py consolidate --dry-run` first and
  displays the returned plan. Only an explicit confirmation invokes
  `mem.py consolidate`; the state is re-read afterwards.

## WebView2 boundary

Static assets are served from a virtual host (`https://memorynotebook.local`)
mapped to the local `wwwroot` folder. The page talks to the host through
`window.chrome.webview` JSON messages shaped as
`{ "v": 1, "id": "...", "method": "...", "payload": { ... } }`.

`HostForm` rejects messages that do not come from the trusted virtual origin,
are too large, have malformed frames, or use another protocol version. The
accepted methods are `state:get`, `note:add` and `inbox:consolidate`. Requests
are serialized through a gate, and child processes have timeouts.

DevTools and a fixed debugging port are opt-in through environment variables
for local diagnostics and automated acceptance testing; they are off by
default. The build contains no updater and makes no outbound HTTP calls.

## Failure policy

- No Python or a bad vault: the UI keeps its error state visible and read-only
  health reports what is missing.
- A malformed inbox line is skipped by the read path; `mem.py verify` remains
  the source of truth for vault health.
- Consolidation is not transactional. The confirmation screen states clearly
  that a partial failure may leave some files written, because the upstream
  CLI has no global rollback.
