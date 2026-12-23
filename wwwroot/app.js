/* 记忆本 · Memory Notebook — local UI, no network, no framework. */
(function () {
  'use strict';

  var TYPE_META = {
    decision: {
      label: '决策', cls: 'type-decision', icon: 'diamond', hint: '当时怎么定的',
      desc: '当时怎么定的，为什么这么定。',
      placeholder: '写下当时的背景、定下的决定和理由。以后回看，它能帮你少纠结一次。'
    },
    lesson: {
      label: '教训', cls: 'type-lesson', icon: 'lesson', hint: '踩坑后的经验',
      desc: '踩过坑后留下的经验，下次不再交学费。',
      placeholder: '发生了什么问题？根因是什么？下次遇到类似情况，具体该怎么做？'
    },
    journal: {
      label: '日志', cls: 'type-journal', icon: 'journal', hint: '按天记下的过程',
      desc: '按天记录的过程，方便回看和复盘。',
      placeholder: '记下今天的过程、进展和想法。不用完整，真实就好。'
    },
    project: { label: '项目', cls: 'type-project', icon: 'folder', hint: '按项目归档', desc: '按项目归档的背景、进展与索引。' },
    index: { label: '索引', cls: 'type-other', icon: 'archive', hint: '目录索引' },
    profile: { label: '画像', cls: 'type-other', icon: 'archive', hint: '自我画像' },
    other: { label: '记忆', cls: 'type-other', icon: 'book', hint: '其他记录', desc: '其他类型的记录。' }
  };
  var COMPOSE_TYPES = ['decision', 'lesson', 'journal'];
  var SORT_OPTIONS = [
    ['updated', '最近更新'], ['created', '最早创建'], ['title', '标题顺序'], ['confidence', '把握程度']
  ];
  var SORT_LABELS = { updated: '最近更新', created: '最早创建', title: '标题顺序', confidence: '把握程度' };
  var GROUPS = [
    { id: 'decision', icon: 'diamond', label: '决策', cls: 'type-decision', limit: 3, children: 'topics' },
    { id: 'lesson', icon: 'lesson', label: '教训', cls: 'type-lesson', limit: 2, children: 'topics' },
    { id: 'journal', icon: 'journal', label: '日志', cls: 'type-journal', limit: 2, children: 'months' },
    { id: 'project', icon: 'folder', label: '项目笔记', cls: 'type-project', limit: 0, children: null },
    { id: 'other', icon: 'archive', label: '库档案', cls: 'type-other', limit: 0, children: null }
  ];
  var STATUS_LABELS = { active: '生效中', superseded: '已被替代', archived: '已归档', draft: '草稿' };
  var SENSITIVITY_LABELS = { private: '私密（private）', public: '公开（public）', internal: '内部（internal）' };

  var state = {
    data: null,
    fatal: null,
    view: { kind: 'all' },
    selectedDoc: null,
    selectedInbox: null,
    search: '',
    sort: 'updated',
    layout: 'comfortable',
    expanded: { decision: false, lesson: false, journal: false },
    loading: false,
    consolidateBusy: null
  };
  var el = {};
  var pendingRequests = new Map();
  var requestSeq = 0;
  var plainCache = new Map();
  var compose = null;
  var searchTimer = null;
  var activeToasts = [];

  /* ------------------------------ small utilities ------------------------------ */
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function escapeAttr(value) { return escapeHtml(value); }
  function escapeRegExp(value) { return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function icon(name, extraClass) {
    return '<svg class="icon ' + (extraClass || '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function clamp(num, lo, hi) { return Math.max(lo, Math.min(hi, num)); }
  function truncate(text, max) {
    var s = String(text || '');
    return s.length > max ? s.slice(0, max) + '…' : s;
  }
  function plural(n, unit) { return String(n) + ' ' + unit; }
  function normalizeRawType(type) {
    var t = String(type == null ? '' : type).trim().toLowerCase();
    return t || 'other';
  }
  function docTypeKey(doc) {
    var t = normalizeRawType(doc && doc.type);
    if (t === 'decision' || t === 'lesson' || t === 'journal' || t === 'project') return t;
    return 'other';
  }
  function docMeta(doc) {
    var t = normalizeRawType(doc && doc.type);
    return TYPE_META[t] || TYPE_META.other;
  }
  function docTypeClass(doc) { return docMeta(doc).cls; }
  function docStatusLabel(status) { return STATUS_LABELS[status] || status || ''; }
  function confidenceOf(doc) {
    var c = doc && doc.confidence;
    return (typeof c === 'number' && isFinite(c)) ? clamp(c, 0, 1) : null;
  }
  function formatDate(value) {
    if (!value) return '—';
    var raw = String(value).trim().replace(/^["']+|["']+$/g, '');
    var m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[1] + '.' + m[2] + '.' + m[3] : raw;
  }
  function formatDateTime(value) {
    if (!value) return '—';
    var raw = String(value).trim().replace(/^["']+|["']+$/g, '');
    var m = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!m) return raw;
    return m[1] + '.' + m[2] + '.' + m[3] + (m[4] ? ' ' + m[4] + ':' + m[5] : '');
  }
  function formatMonth(ym) {
    var m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
    return m ? m[1] + ' 年 ' + parseInt(m[2], 10) + ' 月' : String(ym || '');
  }
  function timeValue(value) {
    if (!value) return 0;
    var t = Date.parse(String(value));
    return isNaN(t) ? 0 : t;
  }
  function topicListFromDocs() {
    if (!state.data) return [];
    var map = {};
    state.data.docs.forEach(function (d) {
      if (!d.topic) return;
      map[d.topic] = (map[d.topic] || 0) + 1;
    });
    return Object.keys(map).map(function (name) { return { name: name, count: map[name] }; })
      .sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'); });
  }

  /* ------------------------------ host bridge ------------------------------ */
  function hasBridge() {
    return !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');
  }
  function initBridge() {
    if (!hasBridge()) return;
    window.chrome.webview.addEventListener('message', function (event) {
      var msg = event.data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch (e) { return; }
      }
      if (!msg || msg.v !== 1 || typeof msg.id !== 'string') return;
      var pending = pendingRequests.get(msg.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingRequests.delete(msg.id);
      if (msg.ok) {
        pending.resolve(msg.result || {});
      } else {
        var err = new Error((msg.error && msg.error.message) ? msg.error.message : '操作没有成功，请重试。');
        err.code = msg.error && msg.error.code;
        pending.reject(err);
      }
    });
  }
  function request(method, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!hasBridge()) {
        reject(new Error('没有连接到记忆本桌面程序。'));
        return;
      }
      var id = 'r' + (++requestSeq) + '-' + Date.now();
      var timer = null;
      if (timeoutMs !== 0) {
        timer = setTimeout(function () {
          if (pendingRequests.has(id)) {
            pendingRequests.delete(id);
            reject(new Error('操作等待超时了，请稍后重试。'));
          }
        }, timeoutMs || 95000);
      }
      pendingRequests.set(id, { resolve: resolve, reject: reject, timer: timer });
      try {
        window.chrome.webview.postMessage(JSON.stringify({ v: 1, id: id, method: method, payload: payload || {} }));
      } catch (e) {
        clearTimeout(timer);
        pendingRequests.delete(id);
        reject(new Error('无法把请求交给记忆本主程序。'));
      }
    });
  }

  /* ------------------------------ data helpers ------------------------------ */
  function applyState(next) {
    if (!next) return;
    state.data = next;
    state.fatal = null;
    plainCache.clear();
    if (state.selectedDoc && !(next.docs || []).some(function (d) { return d.uid === state.selectedDoc; })) state.selectedDoc = null;
    if (state.selectedInbox && !(next.pending || []).some(function (p) { return p.id === state.selectedInbox; })) state.selectedInbox = null;
  }
  function countsByGroup() {
    var counts = { decision: 0, lesson: 0, journal: 0, project: 0, other: 0 };
    if (!state.data) return counts;
    state.data.docs.forEach(function (d) { counts[docTypeKey(d)] += 1; });
    return counts;
  }
  function searchTokens() {
    return state.search.trim().toLowerCase().split(/\s+/).filter(function (t) { return t.length > 0; });
  }
  function plainBody(doc) {
    if (!doc) return '';
    var key = doc.uid || '';
    if (plainCache.has(key)) return plainCache.get(key);
    var s = String(doc.body || '');
    s = s.replace(/```[\s\S]*?```/g, ' ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+[.)]\s+/gm, '')
      .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ')
      .replace(/\|/g, ' ')
      .replace(/[*_~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    plainCache.set(key, s);
    return s;
  }
  function docHaystack(doc) {
    return [doc.title || '', plainBody(doc), (doc.tags || []).join(' '), doc.topic || '', doc.project || '', doc.uid || '', doc.type || '']
      .join('\n').toLowerCase();
  }
  function matchesTokens(doc, tokens) {
    if (!tokens.length) return true;
    var hay = docHaystack(doc);
    return tokens.every(function (t) { return hay.indexOf(t) >= 0; });
  }
  function highlightText(text, tokens) {
    var s = String(text == null ? '' : text);
    if (!tokens || !tokens.length) return escapeHtml(s);
    var list = tokens.filter(Boolean).map(escapeRegExp).sort(function (a, b) { return b.length - a.length; });
    if (!list.length) return escapeHtml(s);
    var re = new RegExp('(' + list.join('|') + ')', 'gi');
    var out = '', last = 0, m;
    while ((m = re.exec(s)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out += escapeHtml(s.slice(last, m.index)) + '<mark>' + escapeHtml(m[0]) + '</mark>';
      last = m.index + m[0].length;
      if (last >= s.length) break;
    }
    return out + escapeHtml(s.slice(last));
  }
  function makeExcerpt(doc, tokens, limit) {
    var plain = plainBody(doc);
    if (!plain) return '';
    var start = 0;
    if (tokens && tokens.length) {
      var lower = plain.toLowerCase(), best = -1;
      tokens.forEach(function (t) {
        var idx = lower.indexOf(t);
        if (idx >= 0 && (best < 0 || idx < best)) best = idx;
      });
      if (best > Math.floor(limit * 0.5)) start = Math.max(0, best - Math.floor(limit * 0.28));
    }
    var text = plain.slice(start, start + limit);
    if (start > 0) text = '…' + text;
    if (start + limit < plain.length) text += '…';
    return highlightText(text, tokens);
  }
  function compareDocs(a, b) {
    var va, vb;
    if (state.sort === 'title') return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
    if (state.sort === 'confidence') {
      var ca = confidenceOf(a), cb = confidenceOf(b);
      if (ca !== cb) return (cb == null ? -1 : cb) - (ca == null ? -1 : ca);
      return timeValue(b.updated || b.created) - timeValue(a.updated || a.created);
    }
    if (state.sort === 'created') {
      va = timeValue(a.created || a.updated); vb = timeValue(b.created || b.updated);
      if (va !== vb) return va - vb;
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
    }
    va = timeValue(a.updated || a.created); vb = timeValue(b.updated || b.created);
    if (va !== vb) return vb - va;
    return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
  }
  function filteredDocs() {
    if (!state.data) return [];
    var docs = state.data.docs.slice();
    var view = state.view;
    if (view.kind === 'type') docs = docs.filter(function (d) { return docTypeKey(d) === view.type; });
    else if (view.kind === 'topic') docs = docs.filter(function (d) { return normalizeRawType(d.type) === view.type && d.topic === view.topic; });
    else if (view.kind === 'month') docs = docs.filter(function (d) { return normalizeRawType(d.type) === 'journal' && String(d.created || '').slice(0, 7) === view.month; });
    var tokens = searchTokens();
    if (tokens.length) docs = docs.filter(function (d) { return matchesTokens(d, tokens); });
    docs.sort(compareDocs);
    return docs;
  }
  function topicItems(type) {
    if (!state.data) return [];
    var map = {};
    state.data.docs.forEach(function (d) {
      if (docTypeKey(d) !== type || !d.topic) return;
      map[d.topic] = (map[d.topic] || 0) + 1;
    });
    return Object.keys(map).map(function (name) { return { name: name, count: map[name] }; })
      .sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'); });
  }
  function monthItems() {
    if (!state.data) return [];
    var map = {};
    state.data.docs.forEach(function (d) {
      if (normalizeRawType(d.type) !== 'journal') return;
      var key = String(d.created || d.updated || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(key)) return;
      map[key] = (map[key] || 0) + 1;
    });
    return Object.keys(map).sort().reverse().map(function (name) { return { name: name, count: map[name] }; });
  }

  /* ------------------------------ markdown (safe, local) ------------------------------ */
  function inlineMd(text) {
    var codes = [];
    var s = String(text == null ? '' : text).replace(/`([^`]+)`/g, function (m, code) {
      codes.push(code);
      return '\u0000C' + (codes.length - 1) + '\u0000';
    });
    s = escapeHtml(s);
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, function (m, label, url) {
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '<strong>$1</strong>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/\u0000C(\d+)\u0000/g, function (m, idx) {
      return '<code>' + escapeHtml(codes[parseInt(idx, 10)] || '') + '</code>';
    });
    return s;
  }
  function mdPlain(text) {
    return String(text || '').replace(/[*_`~]/g, '').trim();
  }
  function isTableSep(line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line || '');
  }
  function tableCells(row) {
    var s = String(row || '').trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }
  function isBlockStart(line, lines, idx) {
    if (/^\s*```/.test(line)) return true;
    if (/^\s{0,3}#{1,6}\s+/.test(line)) return true;
    if (/^\s{0,3}>\s?/.test(line)) return true;
    if (/^\s*([-*+])\s+/.test(line)) return true;
    if (/^\s*\d+[.)]\s+/.test(line)) return true;
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return true;
    if (line.indexOf('|') >= 0 && idx + 1 < lines.length && isTableSep(lines[idx + 1])) return true;
    return false;
  }
  function renderMarkdown(markdown, options) {
    options = options || {};
    var lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    var out = [], i = 0, skippedTitle = false;
    while (i < lines.length) {
      var line = lines[i];
      if (line.trim() === '') { i++; continue; }

      if (/^\s*```/.test(line)) {
        i++;
        var code = [];
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
        if (i < lines.length) i++;
        out.push('<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>');
        continue;
      }

      var hm = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (hm) {
        var level = hm[1].length;
        if (level === 1 && options.title && !skippedTitle && mdPlain(hm[2]) === mdPlain(options.title)) {
          skippedTitle = true;
          i++;
          continue;
        }
        skippedTitle = true;
        var tag = level <= 2 ? 'h2' : (level === 3 ? 'h3' : 'h4');
        out.push('<' + tag + '>' + inlineMd(hm[2]) + '</' + tag + '>');
        i++;
        continue;
      }

      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

      if (line.indexOf('|') >= 0 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        var header = tableCells(line);
        var aligns = tableCells(lines[i + 1]).map(function (cell) {
          if (cell.charAt(0) === ':' && cell.charAt(cell.length - 1) === ':') return 'center';
          if (cell.charAt(cell.length - 1) === ':') return 'right';
          return 'left';
        });
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() !== '' && lines[i].indexOf('|') >= 0) { rows.push(tableCells(lines[i])); i++; }
        var thead = header.map(function (c, idx) { return '<th style="text-align:' + (aligns[idx] || 'left') + '">' + inlineMd(c) + '</th>'; }).join('');
        var tbody = rows.map(function (r) {
          return '<tr>' + header.map(function (_, idx) { return '<td style="text-align:' + (aligns[idx] || 'left') + '">' + inlineMd(r[idx] || '') + '</td>'; }).join('') + '</tr>';
        }).join('');
        out.push('<div class="table-wrap"><table><thead><tr>' + thead + '</tr></thead><tbody>' + tbody + '</tbody></table></div>');
        continue;
      }

      if (/^\s{0,3}>\s?/.test(line)) {
        var quote = [];
        while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) { quote.push(lines[i].replace(/^\s{0,3}>\s?/, '')); i++; }
        out.push('<blockquote>' + renderMarkdown(quote.join('\n'), {}) + '</blockquote>');
        continue;
      }

      if (/^\s*([-*+])\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
        var ordered = /^\s*\d+[.)]\s+/.test(line);
        var itemRe = ordered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
        var items = [];
        while (i < lines.length) {
          var lm = lines[i].match(itemRe);
          if (lm) { items.push(lm[1]); i++; continue; }
          if (lines[i].trim() === '' && i + 1 < lines.length && itemRe.test(lines[i + 1])) { i++; continue; }
          break;
        }
        var li = items.map(function (it) {
          var task = '';
          var tm = it.match(/^\[([ xX])\]\s+(.*)$/);
          if (tm) {
            task = '<span class="task-box">' + (tm[1].toLowerCase() === 'x' ? '☑' : '☐') + '</span> ';
            it = tm[2];
          }
          return '<li>' + task + inlineMd(it) + '</li>';
        }).join('');
        out.push('<' + (ordered ? 'ol' : 'ul') + '>' + li + '</' + (ordered ? 'ol' : 'ul') + '>');
        continue;
      }

      var para = [];
      while (i < lines.length && lines[i].trim() !== '' && !(para.length > 0 && isBlockStart(lines[i], lines, i))) {
        para.push(lines[i].trim());
        i++;
      }
      if (para.length) out.push('<p>' + para.map(inlineMd).join('<br>') + '</p>');
      else i++;
    }
    return out.join('\n');
  }

  /* ------------------------------ top bar / sidebar ------------------------------ */
  function updateSearchUI() {
    var hasValue = el.searchInput.value.length > 0;
    el.searchBox.classList.toggle('has-value', hasValue);
  }
  function renderChrome() {
    var data = state.data;
    if (!data) {
      el.libraryPath.textContent = state.fatal ? '未连接' : '正在读取…';
      el.libraryPill.title = state.fatal ? '切换记忆库（当前问题：' + state.fatal + '）' : '切换记忆库';
      el.healthDot.className = 'health-dot' + (state.fatal ? ' bad' : '');
      el.writeBtn.disabled = true;
      el.searchInput.disabled = true;
    } else {
      el.libraryPath.textContent = data.root || '记忆库';
      el.libraryPill.title = '切换记忆库（当前位置：' + (data.root || '') + '）';
      var ok = data.health && data.health.ok;
      el.healthDot.className = 'health-dot' + (ok ? '' : ' warn');
      el.writeBtn.disabled = false;
      el.searchInput.disabled = false;
    }
    el.refreshBtn.classList.toggle('spinning', !!state.loading);
    el.refreshBtn.disabled = !!state.loading;
  }
  function skeletonTree() {
    return '<div class="skeleton" style="width:42%;height:10px;margin-bottom:15px"></div>' +
      '<div class="skeleton" style="width:88%"></div><div class="skeleton" style="width:76%"></div>' +
      '<div class="skeleton" style="width:82%"></div><div class="skeleton" style="width:66%"></div>' +
      '<div class="skeleton" style="width:58%;margin-top:22px"></div><div class="skeleton" style="width:72%"></div>';
  }
  function treeRowHtml(opts) {
    return '<button type="button" class="tree-row ' + opts.cls + (opts.active ? ' active' : '') + '" data-filter-kind="' + opts.kind + '"' +
      (opts.type ? ' data-type="' + escapeAttr(opts.type) + '"' : '') +
      (opts.topic ? ' data-topic="' + escapeAttr(opts.topic) + '"' : '') +
      (opts.month ? ' data-month="' + escapeAttr(opts.month) + '"' : '') +
      ' aria-current="' + (opts.active ? 'page' : 'false') + '">' +
      '<span class="tree-icon-wrap">' + icon(opts.icon) + '</span>' +
      '<span class="tree-label">' + opts.label + '</span>' +
      '<span class="tree-count' + (opts.alert ? ' alert' : '') + '">' + opts.count + '</span>' +
      '</button>';
  }
  function renderSidebar() {
    if (!state.data) {
      el.treeRoot.innerHTML = state.fatal ? '' : skeletonTree();
      return;
    }
    var counts = countsByGroup();
    var view = state.view;
    var html = '<section class="tree-section"><div class="tree-section-title">记忆地图</div>';
    html += treeRowHtml({ kind: 'all', cls: 'type-all', icon: 'book', label: '全部记忆', count: state.data.docs.length, active: view.kind === 'all' });
    GROUPS.forEach(function (g) {
      var items = g.children === 'topics' ? topicItems(g.id) : (g.children === 'months' ? monthItems() : []);
      var expanded = !!state.expanded[g.id];
      var canExpand = items.length > g.limit && g.limit > 0;
      html += '<div class="tree-group"><div class="tree-group-head">';
      html += treeRowHtml({ kind: 'type', type: g.id, cls: g.cls, icon: g.icon, label: g.label, count: counts[g.id], active: view.kind === 'type' && view.type === g.id });
      if (canExpand) {
        html += '<button type="button" class="expand-btn" data-expand="' + g.id + '" aria-expanded="' + (expanded ? 'true' : 'false') + '" aria-label="' + (expanded ? '收起' : '展开') + g.label + '子项" title="' + (expanded ? '收起' : '展开全部') + '">' + icon('chevron') + '</button>';
      }
      html += '</div>';
      if (canExpand) {
        var shown = expanded ? items : items.slice(0, g.limit);
        html += '<div class="tree-children">';
        shown.forEach(function (it) {
          if (g.children === 'topics') {
            var active = view.kind === 'topic' && view.type === g.id && view.topic === it.name;
            html += '<button type="button" class="tree-child ' + g.cls + (active ? ' active' : '') + '" data-filter-kind="topic" data-type="' + escapeAttr(g.id) + '" data-topic="' + escapeAttr(it.name) + '" aria-current="' + (active ? 'page' : 'false') + '" title="' + escapeAttr(it.name) + '"><span class="child-dot"></span><span class="child-label">' + escapeHtml(it.name) + '</span><span class="child-count">' + it.count + '</span></button>';
          } else {
            var activeMonth = view.kind === 'month' && view.month === it.name;
            html += '<button type="button" class="tree-child is-month ' + g.cls + (activeMonth ? ' active' : '') + '" data-filter-kind="month" data-month="' + escapeAttr(it.name) + '" aria-current="' + (activeMonth ? 'page' : 'false') + '"><span class="child-dot"></span><span class="child-label">' + escapeHtml(formatMonth(it.name)) + '</span><span class="child-count">' + it.count + '</span></button>';
          }
        });
        if (expanded) {
          html += '<button type="button" class="tree-more" data-expand="' + g.id + '" aria-expanded="true">收起' + (g.children === 'months' ? '月份' : '主题') + icon('chevron') + '</button>';
        } else {
          html += '<button type="button" class="tree-more" data-expand="' + g.id + '" aria-expanded="false">展开其余 ' + (items.length - g.limit) + ' 个' + (g.children === 'months' ? '月份' : '主题') + icon('chevron') + '</button>';
        }
        html += '</div>';
      }
      html += '</div>';
    });
    html += '</section><div class="tree-divider"></div>';
    var pendingCount = state.data.pending.length;
    html += treeRowHtml({
      kind: 'inbox', cls: 'type-inbox', icon: 'inbox', label: '收件箱 <em>待整理</em>',
      count: pendingCount, alert: pendingCount > 0, active: view.kind === 'inbox'
    });
    el.treeRoot.innerHTML = html;
  }
  function renderSideFoot() {
    if (!state.data) {
      var cls = state.fatal ? 'bad' : '';
      el.sideFoot.innerHTML = '<button type="button" class="status-btn ' + cls + '" id="status-btn"><span class="status-dot"></span><span class="status-text">' + (state.fatal ? '没有连接到记忆库' : '正在检查记忆库…') + '</span></button><p class="status-note">新笔记先到收件箱，整理后进入正式记忆。</p>';
      return;
    }
    var health = state.data.health || {};
    var ok = !!health.ok;
    var label = ok ? '记忆库校验通过' : '校验有提醒，点这里看';
    el.sideFoot.innerHTML = '<button type="button" class="status-btn ' + (ok ? 'ok' : 'warn') + '" id="status-btn" title="' + escapeAttr(health.summary || '') + '"><span class="status-dot"></span><span class="status-text">' + label + '</span>' + icon('arrow-right') + '</button>' +
      '<p class="status-note">正式记忆只读浏览；新笔记先到收件箱，整理后进入正式记忆。</p>';
  }

  /* ------------------------------ main column ------------------------------ */
  function renderAtlas(counts) {
    var pending = state.data.pending.length;
    var total = state.data.docs.length;
    var tiles = ['decision', 'lesson', 'journal'].map(function (type) {
      var meta = TYPE_META[type];
      return '<button type="button" class="atlas-type ' + meta.cls + '" data-filter-kind="type" data-type="' + type + '">' +
        '<span class="atlas-type-top"><span class="atlas-type-label">' + icon(meta.icon) + escapeHtml(meta.label) + '</span><span class="atlas-type-arrow">' + icon('arrow-right') + '</span></span>' +
        '<span class="atlas-type-bottom"><strong class="atlas-type-count">' + counts[type] + '</strong><span class="atlas-type-desc">' + escapeHtml(meta.hint) + '</span></span>' +
        '</button>';
    }).join('');
    var inboxBtn = pending > 0
      ? '<button type="button" class="atlas-inbox" data-action="go-inbox"><span class="inbox-dot"></span>收件箱还有 <strong>' + pending + '</strong> 条待整理' + icon('arrow-right') + '</button>'
      : '<button type="button" class="atlas-inbox empty" data-action="go-inbox"><span class="inbox-dot"></span>收件箱已清空' + icon('arrow-right') + '</button>';
    return '<section class="atlas" aria-label="记忆地图总览">' +
      '<div class="atlas-head"><div><div class="atlas-kicker">记忆地图</div><h2 class="atlas-title">每个想法，都有它的位置。</h2>' +
      '<p class="atlas-desc">' + counts.decision + ' 条决策、' + counts.lesson + ' 条教训、' + counts.journal + ' 篇日志，已经按类型和主题摆好位置。</p></div>' + inboxBtn + '</div>' +
      '<div class="atlas-types">' + tiles + '</div>' +
      '<div class="atlas-foot"><div class="atlas-more">' +
      '<button type="button" data-filter-kind="type" data-type="project">' + icon('folder') + '项目笔记 <strong>' + counts.project + '</strong></button>' +
      '<button type="button" data-filter-kind="type" data-type="other">' + icon('archive') + '索引与画像 <strong>' + counts.other + '</strong></button>' +
      '</div><span class="atlas-total">共 ' + total + ' 篇正式记忆</span></div>' +
      '</section>';
  }
  function renderCard(doc, tokens) {
    var meta = docMeta(doc);
    var tags = (doc.tags || []).filter(Boolean);
    var visibleTags = tags.slice(0, 3);
    var more = tags.length - visibleTags.length;
    var conf = confidenceOf(doc);
    var selected = state.selectedDoc === doc.uid;
    var chips = '';
    if (doc.isStale) chips += '<span class="status-chip review">到期待复核</span>';
    var status = String(doc.status || 'active').toLowerCase();
    if (status && status !== 'active') chips += '<span class="status-chip archived">' + escapeHtml(docStatusLabel(status)) + '</span>';
    var excerpt = makeExcerpt(doc, tokens, 150);
    var date = doc.updated || doc.created;
    var topic = doc.topic ? '<span class="topic-chip" title="主题：' + escapeAttr(doc.topic) + '">' + escapeHtml(doc.topic) + '</span>' : '';
    var html = '<article class="mem-card ' + meta.cls + (selected ? ' selected' : '') + '" role="button" tabindex="0" data-uid="' + escapeAttr(doc.uid) + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
      '<div class="card-top"><span class="type-pill ' + meta.cls + '">' + icon(meta.icon) + escapeHtml(meta.label) + '</span>' + topic + chips +
      (date ? '<span class="card-date">' + escapeHtml(formatDate(date)) + '</span>' : '') + '</div>' +
      '<h3 class="card-title">' + highlightText(doc.title || '未命名记忆', tokens) + '</h3>' +
      (excerpt ? '<p class="card-excerpt">' + excerpt + '</p>' : '<p class="card-excerpt no-body">这篇记忆没有正文摘录。</p>');
    if (tags.length || conf != null) {
      html += '<div class="card-foot"><div class="tag-list">' +
        visibleTags.map(function (t) { return '<span class="tag">' + escapeHtml(t) + '</span>'; }).join('') +
        (more > 0 ? '<span class="tag more">+' + more + '</span>' : '') +
        '</div>';
      if (conf != null) {
        html += '<span class="conf" title="把握程度"><span class="conf-bar"><span class="conf-fill" style="width:' + Math.round(conf * 100) + '%"></span></span><span>把握</span><strong>' + Math.round(conf * 100) + '%</strong></span>';
      }
      html += '</div>';
    }
    html += '</article>';
    return html;
  }
  function emptyStateHtml(opts) {
    return '<div class="empty-state"><div class="empty-art">' + icon(opts.icon) + '</div><h3>' + opts.title + '</h3><p>' + opts.text + '</p><div class="empty-actions">' + (opts.actions || '') + '</div></div>';
  }
  function crumbsHtml(crumbs) {
    return crumbs.map(function (c, idx) {
      return (idx > 0 ? '<span class="crumb-sep">/</span>' : '') + '<span' + (idx === crumbs.length - 1 ? ' class="crumb-current"' : '') + '>' + escapeHtml(c) + '</span>';
    }).join('');
  }
  function viewInfo(docs) {
    var view = state.view, total = state.data.docs.length, n = docs.length;
    var q = state.search.trim();
    if (q) {
      var scope = '全部记忆';
      if (view.kind === 'type') scope = TYPE_META[view.type] ? TYPE_META[view.type].label : '全部记忆';
      else if (view.kind === 'topic') scope = view.topic;
      else if (view.kind === 'month') scope = formatMonth(view.month);
      return { crumbs: ['记忆库', scope, '搜索'], title: '搜索 “' + truncate(q, 22) + '”', subtitle: '在' + scope + '里找到 ' + n + ' 篇相关的正式记忆。' };
    }
    if (view.kind === 'type') {
      var meta = TYPE_META[view.type] || TYPE_META.other;
      var titleMap = { project: '项目笔记', other: '库档案' };
      var title = titleMap[view.type] || meta.label;
      return { crumbs: ['记忆库', title], title: title, subtitle: n + ' 篇 · ' + (meta.desc || '') };
    }
    if (view.kind === 'topic') {
      var tm = TYPE_META[view.type] || TYPE_META.other;
      return { crumbs: ['记忆库', tm.label, view.topic], title: view.topic, subtitle: n + ' 篇' + tm.label + ' · 都归在主题「' + view.topic + '」下。' };
    }
    if (view.kind === 'month') {
      var mLabel = formatMonth(view.month);
      return { crumbs: ['记忆库', '日志', mLabel], title: mLabel, subtitle: n + ' 篇日志 · 按日期记录的过程与复盘。' };
    }
    var last = state.data.stats && state.data.stats.lastUpdated;
    return {
      crumbs: ['记忆库', '全部记忆'], title: '全部记忆',
      subtitle: total > 0 ? total + ' 篇正式记忆 · 最近更新 ' + formatDate(last) : '还没有正式记忆，写下第一条吧。'
    };
  }
  function renderMain() {
    if (state.fatal) {
      el.mainContent.innerHTML = '<div class="fatal-state"><div class="fatal-badge">' + icon('alert') + '</div><h2>没能打开记忆库</h2>' +
        '<div class="fatal-msg">' + escapeHtml(state.fatal) + '</div>' +
        '<p class="fatal-hint">请选择一个记忆库文件夹：里面要同时有 <code>memory/</code> 和 <code>scripts/mem.py</code>。选好后记忆本会记住位置，下次直接打开它。也可以在启动前设置环境变量 <code>MEMORY_NOTEBOOK_ROOT</code>。</p>' +
        '<div class="fatal-actions"><button type="button" class="btn btn-primary" data-action="choose-root">' + icon('folder') + '选择记忆库文件夹</button>' +
        '<button type="button" class="btn btn-secondary" data-action="retry-boot">' + icon('refresh') + '再试一次</button></div></div>';
      return;
    }
    if (!state.data) {
      el.mainContent.innerHTML = '<div class="boot-state"><img class="boot-mark" src="app.ico" alt=""><div>正在翻开记忆本…</div></div>';
      return;
    }
    if (state.view.kind === 'inbox') { renderInbox(); return; }

    var docs = filteredDocs();
    var tokens = searchTokens();
    var info = viewInfo(docs);
    var counts = countsByGroup();
    var total = state.data.docs.length;
    var showAtlas = state.view.kind === 'all' && !state.search.trim() && total > 0;
    var sorting = '<div class="sort-wrap"><select id="sort-select" aria-label="排序方式">' +
      SORT_OPTIONS.map(function (opt) { return '<option value="' + opt[0] + '"' + (state.sort === opt[0] ? ' selected' : '') + '>' + opt[1] + '</option>'; }).join('') +
      '</select>' + icon('chevron') + '</div>' +
      '<div class="view-toggle" role="group" aria-label="列表密度">' +
      '<button type="button" class="view-btn text' + (state.layout === 'comfortable' ? ' active' : '') + '" data-layout="comfortable" aria-pressed="' + (state.layout === 'comfortable' ? 'true' : 'false') + '" title="舒适视图，显示两行摘要">舒适</button>' +
      '<button type="button" class="view-btn text' + (state.layout === 'compact' ? ' active' : '') + '" data-layout="compact" aria-pressed="' + (state.layout === 'compact' ? 'true' : 'false') + '" title="紧凑视图，一屏看到更多">紧凑</button>' +
      '</div>';
    var html = '<header class="content-head"><div class="content-head-text"><div class="eyebrow">' + crumbsHtml(info.crumbs) + '</div>' +
      '<h1 class="content-title">' + escapeHtml(info.title) + '</h1><p class="content-sub">' + escapeHtml(info.subtitle) + '</p></div>' +
      '<div class="head-tools">' + sorting + '</div></header>';
    if (showAtlas) html += renderAtlas(counts);

    var listTitle = state.search.trim() ? '搜索结果' : (SORT_LABELS[state.sort] || '记忆条目');
    html += '<div class="list-head"><h2 class="list-title">' + listTitle + '</h2><span class="list-count">共 ' + docs.length + ' 篇</span></div>';
    if (docs.length === 0) {
      if (total === 0) {
        html += emptyStateHtml({
          icon: 'book', title: '记忆库还是空的',
          text: '从第一条决策、教训或日志开始。你写下的每条记忆，都会先到收件箱，整理后再进入正式分区。',
          actions: '<button type="button" class="btn btn-primary" data-action="open-compose">' + icon('pen') + '写第一条记忆</button>'
        });
      } else if (state.search.trim()) {
        html += emptyStateHtml({
          icon: 'search', title: '没有找到相关的记忆',
          text: '试试更短的关键词，或者换个说法。标题、正文、标签和主题都能搜。',
          actions: '<button type="button" class="btn btn-primary" data-action="clear-search">清空搜索</button><button type="button" class="btn btn-secondary" data-action="clear-filters">回到全部记忆</button>'
        });
      } else {
        html += emptyStateHtml({
          icon: 'archive', title: '这个分区还没有记录',
          text: '这里还没有符合条件的正式记忆。可以换一个分区看看，或者写一条新的。',
          actions: '<button type="button" class="btn btn-primary" data-action="open-compose">' + icon('pen') + '写一条记忆</button><button type="button" class="btn btn-secondary" data-action="clear-filters">回到全部记忆</button>'
        });
      }
    } else {
      html += '<div class="mem-list' + (state.layout === 'compact' ? ' compact' : '') + '">' + docs.map(function (d) { return renderCard(d, tokens); }).join('') + '</div>';
    }
    el.mainContent.innerHTML = html;
  }
  function renderInbox() {
    var pending = state.data.pending || [];
    var busy = state.consolidateBusy;
    var btn = '';
    if (pending.length > 0) {
      btn = '<button type="button" class="btn btn-amber btn-sm" data-action="consolidate"' + (busy ? ' disabled' : '') + ' title="先看只读预览，再确认是否入库">' +
        (busy ? '<span class="spinner"></span>' + (busy === 'preview' ? '正在生成预览…' : '正在整理入库…') : icon('spark') + '整理入库…') + '</button>';
    }
    var html = '<header class="content-head"><div class="content-head-text"><div class="eyebrow">' +
      crumbsHtml(['记忆库', '收件箱', '待整理']) + '</div><h1 class="content-title">收件箱</h1>' +
      '<p class="content-sub">' + (pending.length > 0 ? pending.length + ' 条待整理 · 新笔记先落在这里，还没进入正式记忆。' : '没有待整理项 · 新笔记会先落在这里，整理后才进入正式记忆。') + '</p></div>' +
      '<div class="head-tools">' + btn + '</div></header>';
    if (pending.length === 0) {
      html += emptyStateHtml({
        icon: 'inbox', title: '收件箱空了',
        text: '新笔记会先落到这里等你整理。现在没有待整理的草稿，正式记忆很干净。',
        actions: '<button type="button" class="btn btn-primary" data-action="open-compose">' + icon('pen') + '写一条新记忆</button><button type="button" class="btn btn-secondary" data-action="clear-filters">回到全部记忆</button>'
      });
      el.mainContent.innerHTML = html;
      return;
    }
    html += '<div class="inbox-banner"><div class="inbox-banner-icon">' + icon('inbox') + '</div><div><p><strong>这里是草稿间。</strong>新笔记只先落在这里，还没进入正式记忆。</p>' +
      '<div class="inbox-steps"><span class="step"><span class="num">1</span>写下</span>' + icon('arrow-right') +
      '<span class="step"><span class="num">2</span>留在收件箱</span>' + icon('arrow-right') +
      '<span class="step"><span class="num">3</span>预览并确认整理，才进入正式分区</span></div></div></div>';
    html += '<div class="inbox-list">' + pending.map(function (p) { return renderInboxCard(p); }).join('') + '</div>';
    el.mainContent.innerHTML = html;
  }
  function renderInboxCard(p) {
    var meta = docMeta(p);
    var tags = (p.tags || []).filter(Boolean);
    var visible = tags.slice(0, 3);
    var more = tags.length - visible.length;
    var conf = confidenceOf(p);
    var selected = state.selectedInbox === p.id;
    var text = String(p.text || '').trim();
    var preview = truncate(text, 260);
    var html = '<article class="inbox-card ' + meta.cls + (selected ? ' selected' : '') + '" role="button" tabindex="0" data-inbox-id="' + escapeAttr(p.id) + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
      '<div class="card-top"><span class="type-pill ' + meta.cls + '">' + icon(meta.icon) + escapeHtml(meta.label) + '</span>' +
      '<span class="status-chip pending">待整理</span>' +
      (p.topic ? '<span class="topic-chip">' + escapeHtml(p.topic) + '</span>' : '') +
      (p.ts ? '<span class="card-date">' + escapeHtml(formatDateTime(p.ts)) + '</span>' : '') + '</div>' +
      '<h3 class="card-title">' + escapeHtml(p.title || '未命名草稿') + '</h3>' +
      '<p class="card-excerpt">' + escapeHtml(preview || '（这篇草稿没有正文）') + '</p>';
    if (tags.length || conf != null) {
      html += '<div class="card-foot"><div class="tag-list">' +
        visible.map(function (t) { return '<span class="tag">' + escapeHtml(t) + '</span>'; }).join('') +
        (more > 0 ? '<span class="tag more">+' + more + '</span>' : '') + '</div>';
      if (conf != null) html += '<span class="conf" title="把握程度"><span class="conf-bar"><span class="conf-fill" style="width:' + Math.round(conf * 100) + '%"></span></span><span>把握</span><strong>' + Math.round(conf * 100) + '%</strong></span>';
      html += '</div>';
    }
    html += '</article>';
    return html;
  }

  /* ------------------------------ right inspector ------------------------------ */
  function guideHtml() {
    var pendingCount = state.data ? state.data.pending.length : 0;
    var pendingTag = pendingCount > 0 ? '<span class="flow-tag">现在有 ' + pendingCount + ' 条待整理</span>' : '<span class="flow-tag">现在很干净</span>';
    return '<div class="insp-head"><span class="insp-kicker">阅读指南</span></div>' +
      '<div class="guide"><h2 class="guide-title">先有记录，<br>再有沉淀。</h2>' +
      '<p class="guide-lead">记忆本把“随手记”和“正式入库”分开，所以正式记忆不会被半成品弄乱。</p>' +
      '<ol class="flow">' +
      '<li><span class="flow-num">1</span><div class="flow-body"><h4>写下一条记忆 <span class="flow-tag">新笔记</span></h4><p>挑一种类型：决策、教训或日志。填上标题和正文，想到什么先记下来。</p></div></li>' +
      '<li><span class="flow-num">2</span><div class="flow-body"><h4>它先住进收件箱 ' + pendingTag + '</h4><p>保存只调用官方 <strong>mem.py add</strong>，追加到当天的 inbox 文件，状态是待整理。</p></div></li>' +
      '<li><span class="flow-num">3</span><div class="flow-body"><h4>整理后，才进入正式记忆</h4><p>看过只读预览再确认，官方 <strong>consolidate</strong> 会按规则把待整理项写入对应分区。</p></div></li>' +
      '</ol>' +
      '<button type="button" class="btn btn-primary guide-cta" data-action="open-compose">' + icon('pen') + (pendingCount > 0 ? '再写一条记忆' : '写下第一条记忆') + '</button>' +
      '<p class="guide-note">' + icon('shield') + '<span>正式记忆在记忆本里只读浏览，避免绕过校验误改元数据。</span></p></div>';
  }
  function metaRows(rows) {
    return rows.filter(function (r) { return r[1] != null && String(r[1]).trim() !== ''; }).map(function (r) {
      return '<dt>' + escapeHtml(r[0]) + '</dt><dd' + (r[2] ? ' class="' + r[2] + '"' : '') + '>' + escapeHtml(r[1]) + '</dd>';
    }).join('');
  }
  function renderDocDetail(doc) {
    var meta = docMeta(doc);
    var tags = (doc.tags || []).filter(Boolean);
    var conf = confidenceOf(doc);
    var status = String(doc.status || 'active').toLowerCase();
    var bodyHtml = renderMarkdown(doc.body || '', { title: doc.title || '' });
    var updated = doc.updated || doc.created;
    var topChips = '<span class="type-pill ' + meta.cls + '">' + icon(meta.icon) + escapeHtml(meta.label) + '</span>';
    if (doc.isStale) topChips += '<span class="status-chip review">到期待复核</span>';
    if (status && status !== 'active') topChips += '<span class="status-chip archived">' + escapeHtml(docStatusLabel(status)) + '</span>';
    if (doc.topic) topChips += '<span class="topic-chip">' + escapeHtml(doc.topic) + '</span>';

    var metaBits = [];
    metaBits.push('<span class="meta-strong">' + (doc.updated ? '更新于 ' : '创建于 ') + escapeHtml(formatDateTime(updated)) + '</span>');
    if (conf != null) metaBits.push('<span class="sep"></span><span>把握 ' + Math.round(conf * 100) + '%</span>');
    if (doc.project) metaBits.push('<span class="sep"></span><span>项目 ' + escapeHtml(doc.project) + '</span>');

    var html = '<div class="insp-head"><span class="insp-kicker">记忆详情</span><div class="insp-actions">' +
      '<button type="button" class="mini-btn" data-action="copy-doc" title="复制这篇记忆的正文">' + icon('copy') + '复制正文</button>' +
      '<button type="button" class="mini-icon-btn" data-action="close-detail" aria-label="关闭详情" title="关闭详情（Esc）">' + icon('close') + '</button></div></div>' +
      '<div class="detail-topline">' + topChips + '</div>' +
      '<h2 class="detail-title">' + escapeHtml(doc.title || '未命名记忆') + '</h2>' +
      '<div class="detail-meta">' + metaBits.join('') + '</div>';
    if (tags.length) html += '<div class="detail-tags">' + tags.map(function (t) { return '<span class="tag">' + escapeHtml(t) + '</span>'; }).join('') + '</div>';
    if (doc.isStale) {
      html += '<div class="stale-banner">' + icon('clock') + '<div>这篇记忆到了复核日期' + (doc.reviewAfter ? '（' + escapeHtml(doc.reviewAfter) + '）' : '') + '，建议找时间回看它是否还成立。</div></div>';
    }
    html += '<div class="detail-section-label">正文</div>';
    html += bodyHtml ? '<article class="prose">' + bodyHtml + '</article>' : '<p class="pending-text" style="color:var(--muted)">这篇记忆没有正文内容。</p>';

    var rows = [
      ['编号', doc.uid || '—', 'mono'],
      ['类型', normalizeRawType(doc.type)],
      ['状态', docStatusLabel(status) || '—'],
      ['创建', doc.created ? formatDateTime(doc.created) : '—'],
      ['更新', doc.updated ? formatDateTime(doc.updated) : '—'],
      ['把握', conf != null ? Math.round(conf * 100) + '%' : '—'],
      ['主题', doc.topic || '—'],
      ['项目', doc.project || '—'],
      ['标签', tags.length ? tags.join('、') : '—'],
      ['来源', (doc.source || []).filter(Boolean).join('；') || '—'],
      ['敏感性', SENSITIVITY_LABELS[doc.sensitivity] || doc.sensitivity || '—'],
      ['复核日期', doc.reviewAfter || '—'],
      ['关联链接', (doc.links || []).filter(Boolean).join('；') || '—'],
      ['替代关系', [(doc.supersedes || []).length ? '替代：' + doc.supersedes.join('、') : '', (doc.supersededBy || []).length ? '被替代：' + doc.supersededBy.join('、') : '', (doc.related || []).length ? '相关：' + doc.related.join('、') : ''].filter(Boolean).join('；') || '—'],
      ['文件', (doc.path || '') + ' · memory/', 'mono meta-path']
    ];
    html += '<details class="meta-fold"><summary>出处与元数据</summary><dl class="meta-grid">' + metaRows(rows) + '</dl></details>';
    return html;
  }
  function renderPendingDetail(p) {
    var meta = docMeta(p);
    var tags = (p.tags || []).filter(Boolean);
    var conf = confidenceOf(p);
    var busy = state.consolidateBusy;
    var html = '<div class="insp-head"><span class="insp-kicker">收件箱 · 待整理</span><div class="insp-actions">' +
      '<button type="button" class="mini-icon-btn" data-action="close-inbox-detail" aria-label="关闭详情" title="关闭详情（Esc）">' + icon('close') + '</button></div></div>' +
      '<span class="pending-detail-stamp">' + icon('clock') + '还没进入正式记忆</span>' +
      '<div class="detail-topline"><span class="type-pill ' + meta.cls + '">' + icon(meta.icon) + escapeHtml(meta.label) + '</span>' +
      (p.topic ? '<span class="topic-chip">' + escapeHtml(p.topic) + '</span>' : '') +
      (p.project ? '<span class="topic-chip">项目 · ' + escapeHtml(p.project) + '</span>' : '') + '</div>' +
      '<h2 class="detail-title">' + escapeHtml(p.title || '未命名草稿') + '</h2>' +
      '<div class="detail-meta"><span class="meta-strong">收于 ' + escapeHtml(formatDateTime(p.ts)) + '</span>' +
      (conf != null ? '<span class="sep"></span><span>把握 ' + Math.round(conf * 100) + '%</span>' : '') + '</div>';
    if (tags.length) html += '<div class="detail-tags">' + tags.map(function (t) { return '<span class="tag">' + escapeHtml(t) + '</span>'; }).join('') + '</div>';
    html += '<div class="detail-section-label">草稿正文</div><div class="pending-text">' + escapeHtml(p.text || '（没有正文）') + '</div>';
    html += '<div class="callout info pending-note">' + icon('inbox') + '<div>它现在只存在于收件箱。整理入库之后，才会成为正式记忆。</div></div>';
    html += '<button type="button" class="btn btn-amber" style="width:100%;margin-top:12px" data-action="consolidate"' + (busy ? ' disabled' : '') + '>' +
      (busy ? '<span class="spinner"></span>' + (busy === 'preview' ? '正在生成预览…' : '正在整理入库…') : icon('spark') + '整理入库…') + '</button>';
    html += '<details class="meta-fold"><summary>草稿元数据</summary><dl class="meta-grid">' + metaRows([
      ['草稿 ID', p.id || '—', 'mono'],
      ['类型', normalizeRawType(p.type)],
      ['状态', 'pending（待整理）'],
      ['主题', p.topic || '—'],
      ['项目', p.project || '—'],
      ['标签', tags.length ? tags.join('、') : '—'],
      ['来源', (p.source || []).filter(Boolean).join('；') || '—'],
      ['时间', p.ts ? formatDateTime(p.ts) : '—']
    ]) + '</dl></details>';
    return html;
  }
  function renderInspector() {
    if (state.data) {
      if (state.view.kind === 'inbox' && state.selectedInbox) {
        var p = state.data.pending.filter(function (x) { return x.id === state.selectedInbox; })[0];
        if (p) { el.inspectorContent.innerHTML = renderPendingDetail(p); el.inspectorScroll.scrollTop = 0; return; }
        state.selectedInbox = null;
      } else if (state.view.kind !== 'inbox' && state.selectedDoc) {
        var doc = state.data.docs.filter(function (x) { return x.uid === state.selectedDoc; })[0];
        if (doc) { el.inspectorContent.innerHTML = renderDocDetail(doc); el.inspectorScroll.scrollTop = 0; return; }
        state.selectedDoc = null;
      }
    }
    el.inspectorContent.innerHTML = guideHtml();
    el.inspectorScroll.scrollTop = 0;
  }
  function renderAll() {
    renderChrome();
    renderSidebar();
    renderSideFoot();
    renderMain();
    renderInspector();
  }

  /* ------------------------------ selection / navigation ------------------------------ */
  function clearSelectionClasses() {
    Array.prototype.forEach.call(document.querySelectorAll('.mem-card.selected'), function (n) {
      n.classList.remove('selected'); n.setAttribute('aria-pressed', 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.inbox-card.selected'), function (n) {
      n.classList.remove('selected'); n.setAttribute('aria-pressed', 'false');
    });
  }
  function selectDoc(uid) {
    state.selectedDoc = uid;
    state.selectedInbox = null;
    Array.prototype.forEach.call(document.querySelectorAll('.mem-card'), function (n) {
      var on = n.getAttribute('data-uid') === uid;
      n.classList.toggle('selected', on);
      n.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderInspector();
  }
  function selectInbox(id) {
    state.selectedInbox = id;
    state.selectedDoc = null;
    Array.prototype.forEach.call(document.querySelectorAll('.inbox-card'), function (n) {
      var on = n.getAttribute('data-inbox-id') === id;
      n.classList.toggle('selected', on);
      n.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderInspector();
  }
  function closeDetail() {
    state.selectedDoc = null;
    state.selectedInbox = null;
    clearSelectionClasses();
    renderInspector();
  }
  function setView(view) {
    state.view = view;
    state.selectedDoc = null;
    state.selectedInbox = null;
    if (state.search.trim() || el.searchInput.value) {
      state.search = '';
      el.searchInput.value = '';
      updateSearchUI();
    }
    if (view.kind === 'topic') state.expanded[view.type] = true;
    if (view.kind === 'month') state.expanded.journal = true;
    renderAll();
    el.mainScroll.scrollTop = 0;
  }
  function clearSearch() {
    clearTimeout(searchTimer);
    el.searchInput.value = '';
    state.search = '';
    state.selectedDoc = null;
    updateSearchUI();
    renderAll();
    el.searchInput.focus();
  }

  /* ------------------------------ toast & dialogs ------------------------------ */
  function dismissToasts() {
    var list = activeToasts.slice();
    activeToasts.length = 0;
    list.forEach(function (fn) { fn(); });
  }
  function showToast(message, options) {
    options = options || {};
    dismissToasts();
    var root = document.getElementById('toast-root');
    var node = document.createElement('div');
    var tone = (options.type === 'error' || options.type === 'warning') ? options.type : '';
    node.className = 'toast' + (tone ? ' ' + tone : '');
    node.setAttribute('role', 'status');
    node.innerHTML = '<span class="toast-icon">' + icon(tone ? 'alert' : 'check') + '</span><span class="toast-text">' + escapeHtml(message) + '</span>';
    if (options.action && typeof options.action.onClick === 'function') {
      var act = document.createElement('button');
      act.type = 'button'; act.className = 'toast-action'; act.textContent = options.action.label;
      act.addEventListener('click', function () { dismiss(); options.action.onClick(); });
      node.appendChild(act);
    }
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button'; closeBtn.className = 'toast-close'; closeBtn.setAttribute('aria-label', '关闭提示');
    closeBtn.innerHTML = icon('close');
    closeBtn.addEventListener('click', dismiss);
    node.appendChild(closeBtn);
    root.appendChild(node);
    activeToasts.push(dismiss);
    var timer = setTimeout(dismiss, options.duration || 5200);
    var dismissed = false;
    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      var idx = activeToasts.indexOf(dismiss);
      if (idx >= 0) activeToasts.splice(idx, 1);
      clearTimeout(timer);
      node.classList.add('leaving');
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 200);
    }
    return dismiss;
  }
  function focusables(layer) {
    return Array.prototype.slice.call(layer.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(function (n) { return n.offsetParent !== null; });
  }
  function trapFocus(event, layer) {
    if (event.key !== 'Tab') return;
    var list = focusables(layer);
    if (!list.length) { event.preventDefault(); return; }
    var first = list[0], last = list[list.length - 1];
    if (event.shiftKey && (document.activeElement === first || !layer.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !layer.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
  }
  function showConfirm(opts) {
    dismissToasts();
    return new Promise(function (resolve) {
      var layer = document.createElement('div');
      layer.className = 'modal-layer confirm-layer';
      var toneClass = opts.tone === 'danger' ? 'btn-danger' : (opts.tone === 'warning' ? 'btn-amber' : 'btn-primary');
      layer.innerHTML = '<div class="dialog' + (opts.wide ? ' dialog-wide' : '') + '" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title">' +
        '<div class="dialog-head"><div class="dialog-kicker">' + escapeHtml(opts.kicker || '请确认') + '</div><h3 class="dialog-title" id="confirm-dialog-title">' + escapeHtml(opts.title || '确认一下') + '</h3></div>' +
        '<div class="dialog-body">' + (opts.html || '') + '</div>' +
        '<div class="dialog-foot"><button type="button" class="btn btn-secondary" data-cancel>' + escapeHtml(opts.cancelText || '取消') + '</button>' +
        '<button type="button" class="btn ' + toneClass + '" data-ok>' + escapeHtml(opts.confirmText || '确认') + '</button></div></div>';
      document.getElementById('modal-root').appendChild(layer);
      var prev = document.activeElement, done = false;
      function finish(val) {
        if (done) return; done = true;
        document.removeEventListener('keydown', onKey, true);
        if (layer.parentNode) layer.parentNode.removeChild(layer);
        if (prev && prev.focus) { try { prev.focus(); } catch (e) {} }
        resolve(val);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        else if (e.key === 'Tab') { e.preventDefault(); trapFocus(e, layer); }
      }
      document.addEventListener('keydown', onKey, true);
      layer.querySelector('[data-ok]').addEventListener('click', function () { finish(true); });
      layer.querySelector('[data-cancel]').addEventListener('click', function () { finish(false); });
      layer.addEventListener('mousedown', function (e) { if (e.target === layer) finish(false); });
      setTimeout(function () {
        var b = layer.querySelector(opts.focusCancel ? '[data-cancel]' : '[data-ok]');
        if (b) b.focus();
      }, 0);
    });
  }
  function showInfoDialog(opts) {
    dismissToasts();
    return new Promise(function (resolve) {
      var layer = document.createElement('div');
      layer.className = 'modal-layer confirm-layer';
      layer.innerHTML = '<div class="dialog' + (opts.wide ? ' dialog-wide' : '') + '" role="dialog" aria-modal="true" aria-labelledby="info-dialog-title">' +
        '<div class="dialog-head"><div class="dialog-kicker">' + escapeHtml(opts.kicker || '提示') + '</div><h3 class="dialog-title" id="info-dialog-title">' + escapeHtml(opts.title || '') + '</h3></div>' +
        '<div class="dialog-body">' + (opts.html || '') + '</div>' +
        '<div class="dialog-foot">' + (opts.secondaryText ? '<button type="button" class="btn btn-secondary" data-secondary>' + escapeHtml(opts.secondaryText) + '</button>' : '') +
        '<button type="button" class="btn btn-primary" data-ok>' + escapeHtml(opts.buttonText || '知道了') + '</button></div></div>';
      document.getElementById('modal-root').appendChild(layer);
      var prev = document.activeElement, done = false;
      function finish(val) {
        if (done) return; done = true;
        document.removeEventListener('keydown', onKey, true);
        if (layer.parentNode) layer.parentNode.removeChild(layer);
        if (prev && prev.focus) { try { prev.focus(); } catch (e) {} }
        resolve(val);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish('primary'); }
        else if (e.key === 'Tab') { e.preventDefault(); trapFocus(e, layer); }
      }
      document.addEventListener('keydown', onKey, true);
      layer.querySelector('[data-ok]').addEventListener('click', function () { finish('primary'); });
      var sec = layer.querySelector('[data-secondary]');
      if (sec) sec.addEventListener('click', function () { finish('secondary'); });
      setTimeout(function () { var b = layer.querySelector('[data-ok]'); if (b) b.focus(); }, 0);
    });
  }
  function showBusy(title, sub) {
    dismissToasts();
    var layer = document.createElement('div');
    layer.className = 'modal-layer busy-layer';
    layer.innerHTML = '<div class="busy-card" role="status" aria-live="assertive"><div class="busy-spinner"></div><h3>' + escapeHtml(title) + '</h3><p>' + escapeHtml(sub || '') + '</p></div>';
    document.getElementById('modal-root').appendChild(layer);
    return layer;
  }
  function removeLayer(layer) { if (layer && layer.parentNode) layer.parentNode.removeChild(layer); }

  /* ------------------------------ health / library info ------------------------------ */
  function pythonSourceLabel(source) {
    var labels = {
      remembered: '已记住', env: '环境变量', registry: '系统注册信息', path: '系统 PATH',
      tools: '工具目录', standard: '常见安装目录', configured: '本次指定', unknown: '自动识别', none: '未找到'
    };
    return labels[source] || '已识别';
  }

  function showSettingsDialog() {
    if (!hasBridge()) { showToast('这个界面需要在“记忆本”桌面程序中打开。', { type: 'error' }); return Promise.resolve(); }
    if (!state.data) { showToast(state.fatal || '还没有读取到记忆本信息。', { type: 'error' }); return Promise.resolve(); }
    dismissToasts();
    return new Promise(function (resolve) {
      var layer = document.createElement('div');
      layer.className = 'modal-layer confirm-layer settings-layer';
      layer.innerHTML = '<div class="dialog dialog-wide settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-dialog-title">' +
        '<div class="dialog-head"><div class="dialog-kicker">应用设置</div><h3 class="dialog-title" id="settings-dialog-title">设置记忆本</h3></div>' +
        '<div class="dialog-body settings-body" data-settings-body></div>' +
        '<div class="dialog-foot"><button type="button" class="btn btn-secondary" data-settings-close>关闭</button></div></div>';
      document.getElementById('modal-root').appendChild(layer);
      var body = layer.querySelector('[data-settings-body]');
      var prev = document.activeElement, done = false, busy = false, busyAction = '', errorText = '';

      function finish(reason) {
        if (done || busy) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        if (layer.parentNode) layer.parentNode.removeChild(layer);
        if (prev && prev.focus) { try { prev.focus(); } catch (e) { } }
        resolve(reason || 'close');
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish('close'); }
        else if (e.key === 'Tab') { e.preventDefault(); trapFocus(e, layer); }
      }
      function focusAction(action) {
        setTimeout(function () {
          var target = layer.querySelector(action ? '[data-settings-action="' + action + '"]' : '[data-settings-close]');
          if (target && !target.disabled) { try { target.focus(); } catch (e) { } }
        }, 0);
      }
      function renderBody() {
        var d = state.data || {};
        var python = d.python || '';
        var source = d.pythonSource || (python ? 'unknown' : 'none');
        var envPinned = source === 'env';
        var missing = !python;
        var html = '';
        if (errorText) {
          html += '<div class="callout danger settings-error" role="alert">' + icon('alert') + '<div><strong>这次没有改成功：</strong>' + escapeHtml(errorText) + '</div></div>';
        }
        html += '<div class="settings-row">' +
          '<div class="settings-row-head"><div><div class="settings-label">应用数据</div>' +
          '<div class="settings-desc">内置运行依赖、WebView2 缓存、日志和偏好都放在这个便携目录，跟着程序走。</div></div>' +
          '<span class="settings-chip chip-quiet">便携目录</span></div>' +
          '<div class="settings-value mono" data-setting="data-dir">' + escapeHtml(d.dataDir || '当前会话未提供') + '</div>' +
          '</div>';
        html += '<div class="settings-row">' +
          '<div class="settings-row-head"><div><div class="settings-label">记忆库</div>' +
          '<div class="settings-desc">这是你正在读写的正式记忆库；切换只改以后打开的库，不会搬动或删除任何文件。</div></div>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-settings-action="root"' + (busy ? ' disabled' : '') + '>切换位置…</button></div>' +
          '<div class="settings-value mono" data-setting="root">' + escapeHtml(d.root || '—') + '</div>' +
          '</div>';
        var chip = missing ? '<span class="settings-chip chip-missing">未找到</span>' : '<span class="settings-chip ' + (envPinned ? 'chip-warning' : 'chip-ok') + '">' + escapeHtml(pythonSourceLabel(source)) + '</span>';
        html += '<div class="settings-row">' +
          '<div class="settings-row-head"><div><div class="settings-label">Python 运行环境</div>' +
          '<div class="settings-desc">写笔记前的校验、整理入库和只读体检，都通过本机的 Python 3 调用官方 mem.py。</div></div>' + chip + '</div>' +
          '<div class="settings-value mono' + (missing ? ' settings-value-missing' : '') + '" data-setting="python">' + escapeHtml(python || '未找到，暂时只能只读浏览') + '</div>' +
          '<div class="settings-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-settings-action="auto-python"' + (busy ? ' disabled' : '') + '>' + (busy && busyAction === 'auto-python' ? '正在查找…' : '自动查找') + '</button>' +
          '<button type="button" class="btn btn-primary btn-sm" data-settings-action="choose-python"' + (busy ? ' disabled' : '') + '>' + (busy && busyAction === 'choose-python' ? '正在检查…' : '选择 python.exe') + '</button>' +
          '</div>';
        if (envPinned) {
          html += '<div class="callout warning settings-note">' + icon('alert') + '<div><strong>环境变量优先：</strong>现在使用的是 <span class="mono">MEMORY_NOTEBOOK_PYTHON</span>。在这里切换只在本次会话生效，下次启动仍会回到环境变量指定的位置。</div></div>';
        } else if (missing) {
          html += '<div class="callout warning settings-note">' + icon('alert') + '<div><strong>还没找到 Python 3：</strong>点“自动查找”识别已安装的版本，或点“选择 python.exe”手动指定。选好后会记住，下次不用再选。</div></div>';
        } else {
          html += '<div class="settings-note settings-muted">选择或自动查找到的可用 Python 3 会记在应用数据目录，下次启动继续使用。若要清除手动选择，可以点“自动查找”。</div>';
        }
        html += '</div>';
        body.innerHTML = html;
        var closeBtn = layer.querySelector('[data-settings-close]');
        if (closeBtn) { closeBtn.disabled = busy; closeBtn.textContent = busy ? '处理中…' : '关闭'; }
      }

      document.addEventListener('keydown', onKey, true);
      layer.addEventListener('mousedown', function (e) { if (e.target === layer) finish('close'); });
      layer.querySelector('[data-settings-close]').addEventListener('click', function () { finish('close'); });
      body.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-settings-action]');
        if (!btn || busy || btn.disabled) return;
        var action = btn.getAttribute('data-settings-action');
        if (action === 'root') { finish('root'); return; }
        var method = action === 'choose-python' ? 'python:choose' : 'python:auto';
        busy = true; busyAction = action; errorText = '';
        renderBody();
        focusAction(action);
        request(method, {}, 0).then(function (res) {
          if (res && res.cancelled) { busy = false; busyAction = ''; renderBody(); focusAction(action); return; }
          if (!res || !res.state) throw new Error('切换后没有收到新的环境信息。');
          applyState(res.state);
          busy = false; busyAction = ''; errorText = '';
          renderBody();
          focusAction(action);
          if (res.envPinned) {
            showToast('已切换 Python，本次可用。注意：环境变量 MEMORY_NOTEBOOK_PYTHON 仍优先，下次启动会回到环境变量指定的位置。', { type: 'warning', duration: 9000 });
          } else if (action === 'auto-python') {
            showToast('已自动找到 Python，并记住这个位置。');
          } else {
            showToast('已切换 Python，并记住这个位置。');
          }
        }).catch(function (err) {
          busy = false; busyAction = '';
          errorText = (err && err.message) ? err.message : '操作没有成功，请稍后重试。';
          renderBody();
          focusAction(action);
        });
      });
      renderBody();
      setTimeout(function () { var b = layer.querySelector('[data-settings-close]'); if (b) b.focus(); }, 0);
    }).then(function (reason) { if (reason === 'root') chooseRoot(); });
  }

  function chooseRoot() {
    if (!el.libraryPill || el.libraryPill.disabled) return;
    if (!hasBridge()) { showToast('这个界面需要在“记忆本”桌面程序中打开。', { type: 'error' }); return; }
    dismissToasts();
    el.libraryPill.disabled = true;
    request('root:choose', {}, 0).then(function (res) {
      if (!res || res.cancelled) return;
      if (!res.state) throw new Error('切换后没有收到新的记忆库内容。');
      applyState(res.state);
      state.view = { kind: 'all' };
      state.search = '';
      state.selectedDoc = null;
      state.selectedInbox = null;
      el.searchInput.value = '';
      updateSearchUI();
      renderAll();
      el.mainScroll.scrollTop = 0;
      if (res.state.rootPinnedByEnv) {
        showToast('已切换记忆库。注意：环境变量 MEMORY_NOTEBOOK_ROOT 仍优先，下次启动会回到环境变量指定的位置。', { type: 'warning', duration: 9000 });
      } else {
        showToast('已切换记忆库，下次启动会继续使用这个位置。');
      }
    }).catch(function (err) {
      var message = (err && err.message) ? err.message : '选择记忆库失败，请稍后重试。';
      var note = state.data
        ? '当前记忆库 <strong class="mono">' + escapeHtml(state.data.root) + '</strong> 没有改变，所有记忆都没有改动。'
        : '记忆库位置没有改变，没有写入任何文件。';
      return showInfoDialog({
        kicker: '切换记忆库', title: '这次没有切换',
        html: '<p style="margin:0 0 10px;color:#7C3A2E">' + escapeHtml(message) + '</p><p style="margin:0;color:var(--muted);font-size:11.5px">' + note + '</p>',
        buttonText: '知道了'
      });
    }).then(function () {
      el.libraryPill.disabled = false;
    });
  }

  function showHealthDialog() {
    if (!state.data) {
      showToast(state.fatal || '还没有读取到记忆库信息。', { type: 'error' });
      return;
    }
    var data = state.data;
    var h = data.health || { ok: false, summary: '未提供校验信息', output: '' };
    var ok = !!h.ok;
    var counts = countsByGroup();
    var html = '<p>记忆库位置：<strong class="mono">' + escapeHtml(data.root) + '</strong></p>' +
      '<p>应用数据：<span class="mono settings-inline-path">' + escapeHtml(data.dataDir || '当前会话未提供') + '</span></p>' +
      '<p>Python：<strong class="mono settings-inline-path">' + (data.python ? escapeHtml(data.python) : '未找到') + '</strong>' + (data.python ? ' · ' + escapeHtml(pythonSourceLabel(data.pythonSource)) : '') + '</p>' +
      '<p>正式记忆 <strong>' + data.docs.length + '</strong> 篇：决策 ' + counts.decision + ' · 教训 ' + counts.lesson + ' · 日志 ' + counts.journal + ' · 项目 ' + counts.project + ' · 档案 ' + counts.other + '。收件箱待整理 <strong>' + data.pending.length + '</strong> 条。</p>' +
      '<div class="callout ' + (ok ? 'info' : 'warning') + '">' + icon(ok ? 'shield' : 'alert') + '<div><strong>' + (ok ? '官方 mem.py verify：' : '校验有提醒：') + '</strong>' + escapeHtml(h.summary || (ok ? '校验通过' : '校验未通过')) + '</div></div>' +
      '<pre class="output-pre">' + escapeHtml(h.output || h.summary || '（没有更多输出）') + '</pre>' +
      '<p style="color:var(--muted);font-size:11px">这是只读体检，只运行 <strong>mem.py verify</strong>，不会执行记忆里的 <code>check</code> 命令，也不会改动任何文件。</p>';
    return showInfoDialog({
      kicker: '记忆库体检', title: ok ? '校验通过，记忆库很整齐' : '校验有提醒，请看一眼',
      html: html, buttonText: '知道了', secondaryText: data.python ? '' : '去设置', wide: true
    }).then(function (choice) { if (choice === 'secondary') return showSettingsDialog(); });
  }

  /* ------------------------------ compose ------------------------------ */
  function composeContext() {
    var type = 'decision', topic = '';
    var view = state.view;
    if (view.kind === 'type' && COMPOSE_TYPES.indexOf(view.type) >= 0) type = view.type;
    else if (view.kind === 'topic' && COMPOSE_TYPES.indexOf(view.type) >= 0) { type = view.type; topic = view.topic || ''; }
    else if (view.kind === 'month') type = 'journal';
    else if (view.kind === 'inbox') type = 'decision';
    return { type: type, topic: topic };
  }
  function parseTags(raw) {
    var seen = {};
    var out = [];
    String(raw || '').split(/[,，\s]+/).forEach(function (part) {
      var t = part.trim().replace(/^#+/, '').trim();
      if (!t) return;
      var key = t.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push(t);
    });
    return out;
  }
  function updateTagPreview(layer) {
    var input = layer.querySelector('#compose-tags');
    var box = layer.querySelector('#tag-preview');
    var tags = parseTags(input.value);
    var html = tags.slice(0, 12).map(function (t) {
      return '<span class="tag' + (t.length > 30 ? ' invalid-tag' : '') + '">' + escapeHtml(t) + '</span>';
    }).join('');
    if (tags.length > 12) html += '<span class="tag invalid-tag">还有 ' + (tags.length - 12) + ' 个未显示</span>';
    if (tags.length > 8) html += '<span class="tag invalid-tag">超出上限：最多 8 个</span>';
    box.innerHTML = html;
  }
  function updateCounters(layer) {
    var title = layer.querySelector('#compose-title');
    var text = layer.querySelector('#compose-text');
    var tc = layer.querySelector('#title-counter');
    var xc = layer.querySelector('#text-counter');
    tc.textContent = title.value.length + ' / 80';
    tc.classList.toggle('near', title.value.length > 70);
    xc.textContent = text.value.length + ' / 20000';
    xc.classList.toggle('near', text.value.length > 19000);
  }
  function updateConfidence(layer) {
    var range = layer.querySelector('#compose-confidence');
    var output = layer.querySelector('#confidence-output');
    var v = parseFloat(range.value);
    var pct = (v - 0.1) / 0.9 * 100;
    range.style.setProperty('--fill', pct.toFixed(1) + '%');
    output.textContent = Math.round(v * 100) + '%';
  }
  function syncComposeType(layer) {
    var type = compose.type;
    var meta = TYPE_META[type];
    Array.prototype.forEach.call(layer.querySelectorAll('[data-compose-type]'), function (btn) {
      btn.setAttribute('aria-checked', btn.getAttribute('data-compose-type') === type ? 'true' : 'false');
    });
    var textarea = layer.querySelector('#compose-text');
    textarea.setAttribute('placeholder', meta.placeholder);
    var req = layer.querySelector('#topic-req');
    var opt = layer.querySelector('#topic-optional');
    var required = type === 'decision' || type === 'lesson';
    req.hidden = !required;
    opt.hidden = required;
    layer.querySelector('#topic-help').textContent = required ? '必填 · 小写英文标识，例如 tools 或 ops.runtime' : '选填 · 用小写英文标识，例如 reading.note';
    layer.querySelector('#compose-topic').setAttribute('placeholder', required ? '例如 tools 或 ops.runtime' : '选填，例如 reading.note');
  }
  function clearComposeError(layer) {
    var box = layer.querySelector('#compose-error');
    box.classList.remove('show');
    box.innerHTML = '';
  }
  function showComposeError(layer, messages, firstField) {
    var box = layer.querySelector('#compose-error');
    box.innerHTML = '<strong>还不能保存：</strong><br>' + messages.map(escapeHtml).join('<br>');
    box.classList.add('show');
    Array.prototype.forEach.call(layer.querySelectorAll('.invalid'), function (n) { n.classList.remove('invalid'); });
    if (firstField) {
      var target = layer.querySelector('#' + firstField);
      if (target) { target.classList.add('invalid'); try { target.focus(); } catch (e) {} }
    }
    if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
  }
  function validateCompose(layer) {
    var errors = [], firstField = '', seenFields = {};
    function add(field, msg) { errors.push(msg); if (!firstField) firstField = field; if (seenFields[field]) layer.querySelector('#' + field).classList.add('invalid'); seenFields[field] = true; }
    var title = layer.querySelector('#compose-title').value.trim();
    var text = layer.querySelector('#compose-text').value.trim();
    var topic = layer.querySelector('#compose-topic').value.trim();
    var rawTags = layer.querySelector('#compose-tags').value;
    var tags = parseTags(rawTags);
    var confidence = parseFloat(layer.querySelector('#compose-confidence').value);
    var type = compose.type;
    if (!title) add('compose-title', '标题不能为空。');
    else if (title.length > 80) add('compose-title', '标题最多 80 个字，请精简一下。');
    if (!text) add('compose-text', '正文不能为空。');
    else if (text.length > 20000) add('compose-text', '正文最多 20000 字，请拆成多条。');
    if ((type === 'decision' || type === 'lesson') && !topic) add('compose-topic', '决策和教训需要填写主题（topic），整理时才知道归到哪一类。');
    if (topic) {
      if (topic.length > 80) add('compose-topic', '主题最多 80 个字。');
      else if (!/^[a-z0-9][a-z0-9._-]{0,79}$/.test(topic)) add('compose-topic', '主题标识只能用小写英文字母、数字、点、短横线或下划线，并以字母或数字开头（例如 ops.runtime）。');
      else if (topic.indexOf('..') >= 0) add('compose-topic', '主题标识里不能有连续的点和路径符号。');
    }
    var longTag = tags.filter(function (t) { return t.length > 30; })[0];
    if (longTag) add('compose-tags', '单个标签最多 30 个字：“' + longTag + '”');
    if (tags.length > 8) add('compose-tags', '标签最多 8 个，请合并或删去一些（当前 ' + tags.length + ' 个）。');
    if (isNaN(confidence) || confidence <= 0 || confidence > 1) add('compose-confidence', '把握程度必须大于 0、且不超过 1。');
    return { errors: errors, firstField: firstField };
  }
  function setComposeSubmitting(layer, busy) {
    compose.submitting = busy;
    var btn = layer.querySelector('#compose-submit');
    btn.disabled = busy;
    btn.innerHTML = busy ? '<span class="spinner"></span>正在存到收件箱…' : icon('pen') + '存到收件箱';
    Array.prototype.forEach.call(layer.querySelectorAll('[data-compose-close]'), function (b) { b.disabled = busy; });
  }
  function closeCompose() {
    if (!compose) return;
    var layer = document.getElementById('compose-layer');
    var prev = compose.previousFocus;
    if (layer) removeLayer(layer);
    compose = null;
    if (prev && document.contains(prev) && prev.focus) { try { prev.focus(); } catch (e) {} }
  }
  function requestCloseCompose() {
    if (!compose || compose.submitting) return;
    if (!compose.dirty) { closeCompose(); return; }
    showConfirm({
      kicker: '离开编辑', title: '这段还没保存，要丢弃吗？',
      html: '<p>已经写下的标题和正文不会保留。</p>',
      confirmText: '丢弃草稿', cancelText: '继续写', tone: 'danger', focusCancel: true
    }).then(function (ok) { if (ok && compose) { compose.dirty = false; closeCompose(); } });
  }
  function openCompose(explicitType) {
    if (!state.data || state.fatal) { showToast('记忆库还没准备好，暂时不能写。', { type: 'error' }); return; }
    if (compose) return;
    dismissToasts();
    var ctx = composeContext();
    if (COMPOSE_TYPES.indexOf(explicitType) >= 0) ctx.type = explicitType;
    compose = { type: ctx.type, dirty: false, submitting: false, previousFocus: document.activeElement };
    var topics = topicListFromDocs();
    var projects = state.data.projects || [];
    var typeTabs = COMPOSE_TYPES.map(function (t) {
      var m = TYPE_META[t];
      return '<button type="button" class="type-tab ' + m.cls + '" role="radio" data-compose-type="' + t + '" aria-checked="' + (t === ctx.type ? 'true' : 'false') + '">' + icon(m.icon) + '<span class="type-tab-text"><strong>' + m.label + '</strong><small>' + m.hint + '</small></span></button>';
    }).join('');
    var datalist = topics.map(function (t) { return '<option value="' + escapeAttr(t.name) + '">' + escapeHtml(t.count + ' 篇') + '</option>'; }).join('');
    var projectOptions = '<option value="">不指定项目</option>' + projects.map(function (p) { return '<option value="' + escapeAttr(p) + '">' + escapeHtml(p) + '</option>'; }).join('');
    var layer = document.createElement('div');
    layer.className = 'modal-layer';
    layer.id = 'compose-layer';
    layer.innerHTML = '<form class="sheet" id="compose-form" novalidate role="dialog" aria-modal="true" aria-labelledby="compose-sheet-title">' +
      '<div class="sheet-head"><div><div class="sheet-kicker">新记忆</div><h2 class="sheet-title" id="compose-sheet-title">写一条记忆</h2>' +
      '<p class="sheet-sub">先把此刻的想法留下来。不用一次写完美，以后随时可以整理。</p></div>' +
      '<button type="button" class="sheet-close" data-compose-close aria-label="关闭编辑器" title="关闭（Esc）">' + icon('close') + '</button></div>' +
      '<div class="sheet-body">' +
      '<div class="compose-reminder">' + icon('leaf') + '<span>保存后先进入 <strong>收件箱 · 待整理</strong>，不会直接改动正式记忆。</span>' + icon('arrow-right', 'flow-arrow') + '<span>确认整理后才进入正式分区。</span></div>' +
      '<div class="form-error" id="compose-error" role="alert"></div>' +
      '<div class="field"><div class="field-label">这条记忆是…</div><div class="type-tabs" role="radiogroup" aria-label="记忆类型">' + typeTabs + '</div></div>' +
      '<div class="field"><label class="field-label" for="compose-title">标题 <span class="req">*</span><span class="counter" id="title-counter">0 / 80</span></label>' +
      '<input class="input" id="compose-title" type="text" maxlength="80" autocomplete="off" spellcheck="false" placeholder="一句话说清这条记忆"></div>' +
      '<div class="field"><label class="field-label" for="compose-text">正文 <span class="req">*</span><span class="counter" id="text-counter">0 / 20000</span></label>' +
      '<textarea class="textarea" id="compose-text" maxlength="20000" spellcheck="false"></textarea></div>' +
      '<div class="form-row">' +
      '<div class="field"><label class="field-label" for="compose-topic">主题（topic）<span class="req" id="topic-req">*</span><span class="optional" id="topic-optional" hidden>选填</span></label>' +
      '<input class="input" id="compose-topic" type="text" maxlength="80" autocomplete="off" spellcheck="false" list="topic-options" value="' + escapeAttr(ctx.topic) + '">' +
      '<datalist id="topic-options">' + datalist + '</datalist>' +
      '<div class="field-help" id="topic-help"></div></div>' +
      '<div class="field"><label class="field-label" for="compose-project">项目 <span class="optional">选填</span></label>' +
      '<div class="select-wrap"><select class="select" id="compose-project">' + projectOptions + '</select>' + icon('chevron') + '</div>' +
      '<div class="field-help">让这条记忆归属到某个项目</div></div>' +
      '</div>' +
      '<div class="form-row">' +
      '<div class="field"><label class="field-label" for="compose-tags">标签 <span class="optional">选填 · 用逗号隔开，最多 8 个</span></label>' +
      '<input class="input" id="compose-tags" type="text" maxlength="300" autocomplete="off" spellcheck="false" placeholder="例如 memory, design, 想法">' +
      '<div class="tag-preview" id="tag-preview"></div></div>' +
      '<div class="field"><label class="field-label" for="compose-confidence">把握程度 <span class="optional">拖动选择</span></label>' +
      '<div class="confidence-wrap"><input id="compose-confidence" type="range" min="0.1" max="1" step="0.05" value="0.8" aria-label="把握程度"><output id="confidence-output" for="compose-confidence">80%</output></div>' +
      '<div class="confidence-scale"><span>先记下猜测</span><span>非常确定</span></div></div>' +
      '</div>' +
      '</div>' +
      '<div class="sheet-foot"><div class="foot-hints"><span class="hint"><span class="kbd">Ctrl</span>+<span class="kbd">Enter</span> 保存</span><span class="hint"><span class="kbd">Esc</span> 关闭</span></div>' +
      '<div class="actions"><button type="button" class="btn btn-secondary" data-compose-close>取消</button>' +
      '<button type="submit" class="btn btn-primary" id="compose-submit">' + icon('pen') + '存到收件箱</button></div></div>' +
      '</form>';
    document.getElementById('modal-root').appendChild(layer);
    syncComposeType(layer);
    updateCounters(layer);
    updateConfidence(layer);

    layer.addEventListener('click', function (e) {
      if (e.target === layer) { requestCloseCompose(); return; }
      var closeBtn = e.target.closest('[data-compose-close]');
      if (closeBtn) { e.preventDefault(); requestCloseCompose(); return; }
      var tab = e.target.closest('[data-compose-type]');
      if (tab && compose) {
        var next = tab.getAttribute('data-compose-type');
        if (next !== compose.type) {
          compose.type = next;
          compose.dirty = true;
          syncComposeType(layer);
          clearComposeError(layer);
          Array.prototype.forEach.call(layer.querySelectorAll('.invalid'), function (n) { n.classList.remove('invalid'); });
        }
      }
    });
    layer.addEventListener('input', function (e) {
      if (!compose) return;
      compose.dirty = true;
      if (e.target && e.target.classList) e.target.classList.remove('invalid');
      clearComposeError(layer);
      if (e.target && (e.target.id === 'compose-title' || e.target.id === 'compose-text')) updateCounters(layer);
      if (e.target && e.target.id === 'compose-tags') updateTagPreview(layer);
      if (e.target && e.target.id === 'compose-confidence') updateConfidence(layer);
    });
    layer.addEventListener('change', function (e) {
      if (!compose) return;
      compose.dirty = true;
      if (e.target && e.target.classList) e.target.classList.remove('invalid');
    });
    layer.addEventListener('keydown', function (e) {
      if (!compose) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); requestCloseCompose(); }
      else if (e.key === 'Tab') { trapFocus(e, layer); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); var form = layer.querySelector('#compose-form'); if (form && form.requestSubmit) form.requestSubmit(); }
    });
    layer.querySelector('#compose-form').addEventListener('submit', function (e) {
      e.preventDefault();
      submitCompose(layer);
    });
    setTimeout(function () { var t = layer.querySelector('#compose-title'); if (t) t.focus(); }, 0);
  }
  function submitCompose(layer) {
    if (!compose || compose.submitting) return;
    var check = validateCompose(layer);
    if (check.errors.length) { showComposeError(layer, check.errors, check.firstField); return; }
    clearComposeError(layer);
    var draft = {
      type: compose.type,
      title: layer.querySelector('#compose-title').value.trim(),
      text: layer.querySelector('#compose-text').value.trim(),
      topic: layer.querySelector('#compose-topic').value.trim(),
      project: layer.querySelector('#compose-project').value,
      tags: layer.querySelector('#compose-tags').value,
      confidence: parseFloat(layer.querySelector('#compose-confidence').value)
    };
    setComposeSubmitting(layer, true);
    request('note:add', { draft: draft }).then(function (res) {
      if (!compose) return;
      if (res && res.state) applyState(res.state);
      compose.submitting = false;
      compose.dirty = false;
      closeCompose();
      renderAll();
      showToast('已存入收件箱，等整理后进入正式记忆。', {
        duration: 6500,
        action: { label: '查看收件箱', onClick: function () { if (state.data) setView({ kind: 'inbox' }); } }
      });
    }).catch(function (err) {
      if (!compose) return;
      setComposeSubmitting(layer, false);
      showComposeError(layer, [err && err.message ? err.message : '保存没有成功，请重试。'], '');
    });
  }

  /* ------------------------------ inbox / consolidate ------------------------------ */
  function startConsolidate() {
    if (!state.data || state.consolidateBusy) return;
    if (state.data.pending.length === 0) { showToast('收件箱里没有待整理项。'); return; }
    dismissToasts();
    state.consolidateBusy = 'preview';
    renderAll();
    request('inbox:consolidate', { dryRun: true }).then(function (res) {
      state.consolidateBusy = null;
      renderAll();
      var preview = (res && res.output) ? res.output : '（没有输出，可能没有待整理项）';
      var pendingCount = state.data.pending.length;
      return showConfirm({
        kicker: '整理入库 · 只读预览', title: '先看一眼，再决定要不要入库',
        html: '<p>下面是官方脚本 <strong>consolidate --dry-run</strong> 的预览。现在还没有改动任何文件。</p>' +
          '<pre class="output-pre">' + escapeHtml(preview) + '</pre>' +
          '<div class="callout warning">' + icon('alert') + '<div><strong>确认前请知道：</strong>整理会处理收件箱里<strong>全部 ' + pendingCount + ' 条</strong>待整理项，正式写入 <strong>memory/</strong> 与 <strong>journal/</strong>。如果中途失败，可能已经有一部分落盘，官方整理没有全局回滚。</div></div>',
        confirmText: '确认整理入库', cancelText: '先不整理', tone: 'warning', wide: true, focusCancel: true
      });
    }).then(function (confirmed) {
      if (!state.data) return;
      if (!confirmed) { showToast('已取消，记忆库没有任何改动。'); return; }
      state.consolidateBusy = 'apply';
      renderAll();
      var busyLayer = showBusy('正在整理入库…', '官方脚本正在处理，请先不要关闭记忆本。');
      return request('inbox:consolidate', { dryRun: false }).then(function (done) {
        if (done && done.state) applyState(done.state);
        state.consolidateBusy = null;
        state.selectedInbox = null;
        removeLayer(busyLayer);
        renderAll();
        return showInfoDialog({
          kicker: '整理完成', title: '新笔记已经进入正式记忆',
          html: '<div class="callout info">' + icon('check') + '<div>官方 <strong>consolidate</strong> 已经运行完成，记忆本也重新读取了正式记忆。</div></div>' +
            '<pre class="output-pre">' + escapeHtml(done && done.output ? done.output : '整理完成') + '</pre>' +
            '<p>正式记忆现在 <strong>' + state.data.docs.length + '</strong> 篇，收件箱还剩 <strong>' + state.data.pending.length + '</strong> 条待整理。</p>',
          buttonText: '留在收件箱', secondaryText: '查看正式记忆', wide: true
        }).then(function (choice) {
          if (choice === 'secondary') setView({ kind: 'all' });
        });
      }).catch(function (err) {
        state.consolidateBusy = null;
        removeLayer(busyLayer);
        return request('state:get').then(function (st) { applyState(st); }).catch(function () {}).then(function () {
          renderAll();
          return showInfoDialog({
            kicker: '整理没有完成', title: '中途出了问题，请检查一下',
            html: '<div class="callout danger">' + icon('alert') + '<div><strong>错误信息：</strong>' + escapeHtml(err && err.message ? err.message : '未知错误') + '</div></div>' +
              '<div class="callout warning">' + icon('alert') + '<div>整理可能已经写了一部分。请查看收件箱现状和 <strong>memory/</strong> 目录；必要时先用官方 <strong>mem.py verify</strong> 检查，再决定是否重试。</div></div>',
            buttonText: '知道了', wide: true
          });
        });
      });
    }).catch(function (err) {
      if (state.consolidateBusy) state.consolidateBusy = null;
      renderAll();
      showInfoDialog({
        kicker: '预览失败', title: '没能拿到整理预览',
        html: '<div class="callout danger">' + icon('alert') + '<div>' + escapeHtml(err && err.message ? err.message : '未知错误') + '</div></div><p>预览没有改动任何文件。可以稍后再试。</p>',
        buttonText: '知道了', wide: true
      });
    });
  }

  /* ------------------------------ copy / refresh / boot ------------------------------ */
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    return ok;
  }
  function copyCurrentDoc() {
    if (!state.data || !state.selectedDoc) return;
    var doc = state.data.docs.filter(function (d) { return d.uid === state.selectedDoc; })[0];
    if (!doc) return;
    copyText(String(doc.body || '')).then(function (ok) {
      if (ok) showToast('正文已复制到剪贴板。');
      else showToast('复制没有成功，请手动选择正文复制。', { type: 'error' });
    });
  }
  function refreshState(showDone) {
    if (state.loading) return Promise.resolve();
    if (!hasBridge()) return Promise.resolve();
    state.loading = true;
    renderChrome();
    return request('state:get').then(function (st) {
      applyState(st);
      state.fatal = null;
      state.loading = false;
      renderAll();
      if (showDone) showToast('已重新读取记忆库，信息是最新的。');
    }).catch(function (err) {
      state.loading = false;
      if (!state.data) { state.fatal = (err && err.message) ? err.message : '读取记忆库失败。'; renderAll(); }
      else { renderChrome(); showToast('刷新失败：' + ((err && err.message) ? err.message : '请稍后重试'), { type: 'error' }); }
    });
  }
  function boot() {
    if (!hasBridge()) {
      state.fatal = '这个界面需要在“记忆本”桌面程序中打开。请双击 MemoryNotebook.exe 启动。';
      renderAll();
      return;
    }
    request('state:get').then(function (st) {
      applyState(st);
      renderAll();
    }).catch(function (err) {
      state.fatal = (err && err.message) ? err.message : '读取记忆库失败，请稍后重试。';
      renderAll();
    });
  }

  /* ------------------------------ events ------------------------------ */
  function bindEvents() {
    el.searchInput.addEventListener('input', function () {
      var value = el.searchInput.value;
      updateSearchUI();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        var q = value.trim();
        if (q && state.view.kind !== 'all') {
          state.view = { kind: 'all' };
          state.selectedDoc = null;
          state.selectedInbox = null;
        }
        state.search = q;
        renderSidebar();
        renderMain();
        if (q) { /* keep current detail if it still exists; no forced jump */ }
        el.mainScroll.scrollTop = 0;
      }, 110);
    });
    el.searchClear.addEventListener('click', function () { clearSearch(); });
    el.refreshBtn.addEventListener('click', function () { refreshState(true); });
    el.libraryPill.addEventListener('click', chooseRoot);
    el.settingsBtn.addEventListener('click', function () { showSettingsDialog(); });
    el.writeBtn.addEventListener('click', function () { openCompose(); });
    el.sideFoot.addEventListener('click', function (e) {
      if (e.target.closest('#status-btn')) showHealthDialog();
    });
    el.treeRoot.addEventListener('click', function (e) {
      var expand = e.target.closest('[data-expand]');
      if (expand) {
        var key = expand.getAttribute('data-expand');
        state.expanded[key] = !state.expanded[key];
        renderSidebar();
        return;
      }
      var row = e.target.closest('[data-filter-kind]');
      if (!row) return;
      var kind = row.getAttribute('data-filter-kind');
      if (kind === 'all') setView({ kind: 'all' });
      else if (kind === 'type') setView({ kind: 'type', type: row.getAttribute('data-type') });
      else if (kind === 'topic') setView({ kind: 'topic', type: row.getAttribute('data-type'), topic: row.getAttribute('data-topic') });
      else if (kind === 'month') setView({ kind: 'month', month: row.getAttribute('data-month') });
      else if (kind === 'inbox') setView({ kind: 'inbox' });
    });
    el.mainContent.addEventListener('click', function (e) {
      var layout = e.target.closest('[data-layout]');
      if (layout) {
        state.layout = layout.getAttribute('data-layout');
        var top = el.mainScroll.scrollTop;
        renderMain();
        el.mainScroll.scrollTop = top;
        return;
      }
      var actionEl = e.target.closest('[data-action]');
      if (actionEl) {
        var action = actionEl.getAttribute('data-action');
        if (action === 'open-compose') { openCompose(); return; }
        if (action === 'clear-filters') { setView({ kind: 'all' }); return; }
        if (action === 'clear-search') { clearSearch(); return; }
        if (action === 'go-inbox') { setView({ kind: 'inbox' }); return; }
        if (action === 'consolidate') { startConsolidate(); return; }
        if (action === 'choose-root') { chooseRoot(); return; }
        if (action === 'retry-boot') { state.fatal = null; renderAll(); boot(); return; }
      }
      var filterEl = e.target.closest('[data-filter-kind]');
      if (filterEl) {
        setView({ kind: 'type', type: filterEl.getAttribute('data-type') });
        return;
      }
      var inboxCard = e.target.closest('[data-inbox-id]');
      if (inboxCard) { selectInbox(inboxCard.getAttribute('data-inbox-id')); return; }
      var card = e.target.closest('[data-uid]');
      if (card) selectDoc(card.getAttribute('data-uid'));
    });
    el.mainContent.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var target = e.target.closest && e.target.closest('[data-uid], [data-inbox-id]');
      if (!target) return;
      e.preventDefault();
      if (target.hasAttribute('data-inbox-id')) selectInbox(target.getAttribute('data-inbox-id'));
      else selectDoc(target.getAttribute('data-uid'));
    });
    el.mainContent.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'sort-select') {
        state.sort = e.target.value;
        renderMain();
        el.mainScroll.scrollTop = 0;
      }
    });
    el.inspectorContent.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action === 'close-detail' || action === 'close-inbox-detail') closeDetail();
      else if (action === 'copy-doc') copyCurrentDoc();
      else if (action === 'consolidate') startConsolidate();
      else if (action === 'open-compose') openCompose();
    });
    el.searchBox.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && el.searchInput.value) { e.preventDefault(); clearSearch(); }
    });
    document.addEventListener('keydown', function (e) {
      var modalOpen = !!document.querySelector('.modal-layer');
      if (modalOpen) return;
      var key = e.key;
      var mod = e.ctrlKey || e.metaKey;
      if (mod && (key === 'k' || key === 'K')) {
        e.preventDefault();
        if (!el.searchInput.disabled) { el.searchInput.focus(); el.searchInput.select(); }
        return;
      }
      if (key === 'Escape') {
        if (document.activeElement === el.searchInput) {
          if (el.searchInput.value) { e.preventDefault(); clearSearch(); }
          else el.searchInput.blur();
        } else if (state.selectedDoc || state.selectedInbox) {
          e.preventDefault(); closeDetail();
        }
        return;
      }
      if (!mod && !e.altKey && (key === 'n' || key === 'N')) {
        var ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
        if (state.data && !state.fatal) { e.preventDefault(); openCompose(); }
      }
    });
  }

  function init() {
    el.searchBox = document.getElementById('search-box');
    el.searchInput = document.getElementById('search-input');
    el.searchInput.maxLength = 120;
    el.searchClear = document.getElementById('search-clear');
    el.refreshBtn = document.getElementById('refresh-btn');
    el.settingsBtn = document.getElementById('settings-btn');
    el.libraryPill = document.getElementById('library-pill');
    el.libraryPath = document.getElementById('library-path');
    el.healthDot = document.getElementById('health-dot');
    el.writeBtn = document.getElementById('write-btn');
    el.treeRoot = document.getElementById('tree-root');
    el.sideFoot = document.getElementById('side-foot');
    el.mainScroll = document.getElementById('main-scroll');
    el.mainContent = document.getElementById('main-content');
    el.inspectorScroll = document.getElementById('inspector-scroll');
    el.inspectorContent = document.getElementById('inspector-content');
    bindEvents();
    initBridge();
    renderAll();
    boot();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
