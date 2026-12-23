// Headless UI acceptance for Memory Notebook.
// Runs the built wwwroot assets in system Edge (headless) against a protocol-faithful mock host.
// It never touches your real memory library and needs no npm dependencies (Node 24 built-ins only).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// Tests default to the in-tree build; CI/packaging can point them at an isolated build output.
const WWWROOT = process.env.MEMORY_NOTEBOOK_WWWROOT
  ? path.resolve(process.env.MEMORY_NOTEBOOK_WWWROOT)
  : path.join(ROOT, 'build', 'app', 'wwwroot');
// Test output is disposable: keep the browser profile, screenshots and report inside the
// task's fixed temp directory (never next to the project or in the system temp folder).
const RUN_TEMP = process.env.MEMORY_NOTEBOOK_RUN_TEMP
  || path.join(process.env.MEMORY_NOTEBOOK_TEMP_ROOT || path.join(os.tmpdir(), 'memory-notebook'),
    'ui-' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'));
const ARTIFACTS = path.resolve(process.argv[2] || path.join(RUN_TEMP, 'ui'));
const EDGE = process.env.MEMORY_NOTEBOOK_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const assert = (cond, message) => { if (!cond) throw new Error(message); };
const eq = (actual, expected, message) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message + ' — expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
};
const includes = (haystack, needle, message) => assert(String(haystack).includes(needle), message + ' — missing ' + JSON.stringify(needle) + ' in ' + JSON.stringify(String(haystack).slice(0, 500)));

/* ------------------------------ fixture ------------------------------ */
const NOW = '2026-12-24T01:20:00+08:00';
function mkDoc(uid, type, title, o = {}) {
  return Object.assign({
    uid, type, title, status: 'active', created: '2026-12-20T10:00:00+08:00', updated: '2026-12-20T10:00:00+08:00',
    confidence: 0.9, source: ['human:演示用户（记忆本）'], tags: [], sensitivity: 'private', topic: null, project: null,
    reviewAfter: null, isStale: false, zone: '', path: '', body: '', links: [], supersedes: [], supersededBy: [], related: []
  }, o);
}
const docs = [
  mkDoc('decision-20261220-001', 'decision', '记忆库写入必须走 mem.py 单通道', {
    topic: 'memory.design', project: 'demo', tags: ['记忆库', '架构', '权限'], confidence: 0.95,
    created: '2026-12-20T10:00:00+08:00', updated: '2026-12-23T22:16:00+08:00', reviewAfter: '2027-06-20',
    zone: 'decisions', path: 'memory/decisions/memory-design-write-channel.md',
    body: '## 当时的判断\n\n如果每个入口都直接改文件，校验和索引迟早会不同步。所以只保留一条写库通道：\n\n- 新笔记经 `mem.py add` 进入收件箱\n- 确认后再用 `mem.py consolidate` 整理入库\n- 正式文档在界面里只读浏览\n\n> 单一写入口不是限制，而是让每次变化都可追溯。'
  }),
  mkDoc('decision-20261218-002', 'decision', '界面只读正式记忆，写入先进收件箱', {
    topic: 'memory.design', project: 'demo', tags: ['产品', '边界'], confidence: 0.9,
    created: '2026-12-18T14:00:00+08:00', updated: '2026-12-23T19:30:00+08:00',
    zone: 'decisions', path: 'memory/decisions/memory-design-inbox-first.md',
    body: '## 两条通道\n\n| 阶段 | 做什么 | 改哪里 |\n| --- | --- | --- |\n| 随手记 | 写下草稿 | 收件箱 |\n| 整理 | 预览后确认 | 正式分区 |\n\n写的时候不用想格式，先记下来。\n\n**代价也要说清楚：** 整理动作没有全局回滚，所以确认前必须展示预览。'
  }),
  mkDoc('decision-20261215-003', 'decision', '桌面壳选 WebView2，不引入前端框架', {
    topic: 'tools', project: 'demo', tags: ['WebView2', '技术选型'], confidence: 0.85,
    created: '2026-12-15T09:30:00+08:00', updated: '2026-12-21T16:10:00+08:00', reviewAfter: '2026-12-01', isStale: true,
    zone: 'decisions', path: 'memory/decisions/tools-webview2-shell.md',
    body: '## 为什么不用 Electron\n\n这个工具只需要一扇本地窗口，不应该在系统盘里多背一个浏览器。\n\n```\nWinForms + WebView2 + 原生 HTML/CSS/JS\n```\n\n界面就用原生三栏，能少一个依赖就少一个依赖。'
  }),
  mkDoc('decision-20261210-004', 'decision', '本地数据默认按私密处理', {
    topic: 'privacy', project: 'memory', tags: ['隐私'], confidence: 0.8,
    created: '2026-12-10T11:00:00+08:00', updated: '2026-12-19T11:00:00+08:00',
    zone: 'decisions', path: 'memory/decisions/privacy-local-first.md',
    body: '默认 `sensitivity: private`。\n\n不配置任何外部网络请求，记忆只留在本机。'
  }),
  mkDoc('decision-20261205-005', 'decision', '整理动作不自动回滚，确认前展示预览', {
    topic: 'ops.runtime', project: 'demo', tags: ['整理', '风险'], confidence: 0.78,
    created: '2026-12-05T15:00:00+08:00', updated: '2026-12-16T08:30:00+08:00',
    zone: 'decisions', path: 'memory/decisions/ops-consolidate-preview.md',
    body: '官方整理没有全局回滚。界面在调用正式整理前，先调用 `--dry-run` 展示输出。\n\n用户确认后才真正入库。'
  }),
  mkDoc('lesson-20261221-001', 'lesson', '别直接改 frontmatter：索引会不同步', {
    topic: 'tools', project: 'demo', tags: ['mem.py', '排障'], confidence: 0.92,
    created: '2026-12-21T13:00:00+08:00', updated: '2026-12-23T18:00:00+08:00',
    zone: 'lessons', path: 'memory/lessons/tools-frontmatter-index.md',
    body: '## 当时踩的坑\n\n手改了一个标签，正文看起来没问题，但索引里还是旧值。\n\n## 下次怎么做\n\n1. 用 `mem.py` 改字段\n2. 跑一次 `verify`\n3. 再刷新界面核对'
  }),
  mkDoc('lesson-20261219-002', 'lesson', '界面上看不到状态，就等于没验证', {
    topic: 'ops.runtime', project: 'demo', tags: ['验证'], confidence: 0.8,
    created: '2026-12-19T21:00:00+08:00', updated: '2026-12-22T09:20:00+08:00',
    zone: 'lessons', path: 'memory/lessons/ops-visible-proof.md',
    body: '编译成功不等于用户能用。\n\n要分别记录：后端真实写入、前端渲染、桌面壳是否初始化成功。'
  }),
  mkDoc('lesson-20261212-003', 'lesson', '验证要跑一次真正写入，而不只看编译', {
    topic: 'tools', project: 'demo', tags: ['验证', '真实验证'], confidence: 0.88,
    created: '2026-12-12T10:10:00+08:00', updated: '2026-12-17T10:10:00+08:00',
    zone: 'lessons', path: 'memory/lessons/tools-real-write-smoke.md',
    body: '在一次性副本上跑完 add、dry-run、consolidate，并检查中文往返和 verify。'
  }),
  mkDoc('journal-20261223-001', 'journal', '把记忆库摊开成一幅地图', {
    tags: ['记忆本', '设计'], confidence: 0.9, created: '2026-12-23T21:40:00+08:00', updated: '2026-12-23T21:40:00+08:00',
    zone: 'journal', path: 'memory/journal/2026/12/2026-12-23.md',
    body: '今天在纸上画了记忆本的样子。\n\n不想做一个白板，也不想做一个数据库后台。想让人一打开就看到：左边是地图，中间是记忆，右边是解释。\n\n写的时候只问自己一句：这是当时怎么定的，还是踩坑后的经验，还是今天发生的过程？'
  }),
  mkDoc('journal-20261222-002', 'journal', '写之前先讲清楚问题', {
    tags: ['协作'], confidence: 0.85, created: '2026-12-22T23:10:00+08:00', updated: '2026-12-22T23:10:00+08:00',
    zone: 'journal', path: 'memory/journal/2026/12/2026-12-22.md',
    body: '开始写东西之前，先把目标和范围讲清楚：做什么、不做什么、做到哪里。\n\n以前总觉得这是拖慢进度。其实返工才是最贵的。'
  }),
  mkDoc('journal-20261218-003', 'journal', '一次真实的失败：WebView2 初始化', {
    tags: ['排障'], confidence: 0.75, created: '2026-12-18T22:00:00+08:00', updated: '2026-12-18T22:00:00+08:00',
    zone: 'journal', path: 'memory/journal/2026/12/2026-12-18.md',
    body: '官方参考程序也一样启动失败，错误是 COMException 0x8000FFFF。\n\n这提醒我：不能拿别处的成功截图，当成这台机器上已经跑通的证据。'
  }),
  mkDoc('journal-20261130-004', 'journal', '十一月复盘：先清点，再整理', {
    tags: ['月度复盘'], confidence: 0.8, created: '2026-11-30T20:30:00+08:00', updated: '2026-11-30T20:30:00+08:00',
    zone: 'journal', path: 'memory/journal/2026/11/2026-11-30.md',
    body: '把散落的记录先收进同一个篮子，再决定哪些值得长期留下。'
  }),
  mkDoc('journal-20261029-005', 'journal', '十月复盘：记录比完美重要', {
    tags: ['月度复盘'], confidence: 0.8, created: '2026-10-29T20:00:00+08:00', updated: '2026-10-29T20:00:00+08:00',
    zone: 'journal', path: 'memory/journal/2026/10/2026-10-29.md',
    body: '先记下来，再慢慢整理成自己的东西。'
  }),
  mkDoc('project-20261201-001', 'project', '记忆本：让记忆库一眼可读', {
    project: 'demo', tags: ['记忆本', '进行中'], confidence: null,
    created: '2026-12-01T10:00:00+08:00', updated: '2026-12-23T20:00:00+08:00',
    zone: 'projects', path: 'memory/projects/memory-notebook.md',
    body: '## 目标\n\n给演示用户一个轻量的本地记事本，专门管理记忆库：**看得懂结构，找得到内容，写得对格式**。\n\n## 边界\n\n- 正式记忆只读\n- 新笔记只经 `mem.py add`\n- 整理前先展示 `dry-run` 预览'
  }),
  mkDoc('index-001', 'index', '记忆库目录索引', {
    confidence: null, source: [], tags: [], zone: 'index', created: '2026-12-01T00:00:00+08:00', updated: '2026-12-23T22:16:00+08:00',
    path: 'memory/index.md',
    body: '决策在 `memory/decisions/`，教训在 `memory/lessons/`，日志按年/月归档在 `memory/journal/`。'
  }),
  mkDoc('profile-001', 'profile', 'USER 画像', {
    confidence: null, source: [], tags: [], zone: 'profile', created: '2026-12-01T00:00:00+08:00', updated: '2026-12-20T00:00:00+08:00',
    path: 'memory/USER.md',
    body: '演示用户：喜欢先看结论，再展开过程；偏好轻量、直接、可验证的方案。'
  })
];
const fixture = {
  root: 'C:\\demo\\memory-vault',
  memPy: 'C:\\demo\\memory-vault\\scripts\\mem.py',
  dataDir: 'D:\\MemoryNotebook\\app\\data',
  python: 'D:\\tools\\Python312\\python.exe',
  pythonSource: 'remembered',
  generatedAt: NOW,
  appVersion: '1.0.2',
  rootPinnedByEnv: false,
  docs,
  pending: [
    {
      id: 'inbox-20261224-001', ts: '2026-12-24T01:10:00+08:00', type: 'decision', title: '给每个草稿保留来源和时间',
      text: '写下的内容应该带上来源 human:演示用户（记忆本）和写入时间。\n这样以后回看时，能分清当时的判断和后来补上的解释。',
      status: 'pending', topic: 'memory.design', project: 'demo', source: ['human:演示用户（记忆本）'], tags: ['来源', '可追溯'], confidence: 0.9
    },
    {
      id: 'inbox-20261224-002', ts: '2026-12-24T01:12:00+08:00', type: 'journal', title: '今天想把写作入口做得更轻',
      text: '不要一打开就面对一堆字段。先问：这条记忆是决策、教训，还是日志？\n选好了再写。',
      status: 'pending', topic: '', project: '', source: ['human:演示用户（记忆本）'], tags: ['写作', '体验'], confidence: 0.75
    }
  ],
  projects: ['demo', 'memory', 'notes', 'reading'],
  stats: {
    totalDocs: docs.length, pending: 2, stale: 1, byType: { decision: 5, lesson: 3, journal: 5, project: 1, index: 1, profile: 1 },
    byZone: { decisions: 5, lessons: 3, journal: 5, projects: 1, index: 1, profile: 1 }, lastUpdated: '2026-12-23T22:16:00+08:00'
  },
  health: { ok: true, exitCode: 0, summary: 'verify OK', checkedAt: NOW, output: 'verify OK\n16 docs indexed\n1 stale note is informational only' }
};

const mockSource = `(() => {
  const initial = ${JSON.stringify(fixture)};
  let state = JSON.parse(JSON.stringify(initial));
  let seq = 0;
  const listeners = [];
  const calls = [];
  let rootChoices = [];
  let pythonChoices = [];
  function localIso(d) {
    d = d || new Date();
    const pad = (n) => String(Math.abs(Math.trunc(n))).padStart(2, '0');
    const off = -d.getTimezoneOffset();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + (off >= 0 ? '+' : '-') + pad(off / 60) + ':' + pad(off % 60);
  }
  const test = window.__mnTest = {
    calls,
    queueRootChoices(list) { rootChoices = (list || []).slice(); },
    queuePythonChoices(list) { pythonChoices = (list || []).slice(); },
    snapshot() { return { pendingCount: state.pending.length, docCount: state.docs.length, pendingTitles: state.pending.map(p => p.title), totalDocs: state.stats.totalDocs, root: state.root, rootPinnedByEnv: !!state.rootPinnedByEnv, dataDir: state.dataDir, python: state.python, pythonSource: state.pythonSource }; }
  };
  function reply(msg) { listeners.slice().forEach(fn => fn({ data: JSON.stringify(msg) })); }
  function handle(req) {
    const id = req.id;
    try {
      if (req.method === 'state:get') {
        reply({ v: 1, id, ok: true, result: JSON.parse(JSON.stringify(state)) });
      } else if (req.method === 'root:choose') {
        const choice = rootChoices.shift();
        if (!choice || choice.cancel) {
          reply({ v: 1, id, ok: true, result: { cancelled: true } });
        } else if (choice.error) {
          reply({ v: 1, id, ok: false, error: { code: choice.code || 'INVALID_VAULT', message: choice.error } });
        } else {
          state.root = choice.root;
          state.memPy = choice.root.replace(/[\\\\/]+$/, '') + '\\\\scripts\\\\mem.py';
          state.rootPinnedByEnv = !!choice.pinned;
          reply({ v: 1, id, ok: true, result: { cancelled: false, root: state.root, state: JSON.parse(JSON.stringify(state)) } });
        }
      } else if (req.method === 'python:choose' || req.method === 'python:auto') {
        const choice = pythonChoices.shift();
        if (!choice || choice.cancel) {
          reply({ v: 1, id, ok: true, result: { cancelled: true } });
        } else if (choice.error) {
          reply({ v: 1, id, ok: false, error: { code: choice.code || 'INVALID_PYTHON', message: choice.error } });
        } else {
          state.python = choice.python;
          state.pythonSource = choice.envPinned || choice.source === 'env' ? 'env' : 'remembered';
          reply({ v: 1, id, ok: true, result: { cancelled: false, python: state.python, pythonVersion: choice.version || 'Python 3.12.4', envPinned: !!choice.envPinned, state: JSON.parse(JSON.stringify(state)) } });
        }
      } else if (req.method === 'note:add') {
        const d = req.payload && req.payload.draft;
        if (!d || !d.title || !d.text) throw new Error('标题和正文不能为空');
        const note = {
          id: 'inbox-mock-' + (++seq), ts: localIso(), type: d.type, title: d.title, text: d.text, status: 'pending',
          topic: d.topic || '', project: d.project || '', source: ['human:演示用户（记忆本）'],
          tags: String(d.tags || '').split(/[，,\\s]+/).map(t => t.replace(/^#+/, '')).filter(Boolean), confidence: d.confidence
        };
        state.pending.push(note);
        state.stats.pending = state.pending.length;
        state.stats.totalDocs = state.docs.length;
        reply({ v: 1, id, ok: true, result: { receipt: 'mock receipt', state: JSON.parse(JSON.stringify(state)) } });
      } else if (req.method === 'inbox:consolidate') {
        const dryRun = !!(req.payload && req.payload.dryRun);
        if (dryRun) {
          const lines = state.pending.map((p, i) => (i + 1) + '. [' + p.type + '] ' + p.title);
          const output = '只读预览 · 准备整理 ' + state.pending.length + ' 条待整理项\\n' + lines.join('\\n') + '\\n\\n没有写入任何文件。';
          reply({ v: 1, id, ok: true, result: { output } });
        } else {
          const now = localIso();
          const zones = { decision: 'decisions', lesson: 'lessons', journal: 'journal' };
          const added = state.pending.map((p, i) => ({
            uid: p.type + '-mock-' + String(i + 1).padStart(3, '0'), type: p.type, title: p.title, status: 'active', created: now, updated: now,
            confidence: p.confidence, source: p.source, tags: p.tags, sensitivity: 'private', topic: p.topic || null, project: p.project || null,
            reviewAfter: null, isStale: false, zone: zones[p.type] || 'other', path: 'memory/' + (zones[p.type] || 'other') + '/mock-' + i + '.md',
            body: p.type === 'journal' ? p.text : p.title + '\\n\\n' + p.text, links: [], supersedes: [], supersededBy: [], related: []
          }));
          const count = added.length;
          state.docs = added.concat(state.docs);
          state.pending = [];
          state.generatedAt = now;
          state.stats.totalDocs = state.docs.length;
          state.stats.pending = 0;
          state.stats.lastUpdated = now;
          state.stats.byType = {};
          state.docs.forEach(d => { state.stats.byType[d.type] = (state.stats.byType[d.type] || 0) + 1; });
          state.stats.byZone = {};
          state.docs.forEach(d => { state.stats.byZone[d.zone] = (state.stats.byZone[d.zone] || 0) + 1; });
          state.health.output = 'verify OK\\n' + state.docs.length + ' docs indexed\\n1 stale note is informational only';
          reply({ v: 1, id, ok: true, result: { output: '整理完成：' + count + ' 条已写入正式分区，收件箱已清空。', state: JSON.parse(JSON.stringify(state)) } });
        }
      } else {
        reply({ v: 1, id, ok: false, error: { code: 'UNKNOWN_METHOD', message: '不支持的请求：' + req.method } });
      }
    } catch (err) {
      reply({ v: 1, id, ok: false, error: { code: 'MOCK_ERROR', message: err && err.message ? err.message : String(err) } });
    }
  }
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    addEventListener(type, fn) { if (type === 'message' && typeof fn === 'function' && listeners.indexOf(fn) < 0) listeners.push(fn); },
    removeEventListener(type, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); },
    postMessage(raw) {
      let req; try { req = JSON.parse(raw); } catch (e) { return; }
      calls.push({ method: req.method, payload: req.payload || {} });
      const wait = req.method === 'root:choose' ? 220 : ((req.method === 'python:choose' || req.method === 'python:auto') ? 200 : (req.method === 'note:add' ? 180 : (req.method === 'inbox:consolidate' ? ((req.payload && req.payload.dryRun) ? 140 : 280) : 0)));
      setTimeout(() => handle(req), wait);
    }
  };
})();`;

/* ------------------------------ static server + CDP ------------------------------ */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon', '.png': 'image/png', '.svg': 'image/svg+xml' };
const badRequests = [];
const server = http.createServer((req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(WWWROOT, '.' + pathname);
    if (!file.startsWith(WWWROOT + path.sep)) { res.writeHead(403); res.end('forbidden'); badRequests.push(pathname + ' 403'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); badRequests.push(pathname + ' 404'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  } catch (err) { res.writeHead(500); res.end('error'); badRequests.push('500'); }
});

let cdp;
function attach(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    const handlers = new Map();
    let id = 0;
    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const n = ++id;
            pending.set(n, { res, rej });
            ws.send(JSON.stringify({ id: n, method, params }));
          });
        },
        on(event, fn) { if (!handlers.has(event)) handlers.set(event, []); handlers.get(event).push(fn); },
        close() { try { ws.close(); } catch (e) {} }
      });
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message || JSON.stringify(msg.error))); else p.res(msg.result);
      } else if (msg.method && handlers.has(msg.method)) {
        handlers.get(msg.method).forEach((fn) => fn(msg.params));
      }
    });
    ws.addEventListener('error', (e) => reject(new Error('CDP websocket error: ' + (e.message || 'unknown'))));
  });
}

async function evalVal(expression) {
  const out = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (out.exceptionDetails) {
    const desc = out.exceptionDetails.exception && out.exceptionDetails.exception.description;
    throw new Error('page evaluation failed: ' + (desc || out.exceptionDetails.text) + ' :: ' + expression.slice(0, 300));
  }
  return out.result.value;
}
async function waitFor(expression, message, timeout = 7000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { last = await evalVal(expression); if (last) return last; } catch (e) { last = e.message; }
    await sleep(45);
  }
  throw new Error('Timed out waiting for ' + (message || expression) + ' — last=' + JSON.stringify(last));
}
const $text = (sel) => evalVal(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); return n ? n.textContent.replace(/\\s+/g, ' ').trim() : ''; })()`);
const $count = (sel) => evalVal(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const $click = async (sel) => {
  const ok = await evalVal(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false; n.click(); return true; })()`);
  assert(ok, 'click target not found: ' + sel);
};
const $set = async (sel, value) => {
  const ok = await evalVal(`(() => {
    const n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false;
    const proto = n.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : (n.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(n, ${JSON.stringify(value)});
    n.dispatchEvent(new Event('input', { bubbles: true }));
    n.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  assert(ok, 'input target not found: ' + sel);
};
const shot = async (name) => {
  const out = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const file = path.join(ARTIFACTS, name);
  await fsp.writeFile(file, Buffer.from(out.data, 'base64'));
  return file;
};
const testCalls = () => evalVal('window.__mnTest.calls');
const snapshot = () => evalVal('window.__mnTest.snapshot()');
const overflowReport = () => evalVal(`(() => {
  const w = innerWidth, h = innerHeight;
  // 主内容区是可滚动容器，.mem-list/.atlas 超出视口底部是正常滚动，不是面板越界。
  const nodes = ['.topbar', '.sidebar', '.center', '.inspector', '.main-scroll', '.status-btn'];
  const bad = [];
  nodes.forEach(sel => { const n = document.querySelector(sel); if (!n) return; const r = n.getBoundingClientRect(); if (r.left < -1 || r.right > w + 1 || r.top < -1 || r.bottom > h + 1) bad.push({ sel, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] }); });
  const rightClip = [...document.querySelectorAll('.content-head *, .atlas *, .search-box, .top-actions')].filter(n => { const r = n.getBoundingClientRect(); return r.width > 0 && (r.right > w + 1 || r.left < -1); }).slice(0, 8).map(n => n.className || n.id || n.tagName);
  return { innerWidth: w, innerHeight: h, docScrollWidth: document.documentElement.scrollWidth, docScrollHeight: document.documentElement.scrollHeight, bad, rightClip };
})()`);

const runtimeErrors = [];
const logErrors = [];
const consoleErrors = [];
const results = [];
const shots = [];
let edge, profileDir;

async function main() {
  await fsp.mkdir(ARTIFACTS, { recursive: true });
  await fsp.mkdir(RUN_TEMP, { recursive: true });
  assert(fs.existsSync(path.join(WWWROOT, 'index.html')), 'Built UI not found: ' + WWWROOT);
  assert(fs.existsSync(EDGE), 'Edge not found at ' + EDGE + ' (set MEMORY_NOTEBOOK_EDGE)');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  profileDir = await fsp.mkdtemp(path.join(RUN_TEMP, 'browser-profile-'));
  console.log('Browser profile: ' + profileDir);
  console.log('UI acceptance: ' + url);
  edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-features=msEdgeFirstRunExperience,msEdgeSidebarV2,msEdgeTranslate',
    '--window-size=1440,900', '--remote-debugging-port=0', '--user-data-dir=' + profileDir, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  const browserWs = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Edge did not expose DevTools in time. stderr tail: ' + stderr.slice(-1200))), 20000);
    edge.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    edge.on('error', (e) => { clearTimeout(timer); reject(e); });
    edge.on('exit', (code) => { clearTimeout(timer); reject(new Error('Edge exited early code=' + code + ' stderr=' + stderr.slice(-1200))); });
  });
  const port = new URL(browserWs).port;
  let targets = [];
  for (let i = 0; i < 30; i++) {
    targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    if (targets.some((t) => t.type === 'page')) break;
    await sleep(100);
  }
  const page = targets.find((t) => t.type === 'page');
  assert(page && page.webSocketDebuggerUrl, 'No page target in headless Edge');
  cdp = await attach(page.webSocketDebuggerUrl);
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    runtimeErrors.push((exceptionDetails.exception && exceptionDetails.exception.description) || exceptionDetails.text || 'exception');
  });
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type === 'error') consoleErrors.push(args.map((a) => a.value || a.description || '').join(' '));
  });
  cdp.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') logErrors.push(entry.text + (entry.url ? ' @ ' + entry.url : '')); });
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: mockSource });
  await cdp.send('Page.navigate', { url });
  await waitFor("document.readyState === 'complete' && !!document.querySelector('.atlas')", 'initial atlas render');

  await test('boot: real built assets load and the whole memory map renders', async () => {
    eq(await evalVal('document.title'), '记忆本 · Memory Notebook', 'page title');
    assert(await evalVal("location.protocol === 'http:' && document.querySelectorAll('link[rel=stylesheet]').length === 1"), 'assets not served from local static origin');
    eq(await $text('#library-path'), 'C:\\demo\\memory-vault', 'library path in top bar');
    assert(await evalVal("!document.querySelector('#health-dot').className.includes('bad') && !document.querySelector('#health-dot').className.includes('warn')"), 'health dot should be healthy');
    eq(await $text('.status-text'), '记忆库校验通过', 'sidebar health label');
    eq(await $text('.tree-section-title'), '记忆地图', 'sidebar map title');
    eq(await $text('.tree-row.type-all .tree-count'), '16', 'sidebar total count');
    eq(await $text('.tree-row.type-inbox .tree-count'), '2', 'sidebar inbox count');
    eq(await $count('.tree-group'), 5, 'five map groups');
    eq(await $count('.mem-card'), 16, 'all docs rendered as cards');
    const tiles = await evalVal("[...document.querySelectorAll('.atlas-type')].map(n => ({ type: n.dataset.type, label: n.querySelector('.atlas-type-label').textContent.trim(), count: n.querySelector('.atlas-type-count').textContent.trim(), hint: n.querySelector('.atlas-type-desc').textContent.trim() }))");
    eq(tiles.map((t) => t.label + ':' + t.count), ['决策:5', '教训:3', '日志:5'], 'three primary buckets explain the structure');
    includes(await $text('.atlas-desc'), '5 条决策、3 条教训、5 篇日志', 'atlas explanation sentence');
    includes(await $text('.atlas-inbox'), '收件箱还有 2 条待整理', 'inbox prompt on atlas');
    includes(await $text('.atlas-foot'), '共 16 篇正式记忆', 'atlas total');
    includes(await $text('#inspector-content'), '阅读指南', 'reading guide in inspector');
    includes(await $text('#inspector-content'), '整理后，才进入正式记忆', 'guide explains inbox-first flow');
    const report = await overflowReport();
    eq(report.docScrollWidth <= report.innerWidth, true, 'no horizontal page overflow at 1440: ' + JSON.stringify(report));
    eq(report.bad, [], 'major panels stay inside the viewport');
    eq(report.rightClip, [], 'no clipped head/atlas/search controls');
    const panels = await evalVal("['.topbar','.sidebar','.center','.inspector'].map(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { sel, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })");
    assert(panels[1].w >= 180 && panels[2].w >= 600 && panels[3].w >= 260, 'three columns have usable widths: ' + JSON.stringify(panels));
    assert(panels[1].x < panels[2].x && panels[2].x < panels[3].x, 'sidebar, main, inspector order');
    shots.push(await shot('01-main-all.png'));
  });

  await test('map navigation: expand topics/months, filter by topic/type, return to all', async () => {
    eq(await $count('.tree-child[data-type="decision"]'), 3, 'decision topics initially show three');
    includes(await $text('.tree-more[data-expand="decision"]'), '展开其余 1 个主题', 'expand hint for remaining decision topic');
    await $click('.tree-more[data-expand="decision"]');
    eq(await $count('.tree-child[data-type="decision"]'), 4, 'decision topics expand to four');
    includes(await $text('.tree-more[data-expand="decision"]'), '收起主题', 'collapse hint');
    await $click('.tree-more[data-expand="decision"]');
    eq(await $count('.tree-child[data-type="decision"]'), 3, 'collapse returns to three');
    eq(await $count('.tree-child[data-filter-kind="month"]'), 2, 'journal months initially show two');
    await $click('.tree-more[data-expand="journal"]');
    eq(await $count('.tree-child[data-filter-kind="month"]'), 3, 'journal months expand to three');
    includes(await $text('.tree-child[data-month="2026-10"]'), '2026 年 10 月', 'month label is human readable');
    await $click('.tree-more[data-expand="decision"]');
    await $click('.tree-child[data-type="decision"][data-topic="tools"]');
    await waitFor("document.querySelector('.content-title') && document.querySelector('.content-title').textContent === 'tools'", 'topic view title');
    eq(await $count('.mem-card'), 1, 'tools decision topic has one doc');
    includes(await $text('.mem-card .card-title'), '桌面壳选 WebView2', 'topic filters to the right decision');
    includes(await $text('.content-sub'), '都归在主题「tools」下', 'topic view explains scope');
    includes(await $text('.tree-child.active'), 'tools', 'active topic highlighted');
    await $click('.tree-row[data-filter-kind="type"][data-type="decision"]');
    await waitFor("document.querySelector('.content-title') && document.querySelector('.content-title').textContent === '决策'", 'decision type view');
    eq(await $count('.mem-card'), 5, 'decision bucket contains five docs');
    includes(await $text('.content-sub'), '当时怎么定的，为什么这么定', 'bucket description explains the type');
    await $click('.tree-row.type-all');
    await waitFor("!!document.querySelector('.atlas') && document.querySelectorAll('.mem-card').length === 16", 'back to atlas');
    await $click('.atlas-type[data-type="lesson"]');
    await waitFor("document.querySelector('.content-title') && document.querySelector('.content-title').textContent === '教训'", 'atlas tile navigates to lesson bucket');
    eq(await $count('.mem-card'), 3, 'lesson bucket contains three docs');
    await $click('.tree-row.type-all');
    await waitFor("!!document.querySelector('.atlas')", 'back to atlas again');
  });

  await test('search: title/body/tags/topics are searchable and empty state recovers', async () => {
    await $set('#search-input', '目录索引');
    await waitFor("document.querySelector('.list-title') && document.querySelector('.list-title').textContent === '搜索结果'", 'search results title');
    eq(await $count('.mem-card'), 1, 'title keyword finds one doc');
    includes(await $text('.mem-card'), '目录索引', 'matching card shown');
    assert(await $count('.mem-card mark') >= 1, 'match highlighted');
    includes(await $text('.content-title'), '搜索 “目录索引”', 'search heading');
    await $set('#search-input', 'OPS.RUNTIME');
    await waitFor("document.querySelectorAll('.mem-card').length === 2", 'topic search is case-insensitive');
    includes(await $text('.mem-card .topic-chip'), 'ops.runtime', 'topic chips visible');
    await $set('#search-input', '真实验证');
    await waitFor("document.querySelectorAll('.mem-card').length === 1", 'tag search');
    includes(await $text('.mem-card'), '验证要跑一次真正写入', 'tag-matched lesson shown');
    await $set('#search-input', '在纸上画了');
    await waitFor("document.querySelectorAll('.mem-card').length === 1 && !!document.querySelector('.mem-card[data-uid=\"journal-20261223-001\"]')", 'body search');
    await $set('#search-input', '绝对不存在的词条xyz');
    await waitFor("!!document.querySelector('.empty-state')", 'empty search state');
    includes(await $text('.empty-state h3'), '没有找到相关的记忆', 'helpful no-results title');
    await $click('.empty-state [data-action="clear-search"]');
    await waitFor("!!document.querySelector('.atlas') && document.querySelectorAll('.mem-card').length === 16", 'clear search restores atlas');
    eq(await evalVal("document.querySelector('#search-input').value"), '', 'search box cleared');
    eq(await evalVal("document.activeElement && document.activeElement.id"), 'search-input', 'focus returns to search');
  });

  await test('detail: markdown, metadata and stale indicator are readable', async () => {
    await $click('.tree-row[data-filter-kind="type"][data-type="decision"]');
    await waitFor("document.querySelectorAll('.mem-card').length === 5", 'decision list');
    await $click('.mem-card[data-uid="decision-20261220-001"]');
    await waitFor("!!document.querySelector('.inspector .detail-title')", 'detail inspector');
    eq(await $text('.inspector .detail-title'), '记忆库写入必须走 mem.py 单通道', 'detail title');
    eq(await $text('.inspector .detail-topline .type-pill'), '决策', 'detail type pill');
    includes(await $text('.inspector .detail-topline .topic-chip'), 'memory.design', 'detail topic');
    eq(await $count('.inspector .prose h2'), 1, 'markdown heading rendered');
    eq(await $count('.inspector .prose ul li'), 3, 'markdown list rendered');
    eq(await $count('.inspector .prose code'), 2, 'inline code rendered');
    assert(await evalVal("document.querySelector('.mem-card[data-uid=\"decision-20261220-001\"]').classList.contains('selected') && document.querySelector('.mem-card[data-uid=\"decision-20261220-001\"]').getAttribute('aria-pressed') === 'true'"), 'selected card state');
    await $click('.inspector .meta-fold summary');
    const meta = await $text('.inspector .meta-grid');
    includes(meta, 'decision-20261220-001', 'uid shown in metadata');
    includes(meta, 'human:演示用户（记忆本）', 'source shown in metadata');
    includes(meta, 'memory/decisions/memory-design-write-channel.md', 'file path shown in metadata');
    includes(await $text('.inspector .detail-meta'), '把握 95%', 'confidence shown');
    shots.push(await shot('02-doc-detail.png'));
    await $click('.mem-card[data-uid="decision-20261215-003"]');
    await waitFor("document.querySelector('.inspector .detail-title') && document.querySelector('.inspector .detail-title').textContent.includes('WebView2')", 'stale doc detail');
    includes(await $text('.inspector .stale-banner'), '到了复核日期', 'stale banner shown');
    assert(await $count('.inspector .prose pre code') >= 1, 'code fence rendered');
    eq(await $count('.inspector .prose table'), 0, 'no table in this doc');
    await $click('.inspector [data-action="close-detail"]');
    await waitFor("!!document.querySelector('.guide-title')", 'inspector returns to guide');
    await $click('.tree-row.type-all');
    await waitFor("!!document.querySelector('.atlas')", 'back to atlas after detail');
  });

  await test('compose: validation, edit protection, and note:add submission', async () => {
    await $click('#write-btn');
    await waitFor("!!document.querySelector('#compose-layer')", 'compose sheet opens');
    eq(await evalVal("document.querySelector('[data-compose-type=\"decision\"]').getAttribute('aria-checked')"), 'true', 'default compose type is decision');
    eq(await evalVal("document.querySelector('#compose-topic').getAttribute('placeholder')"), '例如 tools 或 ops.runtime', 'topic placeholder for decision');
    const sheet = await evalVal("(() => { const r = document.querySelector('#compose-layer .sheet').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; })()");
    assert(sheet.top >= -1 && sheet.bottom <= 901 && sheet.left >= -1 && sheet.right <= 1441, 'compose sheet fits 1440x900: ' + JSON.stringify(sheet));
    await $click('#compose-submit');
    await waitFor("document.querySelector('#compose-error').classList.contains('show')", 'empty submit shows validation error');
    const err1 = await $text('#compose-error');
    includes(err1, '标题不能为空', 'title required');
    includes(err1, '正文不能为空', 'body required');
    includes(err1, '决策和教训需要填写主题', 'topic required for decision');
    eq(await evalVal("document.activeElement && document.activeElement.id"), 'compose-title', 'focus moves to first invalid field');
    eq((await testCalls()).filter((c) => c.method === 'note:add').length, 0, 'invalid empty draft never calls host');
    await $click('[data-compose-type="lesson"]');
    eq(await evalVal("document.querySelector('[data-compose-type=\"lesson\"]').getAttribute('aria-checked')"), 'true', 'type switch selects lesson');
    includes(await evalVal("document.querySelector('#compose-text').getAttribute('placeholder')"), '发生了什么问题', 'placeholder follows type');
    eq(await evalVal("document.querySelector('#topic-req').hidden"), false, 'topic stays required for lesson');
    await $click('[data-compose-type="journal"]');
    eq(await evalVal("document.querySelector('#topic-req').hidden"), true, 'journal topic not required');
    eq(await evalVal("document.querySelector('#topic-optional').hidden"), false, 'journal shows optional label');
    includes(await evalVal("document.querySelector('#compose-text').getAttribute('placeholder')"), '记下今天的过程', 'journal placeholder');
    await $set('#compose-title', '今天想把写作入口做得更轻');
    await $set('#compose-text', '先选类型，再写下此刻的想法。');
    await $set('#compose-topic', 'Bad Topic!');
    await $click('#compose-submit');
    await waitFor("document.querySelector('#compose-error').classList.contains('show')", 'bad topic shows validation error');
    includes(await $text('#compose-error'), '主题标识只能用小写英文字母', 'topic format explained');
    await $set('#compose-topic', '');
    await $set('#compose-tags', '一 二 三 四 五 六 七 八 九');
    await $click('#compose-submit');
    await waitFor("document.querySelector('#compose-error').classList.contains('show')", 'too many tags shows validation error');
    includes(await $text('#compose-error'), '标签最多 8 个', 'tag limit explained');
    shots.push(await shot('03-compose-validation.png'));
    await $click('[data-compose-type="lesson"]');
    await $set('#compose-title', '写之前先讲清楚问题');
    await $set('#compose-text', '开始动手前先确认目标、范围和验收标准。\n\n把范围写清楚，演示用户确认后再执行。');
    await $set('#compose-topic', 'project.workflow');
    await $set('#compose-project', 'demo');
    await $set('#compose-tags', '协作，沟通, 协作, 先问清');
    await $set('#compose-confidence', '0.85');
    await $set('#compose-title', '写之前先讲清楚问题');
    eq(await $text('#confidence-output'), '85%', 'confidence range reflects chosen value');
    includes(await $text('#tag-preview'), '协作', 'tag preview shown');
    eq((await testCalls()).filter((c) => c.method === 'note:add').length, 0, 'still no host write after rejected drafts');
    shots.push(await shot('04-compose-filled.png'));
    await $click('#compose-submit');
    eq(await evalVal("document.querySelector('#compose-submit').disabled"), true, 'submit button disabled while saving');
    includes(await $text('#compose-submit'), '正在存到收件箱', 'busy label while saving');
    await waitFor("!document.querySelector('#compose-layer') && !!document.querySelector('.toast-action')", 'compose closes and toast appears');
    includes(await $text('.toast'), '已存入收件箱', 'success toast');
    const adds = (await testCalls()).filter((c) => c.method === 'note:add');
    eq(adds.length, 1, 'exactly one note:add call');
    const d = adds[0].payload.draft;
    eq([d.type, d.title, d.topic, d.project, d.confidence], ['lesson', '写之前先讲清楚问题', 'project.workflow', 'demo', 0.85], 'draft fields sent to host');
    includes(d.text, '演示用户确认后再执行', 'draft body sent intact');
    eq(d.tags, '协作，沟通, 协作, 先问清', 'raw tags sent for host validation/splitting');
    const snap = await snapshot();
    eq(snap.pendingCount, 3, 'mock host now has three pending notes');
    eq(snap.docCount, 16, 'formal docs unchanged before consolidation');
    eq(await $text('.tree-row.type-inbox .tree-count'), '3', 'sidebar pending count refreshed');
    includes(await $text('.atlas-inbox'), '收件箱还有 3 条待整理', 'atlas inbox count refreshed');
    await $click('.toast-action');
    await waitFor("document.querySelector('.content-title') && document.querySelector('.content-title').textContent === '收件箱'", 'toast action opens inbox');
    eq(await $count('.inbox-card'), 3, 'three inbox cards visible');
    includes(await $text('.inbox-list'), '写之前先讲清楚问题', 'new draft appears in inbox');
    includes(await $text('.inbox-steps'), '预览并确认整理，才进入正式分区', 'inbox explains three steps');
    shots.push(await shot('05-inbox.png'));
  });

  await test('dirty draft: Escape asks before discarding and Cancel keeps writing', async () => {
    await $click('#write-btn');
    await waitFor("!!document.querySelector('#compose-layer')", 'compose opens from inbox');
    await $set('#compose-title', '还没写完的想法');
    await evalVal("document.querySelector('#compose-layer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await waitFor("!!document.querySelector('.confirm-layer')", 'discard confirmation appears');
    includes(await $text('#confirm-dialog-title'), '这段还没保存，要丢弃吗', 'discard question');
    await $click('.confirm-layer [data-cancel]');
    await waitFor("!document.querySelector('.confirm-layer') && !!document.querySelector('#compose-layer')", 'cancel keeps composer');
    eq(await evalVal("document.querySelector('#compose-title').value"), '还没写完的想法', 'draft text preserved after cancel');
    await evalVal("document.querySelector('#compose-layer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await waitFor("!!document.querySelector('.confirm-layer')", 'discard confirmation again');
    await $click('.confirm-layer [data-ok]');
    await waitFor("!document.querySelector('#compose-layer') && !document.querySelector('.confirm-layer')", 'discard closes composer');
    eq((await testCalls()).filter((c) => c.method === 'note:add').length, 1, 'discard never calls note:add');
    eq((await snapshot()).pendingCount, 3, 'discard leaves inbox untouched');
  });

  await test('inbox: detail, dry-run preview, cancel safety, confirm apply, refresh', async () => {
    await $click('.inbox-card[data-inbox-id="inbox-20261224-001"]');
    await waitFor("!!document.querySelector('.inspector .pending-detail-stamp')", 'pending detail opens');
    includes(await $text('.inspector .pending-detail-stamp'), '还没进入正式记忆', 'pending detail states it is not formal yet');
    includes(await $text('.inspector .pending-text'), '来源 human:演示用户', 'pending body readable in full');
    includes(await $text('.inspector .pending-note'), '它现在只存在于收件箱', 'pending note explains status');
    await $click('.inspector [data-action="consolidate"]');
    eq(await evalVal("document.querySelector('.inspector [data-action=\"consolidate\"]').disabled"), true, 'consolidate button disabled during preview');
    includes(await $text('.inspector [data-action="consolidate"]'), '正在生成预览', 'preview busy label');
    await waitFor("!!document.querySelector('.confirm-layer .output-pre')", 'dry-run preview dialog');
    includes(await $text('#confirm-dialog-title'), '先看一眼，再决定要不要入库', 'preview dialog heading');
    const preview = await $text('.confirm-layer .output-pre');
    includes(preview, '只读预览', 'preview is clearly marked read-only');
    includes(preview, '给每个草稿保留来源和时间', 'preview lists pending notes');
    includes(await $text('.confirm-layer .dialog-body'), '全部 3 条', 'preview warns all pending notes are processed');
    includes(await $text('.confirm-layer .dialog-body'), '没有全局回滚', 'preview warns about partial failure risk');
    let calls = await testCalls();
    eq(calls.filter((c) => c.method === 'inbox:consolidate').map((c) => c.payload.dryRun), [true], 'only dry-run called before confirmation');
    eq((await snapshot()).pendingCount, 3, 'preview does not change pending notes');
    shots.push(await shot('06-inbox-preview.png'));
    await $click('.confirm-layer [data-cancel]');
    await waitFor("!document.querySelector('.confirm-layer') && !document.querySelector('.busy-layer')", 'cancel closes preview');
    includes(await $text('.toast'), '已取消，记忆库没有任何改动', 'cancel toast confirms no change');
    calls = await testCalls();
    eq(calls.filter((c) => c.method === 'inbox:consolidate').map((c) => c.payload.dryRun), [true], 'cancel never triggers real consolidation');
    eq((await snapshot()).pendingCount, 3, 'cancel leaves pending intact');
    await $click('.head-tools [data-action="consolidate"]');
    await waitFor("!!document.querySelector('.confirm-layer [data-ok]')", 'second preview dialog');
    await $click('.confirm-layer [data-ok]');
    await waitFor("!!document.querySelector('.busy-layer')", 'busy overlay while applying');
    includes(await $text('.busy-layer'), '正在整理入库', 'apply busy text');
    await waitFor("!!document.querySelector('.confirm-layer #info-dialog-title') && document.querySelector('#info-dialog-title').textContent === '新笔记已经进入正式记忆'", 'consolidation result dialog', 9000);
    const doneBody = await $text('.confirm-layer .dialog-body');
    includes(doneBody, '整理完成：3 条已写入正式分区', 'result output shown');
    includes(doneBody, '正式记忆现在 19 篇，收件箱还剩 0 条待整理', 'state refreshed from host after apply');
    calls = await testCalls();
    eq(calls.filter((c) => c.method === 'inbox:consolidate').map((c) => c.payload.dryRun), [true, true, false], 'preview ran again, then apply only after confirmation');
    const snap = await snapshot();
    eq([snap.docCount, snap.pendingCount, snap.totalDocs], [19, 0, 19], 'mock host now has 19 formal docs and empty inbox');
    eq(await $text('.tree-row.type-inbox .tree-count'), '0', 'sidebar pending count drops to zero');
    shots.push(await shot('07-consolidated.png'));
    await $click('.confirm-layer [data-secondary]');
    await waitFor("!document.querySelector('.confirm-layer') && !!document.querySelector('.atlas')", 'view formal memories after consolidation');
    eq(await $count('.mem-card'), 19, 'all 19 docs listed');
    eq(await evalVal("[...document.querySelectorAll('.atlas-type-count')].map(n => n.textContent.trim())"), ['6', '4', '6'], 'atlas bucket counts refreshed');
    includes(await $text('.atlas-inbox'), '收件箱已清空', 'atlas inbox prompt refreshed');
    eq(await $count('.toast'), 0, 'cancel toast cleared before showing consolidation result');
    const newCard = '.mem-card[data-uid="lesson-mock-003"]';
    eq(await $count(newCard), 1, 'consolidated lesson appears as a formal card');
    includes(await $text(newCard + ' .card-title'), '写之前先讲清楚问题', 'new lesson title in formal list');
    shots.push(await shot('08-main-after.png'));
    await $click(newCard);
    await waitFor("document.querySelector('.inspector .detail-title') && document.querySelector('.inspector .detail-title').textContent === '写之前先讲清楚问题'", 'new formal doc detail opens');
    includes(await $text('.inspector .prose'), '演示用户确认后再执行', 'new formal doc body readable');
    await $click('.inspector [data-action="close-detail"]');
    await $click('.tree-row.type-inbox');
    await waitFor("document.querySelector('.empty-state h3') && document.querySelector('.empty-state h3').textContent === '收件箱空了'", 'empty inbox state');
    includes(await $text('.content-sub'), '没有待整理项', 'empty inbox subtitle');
    await $click('.tree-row.type-all');
    await waitFor("!!document.querySelector('.atlas')", 'back to atlas');
  });

  await test('health: status button explains structure and verify result', async () => {
    await $click('#status-btn');
    await waitFor("!!document.querySelector('.confirm-layer .output-pre') && document.querySelector('#info-dialog-title').textContent === '校验通过，记忆库很整齐'", 'health dialog');
    const body = await $text('.confirm-layer .dialog-body');
    includes(body, 'verify OK', 'verify summary visible');
    includes(body, '应用数据：D:\\MemoryNotebook\\app\\data', 'health dialog shows portable app data folder');
    includes(body, 'Python：D:\\tools\\Python312\\python.exe · 已记住', 'health dialog shows Python path and source');
    includes(body, '正式记忆 19 篇', 'doc count in health dialog');
    includes(body, '决策 6 · 教训 4 · 日志 6 · 项目 1 · 档案 2', 'bucket breakdown in health dialog');
    includes(body, '收件箱待整理 0 条', 'pending count in health dialog');
    includes(await $text('.confirm-layer .output-pre'), '19 docs indexed', 'verify output shown');
    includes(body, '不会执行记忆里的 check 命令', 'health dialog states read-only boundary');
    shots.push(await shot('09-health.png'));
    await $click('.confirm-layer [data-ok]');
    await waitFor("!document.querySelector('.confirm-layer')", 'health dialog closes');
  });

  await test('v1.0.2 settings: app data is visible, Python can be picked/cancelled/auto-found, and errors stay in context', async () => {
    const oldPython = 'D:\\tools\\Python312\\python.exe';
    const pickedPython = 'E:\\tools\\Python313\\python.exe';
    await $click('#settings-btn');
    await waitFor("!!document.querySelector('.settings-dialog') && document.querySelector('#settings-dialog-title').textContent === '设置记忆本'", 'settings dialog opens');
    let body = await $text('.settings-dialog .settings-body');
    includes(body, '都放在这个便携目录，跟着程序走', 'settings explains portable app data');
    includes(body, 'D:\\MemoryNotebook\\app\\data', 'settings shows actual app data folder');
    includes(body, 'C:\\demo\\memory-vault', 'settings shows remembered vault location');
    eq(await $text('[data-setting="python"]'), oldPython, 'settings shows automatically remembered Python');
    eq(await $text('.settings-dialog .chip-ok'), '已记住', 'remembered source is explained in plain language');
    shots.push(await shot('09b-settings.png'));

    // Picker cancel: no error, no state change.
    await evalVal('window.__mnTest.queuePythonChoices([{ cancel: true }])');
    await $click('[data-settings-action="choose-python"]');
    await waitFor(`(() => { const b = document.querySelector('[data-settings-action="choose-python"]'); return !!(b && b.disabled); })()`, 'manual picker enters busy state');
    eq(await evalVal("document.querySelector('[data-settings-close]').disabled"), true, 'dialog cannot be dismissed while a picker is open');
    eq(await $text('[data-settings-close]'), '处理中…', 'busy footer label is explicit');
    await waitFor("document.querySelector('[data-settings-action=\"choose-python\"]') && !document.querySelector('[data-settings-action=\"choose-python\"]').disabled", 'cancelled picker re-enables actions');
    eq(await $count('.settings-error'), 0, 'cancelled picker is not an error');
    eq((await snapshot()).python, oldPython, 'cancelled picker keeps current Python');
    eq(await $text('[data-settings-close]'), '关闭', 'footer returns to close after cancel');

    // Invalid interpreter: keep the dialog open and explain the failure beside the control.
    await evalVal("window.__mnTest.queuePythonChoices([{ error: '所选文件不是可用的 Python 3 解释器：需要 Python 3.x。' }])");
    await $click('[data-settings-action="choose-python"]');
    await waitFor("!!document.querySelector('.settings-error.role-alert, .settings-error[role=\"alert\"]')", 'validation error appears inline');
    let errorBody = await $text('.settings-error');
    includes(errorBody, '这次没有改成功', 'error is framed as a failed change');
    includes(errorBody, '需要 Python 3.x', 'backend validation reason is shown');
    eq(await $count('.settings-dialog'), 1, 'settings dialog remains open after failure');
    eq((await snapshot()).python, oldPython, 'invalid picker attempt keeps current Python');
    eq(await $text('[data-setting="python"]'), oldPython, 'shown Python path stays on the previous interpreter');
    shots.push(await shot('09c-settings-error.png'));

    // Valid manual picker: switch, remember, clear error, confirm with toast.
    await evalVal('window.__mnTest.queuePythonChoices(' + JSON.stringify([{ python: pickedPython, version: 'Python 3.13.1' }]) + ')');
    await $click('[data-settings-action="choose-python"]');
    await waitFor('window.__mnTest.snapshot().python === ' + JSON.stringify(pickedPython) + ' && !!document.querySelector(\'.toast:not(.warning)\')', 'manual Python switch succeeds');
    eq(await $count('.settings-error'), 0, 'successful switch clears the old error');
    eq(await $text('[data-setting="python"]'), pickedPython, 'settings show the new interpreter');
    eq(await $text('.settings-dialog .chip-ok'), '已记住', 'manual choice is marked remembered');
    const manualSnap = await snapshot();
    eq([manualSnap.python, manualSnap.pythonSource], [pickedPython, 'remembered'], 'mock host reflects remembered manual Python');
    includes(await $text('.toast:not(.warning)'), '已切换 Python，并记住这个位置', 'manual success toast confirms persistence');
    shots.push(await shot('09d-settings-updated.png'));
    await $click('.toast-close');
    await waitFor("!document.querySelector('.toast')", 'manual switch toast dismissed');

    // Auto discovery: locates the installed Python and stores it as remembered.
    await evalVal('window.__mnTest.queuePythonChoices(' + JSON.stringify([{ python: oldPython, version: 'Python 3.12.4' }]) + ')');
    await $click('[data-settings-action="auto-python"]');
    await waitFor('window.__mnTest.snapshot().python === ' + JSON.stringify(oldPython) + ' && window.__mnTest.snapshot().pythonSource === "remembered" && !!document.querySelector(\'.toast:not(.warning)\')', 'automatic discovery succeeds');
    eq(await $text('[data-setting="python"]'), oldPython, 'auto discovery updates shown interpreter');
    eq(await $text('.settings-dialog .chip-ok'), '已记住', 'auto-discovered interpreter is remembered');
    includes(await $text('.toast:not(.warning)'), '已自动找到 Python，并记住这个位置', 'auto success toast explains no repeated setup');
    const calls = await testCalls();
    eq(calls.filter((c) => c.method === 'python:choose').length, 3, 'three manual picker attempts were sent to host');
    eq(calls.filter((c) => c.method === 'python:auto').length, 1, 'one auto-discovery request was sent to host');
    await $click('.toast-close');
    await waitFor("!document.querySelector('.toast')", 'auto switch toast dismissed');

    // The settings entry reuses the real vault picker and closes itself first.
    const rootCallsBefore = calls.filter((c) => c.method === 'root:choose').length;
    await evalVal('window.__mnTest.queueRootChoices([{ cancel: true }])');
    await $click('[data-settings-action="root"]');
    await waitFor("!document.querySelector('.settings-dialog') && document.querySelector('#library-pill').disabled === false", 'settings hands off to vault picker and returns');
    const afterRoot = await testCalls();
    eq(afterRoot.filter((c) => c.method === 'root:choose').length, rootCallsBefore + 1, 'vault action uses the single host picker channel');
    eq((await snapshot()).root, 'C:\\demo\\memory-vault', 'cancelled vault picker keeps current library');
  });

  await test('v1.0.1 vault switcher: visible entry, cancel, validation failure, remember and env warning', async () => {
    const oldRoot = 'C:\\demo\\memory-vault';
    const newRoot = 'D:\\记忆资料\\主库';
    const pinnedRoot = 'E:\\archive\\vault';
    const rootCallsBefore = (await testCalls()).filter((c) => c.method === 'root:choose').length;
    includes(await $text('#library-pill .library-switch-text'), '切换', 'visible switch label');
    includes(await evalVal("document.querySelector('#library-pill').title"), '切换记忆库', 'pill tooltip explains switching');

    await evalVal('window.__mnTest.queueRootChoices(' + JSON.stringify([{ cancel: true }]) + ')');
    await $click('#library-pill');
    eq(await evalVal("document.querySelector('#library-pill').disabled"), true, 'switch control disabled while picker is open');
    await waitFor("document.querySelector('#library-pill').disabled === false", 'cancelled picker re-enables the control');
    eq((await testCalls()).filter((c) => c.method === 'root:choose').length, rootCallsBefore + 1, 'pill click asks the host to choose a folder');
    eq(await $count('.confirm-layer'), 0, 'cancelled picker shows no dialog or health panel');
    eq(await $text('#library-path'), oldRoot, 'cancelled picker keeps current path');
    eq((await snapshot()).root, oldRoot, 'cancelled picker keeps host root');

    const badMessage = '这个文件夹不是记忆库：缺少 memory 文件夹。请选择同时包含 memory/ 和 scripts\\mem.py 的目录。';
    await evalVal('window.__mnTest.queueRootChoices(' + JSON.stringify([{ error: badMessage }]) + ')');
    await $click('#library-pill');
    await waitFor("!!document.querySelector('.confirm-layer') && document.querySelector('#info-dialog-title').textContent === '这次没有切换'", 'invalid vault error dialog');
    let dialogBody = await $text('.confirm-layer .dialog-body');
    includes(dialogBody, '缺少 memory 文件夹', 'validation reason is shown');
    includes(dialogBody, oldRoot, 'dialog reminds which vault is still open');
    includes(dialogBody, '所有记忆都没有改动', 'dialog explains no data changed');
    eq(await $text('#library-path'), oldRoot, 'failed validation keeps current path');
    eq((await snapshot()).root, oldRoot, 'failed validation keeps host root');
    shots.push(await shot('12-root-switch-error.png'));
    await $click('.confirm-layer [data-ok]');
    await waitFor("!document.querySelector('.confirm-layer')", 'error dialog closes');

    await $set('#search-input', '收件箱');
    await waitFor("document.querySelector('.content-title') && document.querySelector('.content-title').textContent.includes('搜索')", 'search is active before switching');
    await evalVal('window.__mnTest.queueRootChoices(' + JSON.stringify([{ root: newRoot }]) + ')');
    await $click('#library-pill');
    eq(await evalVal("document.querySelector('#library-pill').disabled"), true, 'switch control disabled while host validates and loads vault');
    await waitFor('document.querySelector("#library-path").textContent === ' + JSON.stringify(newRoot) + " && !!document.querySelector('.toast')", 'new root appears with success toast');
    eq(await evalVal("document.querySelector('#library-pill').disabled"), false, 'switch control enabled after success');
    let toast = await $text('.toast');
    includes(toast, '已切换记忆库', 'switch success toast');
    includes(toast, '下次启动会继续使用这个位置', 'toast explains location is remembered');
    eq(await evalVal("document.querySelector('.toast').classList.contains('warning')"), false, 'normal switch uses success styling');
    eq(await evalVal("document.querySelector('#search-input').value"), '', 'old vault search cleared');
    eq(await $text('.content-title'), '全部记忆', 'switching vault resets the view to all memories');
    eq((await snapshot()).root, newRoot, 'host state now points at new vault');
    eq((await testCalls()).filter((c) => c.method === 'root:choose').length, rootCallsBefore + 3, 'one root:choose per picker attempt');
    shots.push(await shot('13-root-switched.png'));

    await evalVal('window.__mnTest.queueRootChoices(' + JSON.stringify([{ root: pinnedRoot, pinned: true }]) + ')');
    await $click('#library-pill');
    await waitFor('document.querySelector("#library-path").textContent === ' + JSON.stringify(pinnedRoot) + " && !!document.querySelector('.toast.warning')", 'env-pinned warning toast');
    toast = await $text('.toast.warning');
    includes(toast, '已切换记忆库', 'pinned switch still succeeds for this session');
    includes(toast, 'MEMORY_NOTEBOOK_ROOT 仍优先', 'warning explains env precedence');
    includes(toast, '下次启动会回到环境变量指定的位置', 'warning explains what happens on next launch');
    shots.push(await shot('14-root-env-warning.png'));

    await $click('.toast-close');
    await waitFor("!document.querySelector('.toast')", 'warning toast dismissed');
    await evalVal('window.__mnTest.queueRootChoices(' + JSON.stringify([{ root: newRoot }]) + ')');
    await $click('#library-pill');
    await waitFor('document.querySelector("#library-path").textContent === ' + JSON.stringify(newRoot) + " && !!document.querySelector('.toast:not(.warning)')", 'normal remembered root restored for layout checks');
    eq((await snapshot()).rootPinnedByEnv, false, 'normal switched root is not env-pinned');
  });

  await test('viewport 1280x800: columns, controls and composer stay inside the frame', async () => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(160);
    const report = await overflowReport();
    eq(report.innerWidth, 1280, 'viewport width applied');
    eq(report.docScrollWidth <= report.innerWidth, true, 'no horizontal overflow at 1280: ' + JSON.stringify(report));
    eq(report.bad, [], 'major panels inside 1280x800');
    eq(report.rightClip, [], 'no clipped controls at 1280');
    shots.push(await shot('10-main-1280.png'));
    await $click('#write-btn');
    await waitFor("!!document.querySelector('#compose-layer .sheet')", 'compose opens at 1280');
    const sheet = await evalVal("(() => { const n = document.querySelector('#compose-layer .sheet'); const r = n.getBoundingClientRect(); const body = n.querySelector('.sheet-body'); const cs = getComputedStyle(body); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: innerWidth, h: innerHeight, bodyClient: body.clientHeight, bodyScroll: body.scrollHeight, overflowY: cs.overflowY }; })()");
    assert(sheet.top >= -1 && sheet.bottom <= sheet.h + 1 && sheet.left >= -1 && sheet.right <= sheet.w + 1, 'sheet stays inside 1280x800: ' + JSON.stringify(sheet));
    assert(sheet.bodyScroll <= sheet.bodyClient + 2 || ['auto', 'scroll'].includes(sheet.overflowY), 'tall composer body is scrollable if needed: ' + JSON.stringify(sheet));
    shots.push(await shot('11-compose-1280.png'));
    await $click('#compose-layer [data-compose-close]');
    await waitFor("!document.querySelector('#compose-layer')", 'fresh composer closes without confirm');
  });

  await test('keyboard: Ctrl+K focuses search, N opens composer, Esc closes an untouched draft', async () => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(120);
    // 用页面内合成事件验证应用快捷键；无头浏览器会把部分 Ctrl 组合键吞到浏器层。
    await evalVal("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))");
    await waitFor("document.activeElement && document.activeElement.id === 'search-input'", 'Ctrl+K focuses search');
    await evalVal("document.activeElement.blur()");
    await evalVal("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }))");
    await waitFor("!!document.querySelector('#compose-layer')", 'N opens composer when not typing');
    await evalVal("document.querySelector('#compose-layer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await waitFor("!document.querySelector('#compose-layer')", 'Esc closes untouched composer');
  });

  await test('no runtime exceptions, console errors, failed assets or CSP violations', async () => {
    await sleep(250);
    eq(runtimeErrors, [], 'uncaught page exceptions');
    eq(consoleErrors, [], 'console.error output');
    eq(logErrors, [], 'browser log errors');
    eq(badRequests, [], 'failed/forbidden static asset requests');
    eq((await evalVal('window.__mnTest.snapshot()')).docCount, 19, 'formal doc count ends at 19');
  });
}

async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('PASS ' + name + ' (' + (Date.now() - started) + 'ms)');
  } catch (err) {
    const message = err && err.stack ? err.stack : String(err);
    results.push({ name, ok: false, error: message });
    console.log('FAIL ' + name + ' :: ' + (err && err.message ? err.message : String(err)));
    try {
      if (cdp) {
        const out = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
        await fsp.writeFile(path.join(ARTIFACTS, 'failure-' + (results.length) + '.png'), Buffer.from(out.data, 'base64'));
      }
    } catch (e) {}
  }
}

try {
  await main();
} catch (err) {
  results.push({ name: 'harness', ok: false, error: err && err.stack ? err.stack : String(err) });
  console.log('FAIL harness :: ' + (err && err.message ? err.message : String(err)));
} finally {
  try { await fsp.writeFile(path.join(ARTIFACTS, 'ui-report.json'), JSON.stringify({ results, runtimeErrors, consoleErrors, logErrors, badRequests, shots }, null, 2)); } catch (e) {}
  try { if (cdp) cdp.close(); } catch (e) {}
  try { if (edge && edge.pid) { spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); await sleep(300); } } catch (e) {}
  try { server.close(); } catch (e) {}
  const passed = results.filter((r) => r.ok).length;
  console.log('RESULT ' + (results.length > 0 && passed === results.length ? 'PASS' : 'FAIL') + ' (' + passed + '/' + results.length + ' checks)');
  console.log('SCREENSHOTS ' + ARTIFACTS);
  // Keep the profile for inspection; deleting it is a separate, explicitly approved cleanup.
  process.exitCode = results.length > 0 && passed === results.length ? 0 : 1;
}
