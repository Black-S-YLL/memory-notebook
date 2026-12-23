# Vault format expected by Memory Notebook

Memory Notebook is the notebook UI, not the whole memory engine. It works with
a local vault that contains the Markdown layout below and a Python CLI at
`scripts/mem.py`. The UI calls that CLI for verification, adding drafts and
consolidation.

## Folder layout

```text
my-vault/
  memory/
    decisions/*.md
    lessons/*.md
    journal/**/*.md
    projects/*.md
    index.md
    USER.md
  inbox/
    2026-12-24.jsonl          # one JSON object per line
  scripts/
    mem.py
```

The host scans every `.md` file under `memory/`. Zones in the map are inferred
from the path (`decisions`, `lessons`, `journal`, `projects`) or the `type`
field (`index`, `profile`, and other notes).

## Markdown frontmatter

Recognized fields include:

```markdown
---
uid: 2026-12-24-example-lesson
type: lesson                 # decision | lesson | journal | project | index | profile | ...
title: 写清楚这条记忆的标题
status: active
created: 2026-12-24T09:30:00+08:00
updated: 2026-12-24T09:30:00+08:00
confidence: 0.85              # 0..1
source:
  - human:demo-user（记忆本）
tags:
  - 写作
  - 协作
topic: writing.flow
project: demo
sensitivity: private
review_after: 2027-06-24
---

正文 Markdown 写在这里。
```

The title falls back to the first `# ` heading or the file name. `status:
active` with a past `review_after` date is shown as a review reminder; it never
changes the file automatically.

## Inbox records

`inbox/*.jsonl` contains one draft per line. Pending records have
`status: "pending"` and typically carry `id`, `ts`, `type`, `title`, `text`,
`topic`, `project`, `source`, `tags` and `confidence`. `ts` should stay an ISO
date-time string; the host parses JSON without auto-converting it to a Date
object.

## CLI contract

Memory Notebook invokes the selected Python executable as
`python -X utf8 <vault>/scripts/mem.py ...` with the vault as working
directory:

| Action | Command | Used for |
| --- | --- | --- |
| Health | `verify` | Read-only status badge and health dialog |
| Add draft | `add --stdin-json` | Write one draft to the inbox |
| Preview | `consolidate --dry-run` | Show the plan before writing formal memory |
| Commit | `consolidate` | Move all pending drafts into formal memory after confirmation |

The host validates the draft's type, title, body, topic format, known project,
confidence and tag count before calling `add`, but `mem.py` remains the final
authority. A vault whose CLI does not implement these commands is not
compatible.
