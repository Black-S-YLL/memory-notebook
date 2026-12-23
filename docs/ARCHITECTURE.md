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
       ├─ RootPreference  validate and atomically save vault + Python preferences
       ├─ PythonLocator   env / remembered / PATH / registry / tools / standard folders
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
`<data-dir>\runtime\<content-hash>\` after checking a content hash. The same
data directory holds `preferences.json`, `WebView2\` user data and `logs\`.
Nothing is extracted into the memory vault.

`HostConfig.ResolveDataDir` resolves the data directory in this order:
`MEMORY_NOTEBOOK_DATA_DIR`; when the executable sits in a folder literally named
`app`, its sibling `data` folder; otherwise `MemoryNotebook.data` beside the
executable. For the portable layout `D:\MemoryNotebook\app\MemoryNotebook.exe`,
this means all app data lives in `D:\MemoryNotebook\data\`. The data
directory can be redirected as a whole, which keeps the host testable in an
isolated folder.

## Python discovery and persistence

`PythonLocator` searches for a usable Python 3 interpreter in this order:
`MEMORY_NOTEBOOK_PYTHON`, remembered path in `preferences.json`, `PATH`,
Windows registry entries (`PythonCore` under current-user and machine hives,
including 32-bit views), `D:\tools`, then common install folders. A discovered
or manually chosen interpreter is validated by running a small version probe
before use and is then saved atomically to `preferences.json` as `python`
unless it came from the environment override. The settings dialog displays the
resolved interpreter and its source label. A manual picker cancel is a no-op;
an invalid picker result is reported inline and leaves both the active
interpreter and saved preference unchanged. "Auto find" repeats discovery and
replaces a remembered manual choice when it succeeds. Vault and Python are
separate keys in the same preferences document, so updating one never drops
the other.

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
accepted methods are:
`state:get`, `root:choose`, `python:choose`, `python:auto`, `note:add` and
`inbox:consolidate`. Requests are serialized through a gate, and child
processes have timeouts.

DevTools and a fixed debugging port are opt-in through environment variables
for local diagnostics and automated acceptance testing; they are off by
default. The build contains no updater and makes no outbound HTTP calls.

## Vault selection

`MemoryStore.ResolveRoot` picks the vault in this order: the
`MEMORY_NOTEBOOK_ROOT` environment variable, the saved preference in the app
data directory, then `Documents\MemoryVault`. `root:choose` opens the native
folder picker. After the user selects a folder, the host validates that it
contains `memory/` and `scripts/mem.py`, and reads its state through the normal
adapter before calling `RootPreference.Save`. Only then is
the active store swapped. Cancelling, picking an invalid folder or failing to
read the candidate leaves both the active store and the saved preference
untouched. A successful choice is written atomically to `preferences.json`
in the app data directory and is reused on the next launch
unless the environment variable overrides it; the UI warns about that
precedence.

## Failure policy

- No Python or a bad vault: the UI keeps its error state visible and read-only
  health reports what is missing.
- A malformed inbox line is skipped by the read path; `mem.py verify` remains
  the source of truth for vault health.
- Consolidation is not transactional. The confirmation screen states clearly
  that a partial failure may leave some files written, because the upstream
  CLI has no global rollback.
