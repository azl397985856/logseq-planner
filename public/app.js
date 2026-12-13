'use strict';
/* Logseq 计划助手 - 前端（服务端模式 / 静态本地模式 双模式） */
const $ = s => document.querySelector(s);
const STATIC = !!window.STATIC_MODE;

let DATA = null;        // /api/data 结果
let VIEW = null;        // {type:'page', name}
let PAGE = null;        // 当前页面数据 {name, lines, blocks}

const STATUS_ORDER = ['NOW', 'LATER', 'TODO', 'DOING', 'DONE', 'CANCELED', ''];
const ADD_STATUS = ['', 'TODO', 'NOW', 'LATER'];

function api(path, opts) {
  return fetch(path, opts).then(r => r.json().then(j => ({ ok: r.ok, status: r.status, body: j })));
}
function post(path, data) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}
/* 数据层：静态模式走 StaticData（浏览器本地），否则走本地 server API */
const DS = STATIC ? window.StaticData : {
  data: () => api('/api/data'),
  page: name => api('/api/page?name=' + encodeURIComponent(name)),
  status: p => post('/api/status', p),
  edit: p => post('/api/edit', p),
  add: p => post('/api/add', p),
  del: p => post('/api/delete', p),
  deletePage: p => post('/api/delete-page', p),
  createPage: p => post('/api/create-page', p),
  preview: p => post('/api/preview', p),
  generate: p => post('/api/generate', p),
  books: () => api('/api/books')
};

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* 渲染块文本：图片、[[页面链接]]、URL、**加粗**（编辑时展示原始文字） */
function renderText(text) {
  let h = escapeHtml(text);
  // ![alt](src) → 真图片；相对路径 ../assets/x.png 解析到 /assets/x.png
  h = h.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => {
    let u = src.replace(/&amp;/g, '&');
    if (/^https?:\/\//i.test(u)) return `<img class="md-img" src="${escapeHtml(u)}" alt="${escapeHtml(alt)}" loading="lazy">`;
    u = u.replace(/^(\.\.\/)+/, '');
    if (/^assets\//.test(u)) {
      return STATIC
        ? `<img class="md-img" data-asset="${escapeHtml(u)}" alt="${escapeHtml(alt)}" loading="lazy">`
        : `<img class="md-img" src="/${escapeHtml(u)}" alt="${escapeHtml(alt)}" loading="lazy">`;
    }
    return m;
  });
  h = h.replace(/\[\[([^\]]+)\]\]/g, (m, p) => `<a class="wikilink" data-page="${escapeHtml(p.trim())}" href="#">${p.trim()}</a>`);
  h = h.replace(/https?:\/\/[^\s<>"）】]+[^\s<>"）】.,;、。，；]/g, u => {
    const esc = escapeHtml(u);
    return `<a class="ext" href="${esc}" target="_blank" rel="noreferrer" title="${esc}">${esc.length > 52 ? esc.slice(0, 52) + '…' : esc}</a>`;
  });
  h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return h;
}

function monthZh(name) {
  const m = /^plan-(\d{4})-(\d{2})$/.exec(name);
  return m ? `${m[1]} 年 ${+m[2]} 月` : name;
}

function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', !!isErr);
  t.hidden = false;
  t.classList.remove('pop');
  void t.offsetWidth;
  t.classList.add('pop');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 2400);
}

/* ---------- 侧边栏 ---------- */
function renderSidebar() {
  $('#graphName').textContent = DATA.graphName;
  const curKey = `plan-${DATA.today.year}-${String(DATA.today.month).padStart(2, '0')}`;
  const byYear = new Map();
  for (const m of DATA.months.slice().reverse()) {
    if (!byYear.has(m.year)) byYear.set(m.year, []);
    byYear.get(m.year).push(m);
  }
  let html = '';
  for (const [year, list] of byYear) {
    html += `<div class="year">${year}</div>`;
    for (const m of list) {
      const cls = [];
      if (m.name === curKey) cls.push('current');
      if (VIEW && VIEW.type === 'page' && VIEW.name === m.name) cls.push('active');
      html += `<a class="nav-item month ${cls.join(' ')}" data-name="${m.name}"><span class="m-name">${+m.month} 月</span>${m.name === curKey ? '<span class="dot" title="当前月"></span>' : ''}</a>`;
    }
  }
  $('#monthList').innerHTML = html;
  $('#monthList').querySelectorAll('a').forEach(a =>
    a.addEventListener('click', () => loadPage(a.dataset.name)));
  renderPageList();
}

function renderPageList() {
  const q = ($('#pageFilter').value || '').toLowerCase();
  let html = '';
  for (const p of DATA.pages) {
    if (q && !p.toLowerCase().includes(q)) continue;
    const active = VIEW && VIEW.type === 'page' && VIEW.name === p;
    html += `<a class="nav-item page ${active ? 'active' : ''}" data-name="${escapeHtml(p)}">${escapeHtml(p)}</a>`;
  }
  $('#pageList').innerHTML = html || '<div class="muted-small" style="padding:4px 10px">无匹配</div>';
  $('#pageList').querySelectorAll('a').forEach(a =>
    a.addEventListener('click', () => loadPage(a.dataset.name)));
}

/* ---------- 页面加载与渲染 ---------- */
async function loadPage(name) {
  const keepScroll = PAGE && PAGE.name === name;
  const y = keepScroll ? window.scrollY : 0;
  const r = await DS.page(name);
  if (!r.ok) { toast(r.body.error || '加载失败', true); return; }
  PAGE = r.body;
  VIEW = { type: 'page', name: name };
  location.hash = name;
  renderSidebar();
  renderPage();
  if (keepScroll) window.scrollTo(0, y);
}

/* 分区配色：让不同板块一眼可辨 */
const SECTION_COLORS = [
  [/健康|health/i, '#3f9160', '#2c6b45'],
  [/学习|课程|course/i, '#3b74d1', '#2b59a6'],
  [/book|书/i, '#7a5bc4', '#5b419c'],
  [/电影|movie/i, '#c2567e', '#9c3a60'],
  [/娱乐|game|Mos/i, '#d0772d', '#a55a17'],
  [/工作|jobs/i, '#2588a2', '#1a677e'],
  [/自媒体|wemedia/i, '#c04f98', '#973874'],
  [/Bonus|理财|money/i, '#b08a2e', '#82651b'],
  [/冥想/i, '#64748b', '#49586b'],
];
const FALLBACK_COLORS = [['#3b74d1', '#2b59a6'], ['#c2567e', '#9c3a60'], ['#2588a2', '#1a677e'], ['#d0772d', '#a55a17'], ['#7a5bc4', '#5b419c'], ['#3f9160', '#2c6b45'], ['#c04f98', '#973874'], ['#64748b', '#49586b']];
function sectionColor(title) {
  const t = String(title || '').replace(/\[\[|\]\]/g, '');
  for (const [re, a, i] of SECTION_COLORS) if (re.test(t)) return { a: a, i: i };
  let h = 0;
  for (const ch of t) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const p = FALLBACK_COLORS[h % FALLBACK_COLORS.length];
  return { a: p[0], i: p[1] };
}
const GOLD = { a: '#b08a2e', i: '#82651b' };

/* 清单分区（Bonus）：内容内联在每个月份文件里（留历史快照），页面上收成折叠块；
   生成新月时整块随月滚动（逻辑在 parser.js / server.js 的 isListSection） */
function isListSection(title) {
  return /^Bonus$/i.test(String(title || '').replace(/\[\[|\]\]/g, '').trim());
}
const openFolds = new Set(); // 展开过的折叠块：改状态/新增后重新渲染时保持展开
const foldKey = title => String(title || '').replace(/\[\[|\]\]/g, '').trim().toLowerCase();

/* 顶部统计（进行中/已完成 chip 及其清单、高优置顶）只数本月要做的任务：Mos 是月度目标、
   清单分区（Bonus）是长期愿望清单，每月原样带着走、不会在当月做完，算进去只会把数撑大。
   分区自己的角标和清单标题不受影响 */
function isGoalSection(title) {
  return /^Mos$/i.test(String(title || '').replace(/\[\[|\]\]/g, '').trim());
}
function pageTasks() {
  return PAGE.blocks.filter(b => b.kind === 'task' && b.text && !isGoalSection(b.section) && !isListSection(b.section));
}

let plainBuf = [], plainLines = 0;

function renderPage() {
  hideMetaPanel();
  const name = PAGE.name;
  const isPlan = /^plan-\d{4}-\d{2}$/.test(name);
  $('#pageTitle').innerHTML = isPlan ? monthZh(name) + ' <span class="title-suffix">计划</span>' : escapeHtml(name);
  const isCur = name === `plan-${DATA.today.year}-${String(DATA.today.month).padStart(2, '0')}`;

  const tasks = pageTasks();
  const open = tasks.filter(b => b.status && b.status !== 'DONE' && b.status !== 'CANCELED');
  const done = tasks.filter(b => b.status === 'DONE' || b.status === 'CANCELED');
  $('#pageMeta').innerHTML =
    `<span class="meta-chip on link" data-kind="open">${open.length} 项进行中</span>` +
    `<span class="meta-chip ok link" data-kind="done">${done.length} 项已完成</span>` +
    (isCur ? '<span class="meta-chip passive">当前月</span>' : '');

  $('#btnGen').hidden = !isPlan;
  $('#btnOpenLogseq').hidden = STATIC;
  $('#btnDownload').hidden = !STATIC;
  $('#btnDeletePage').hidden = false;
  if (!STATIC) $('#btnOpenLogseq').onclick = () => {
    window.open(`logseq://graph/${encodeURIComponent(DATA.graphName)}?page=${encodeURIComponent(name)}`);
  };

  const curName = `plan-${DATA.today.year}-${String(DATA.today.month).padStart(2, '0')}`;
  const curExists = DATA.months.some(m => m.name === curName);
  if (isPlan && !curExists) {
    $('#banner').innerHTML = `<div class="banner">📌 本月（${monthZh(curName)}）还没有计划。<button class="btn small primary" id="bannerGen">立即生成</button></div>`;
    $('#bannerGen').addEventListener('click', openGenDialog);
  } else {
    $('#banner').innerHTML = '';
  }

  const c = $('#content');
  c.innerHTML = '';
  let sectionEl = null, lastSection = null;
  plainBuf = []; plainLines = 0;
  let secState = null; // {badge, total, done}

  // 置顶：未完成的高优（[#A]）任务汇总，点击跳到原位置
  const pins = tasks.filter(t => t.priority === 'A' && t.status !== 'DONE' && t.status !== 'CANCELED');
  if (pins.length) {
    const pin = document.createElement('section');
    pin.className = 'pin';
    pin._noAdd = true;
    pin.innerHTML = `<h2>❗ 高优先级 <span class="sec-badge pin-badge">${pins.length}</span></h2>`;
    pins.forEach(b => {
      const row = document.createElement('div');
      row.className = 'mp-row pin-row';
      row.innerHTML =
        `<span class="chip st-${b.status || 'none'}">${b.status || '·'}</span>` +
        `<span class="prio p-A">❗A</span>` +
        `<span class="mp-text">${renderText(b.text)}</span>` +
        (b.section ? `<span class="mp-sec">${escapeHtml(b.section.replace(/\[\[|\]\]/g, ''))}</span>` : '');
      row.title = '点击跳到原位置';
      row.addEventListener('click', () => scrollToBlock(b.start));
      pin.appendChild(row);
    });
    c.appendChild(pin);
  }

  // 预处理：把连续的"数字型小节标题"（理财参考表）合并成一条
  const blocks = mergeRefTables(PAGE.blocks);

  const flushPlain = () => {
    if (!plainBuf.length) return;
    const wrap = document.createElement('div');
    // 清单分区本身已经是折叠块，里面的普通行直接列出，不再套一层「模板 / 笔记」
    if (plainLines > 8 && !sectionEl._body) {
      const d = document.createElement('details');
      d.className = 'plain-details';
      d.innerHTML = `<summary>📄 模板 / 笔记（${plainLines} 行）</summary>`;
      const inner = document.createElement('div');
      inner.className = 'plain-body';
      inner.innerHTML = plainBuf.join('');
      d.appendChild(inner);
      wrap.appendChild(d);
    } else {
      wrap.className = 'plain-inline';
      wrap.innerHTML = plainBuf.join('');
    }
    wrap.dataset.plainLines = String(plainLines);
    (sectionEl._body || sectionEl).appendChild(wrap);
    plainBuf = []; plainLines = 0;
  };

  const newSection = (title) => {
    sectionEl = document.createElement('section');
    sectionEl._lastEnd = -1;
    sectionEl._taskCount = 0;
    sectionEl._hasContent = false;
    sectionEl._title = title || '';
    sectionEl._untitled = !title;
    if (!title) sectionEl.classList.add('no-title');
    const color = sectionColor(title);
    sectionEl.style.setProperty('--sec', color.a);
    sectionEl.style.setProperty('--sec-ink', color.i);
    let badge = null;
    if (title) {
      const h = document.createElement('h2');
      h.innerHTML = renderText(title) + ' <span class="sec-badge"></span>';
      badge = h.querySelector('.sec-badge');
      sectionEl.appendChild(h);
    }
    if (isListSection(title)) {
      const d = document.createElement('details');
      d.className = 'plain-details list-fold';
      d.innerHTML = '<summary></summary><div class="plain-body list-body"></div>';
      d.open = openFolds.has(foldKey(title));
      d.addEventListener('toggle', () => {
        if (d.open) openFolds.add(foldKey(title)); else openFolds.delete(foldKey(title));
      });
      sectionEl.appendChild(d);
      sectionEl._fold = d;
      sectionEl._body = d.querySelector('.list-body');
    }
    c.appendChild(sectionEl);
    secState = { badge: badge, total: 0, done: 0 };
    lastSection = title;
  };

  const ensureSection = (title) => {
    if (sectionEl && title === lastSection) return;
    flushPlain();
    newSection(title);
  };

  const bumpTask = (b) => {
    if (!secState) return;
    secState.total++;
    if (b.status === 'DONE' || b.status === 'CANCELED') secState.done++;
    sectionEl._taskCount = secState.total;
    if (secState.badge) {
      const left = secState.total - secState.done;
      secState.badge.textContent = left > 0 ? left + ' 项待办' : (secState.total ? '全部完成 ✓' : '');
      secState.badge.classList.toggle('all-done', left === 0 && secState.total > 0);
    }
  };

  for (const b of blocks) {
    if (b.kind === 'refblock') {
      flushPlain();
      ensureSection(b.title);
      sectionEl._noAdd = true;
      sectionEl.style.setProperty('--sec', GOLD.a);
      sectionEl.style.setProperty('--sec-ink', GOLD.i);
      const d = document.createElement('details');
      d.className = 'plain-details ref-table';
      d.innerHTML = `<summary>📑 参考表（${b.items.length} 条）</summary><div class="plain-body">${
        b.items.map(x => `<div class="plain-line">${renderText(x.text)}</div>`).join('')}</div>`;
      sectionEl.appendChild(d);
      continue;
    }
    if (b.kind === 'heading' && b.level <= 2) {
      ensureSection(b.text);
      sectionEl._lastEnd = b.end;
      if (childLines(b).length) sectionEl._hasContent = true;
      pushChildPlain(b);
      continue;
    }
    if (!sectionEl) newSection('');
    ensureSection(b.section || '');
    if (b.kind === 'heading') {
      flushPlain();
      const h = document.createElement('h3');
      h.innerHTML = renderText(b.text);
      (sectionEl._body || sectionEl).appendChild(h);
      sectionEl._hasContent = true;
      sectionEl._lastEnd = b.end;
      pushChildPlain(b);
      continue;
    }
    if (b.kind === 'task' || (b.kind === 'bullet' && b.text)) {
      if (b.kind !== 'task' && isMetaOnly(b)) { sectionEl._lastEnd = b.end; continue; }
      flushPlain();
      const wrap = blockEl(b);
      (sectionEl._body || sectionEl).appendChild(wrap);
      if (b.kind === 'task') bumpTask(b);
      else sectionEl._hasContent = true;
      sectionEl._lastEnd = b.end;
    } else if (b.kind === 'bullet') {
      if (isMetaOnly(b)) { sectionEl._lastEnd = b.end; continue; }
      if (childLines(b).length) sectionEl._hasContent = true;
      pushChildPlain(b);
      sectionEl._lastEnd = b.end;
    }
  }
  flushPlain();

  // 清单分区的折叠块标题：条数 + 待办数；没有内容时整个折叠块不显示
  c.querySelectorAll('section').forEach((sec) => {
    const d = sec._fold;
    if (!d) return;
    const body = sec._body;
    let items = body.querySelectorAll(':scope > .block').length;
    body.querySelectorAll(':scope > [data-plain-lines]').forEach(w => { items += Number(w.dataset.plainLines); });
    if (!items) { d.hidden = true; return; }
    const open = body.querySelectorAll(':scope > .block:not(.is-done) .chip').length;
    d.querySelector('summary').textContent = `🎁 清单（${items} 条${open ? `，${open} 项待办` : ''}）`;
  });

  // 添加入口：除了开头无标题区、利息表、纯模板参考分区（健康等），其余都可以添加
  const ALWAYS_ADD = /^(自媒体|工作|Bonus)/;
  const sections = c.querySelectorAll('section');
  sections.forEach((sec) => {
    if (sec._noAdd || sec._untitled) return;
    if (!ALWAYS_ADD.test(sec._title) && sec._taskCount === 0 && sec._hasContent) return;
    attachAddBar(sec);
  });

  if (STATIC && window.StaticData) window.StaticData.hydrateImages(c);
}

/* 连续的、标题含数字的二级标题（如 `## 100 * 5% / 12 = 0.42`）合并为一条参考表 */
function isRefHead(b) {
  return b.kind === 'heading' && b.level <= 2 && /\d/.test(b.text);
}
function mergeRefTables(raw) {
  const out = [];
  let i = 0;
  while (i < raw.length) {
    const b = raw[i];
    if (isRefHead(b)) {
      const group = [b];
      let j = i + 1;
      while (j < raw.length) {
        const n = raw[j];
        if (isRefHead(n)) { group.push(n); j++; continue; }
        if (n.kind === 'bullet' && !n.text) { j++; continue; } // 空占位行
        break;
      }
      if (group.length >= 2) {
        out.push({ kind: 'refblock', title: '利息表', items: group.slice(1) });
        i = j;
        continue;
      }
    }
    out.push(b);
    i++;
  }
  return out;
}

function pushChildPlain(b) {
  const sub = childLines(b);
  if (!sub.length) return;
  plainBuf.push(sub.map(renderPlainLine).join(''));
  plainLines += sub.length;
}

/* 纯日志空块：没有文字内容，只剩 LOGBOOK/CLOCK 计时残留（logseq 删文字后遗留的壳） */
function isMetaOnly(b) {
  const META_RE = /^\s*(?::LOGBOOK:|:END:|CLOCK:|\* State |SCHEDULED:|DEADLINE:)/;
  const first = PAGE.lines[b.start];
  const firstText = first.replace(/^\s*-\s?/, '').trim();
  if (firstText && firstText !== ':LOGBOOK:') return false;
  for (let k = b.start; k <= b.end; k++) {
    const l = PAGE.lines[k];
    if (!l.trim()) continue;
    if (!META_RE.test(l)) return false;
  }
  return true;
}

function childLines(b) {
  const out = [];
  for (let k = b.start + 1; k <= b.end; k++) {
    const l = PAGE.lines[k];
    if (!l.trim()) continue;
    if (/^\s*-\s*$/.test(l)) continue; // 空占位 bullet
    if (/^\s*:(LOGBOOK|END):\s*$/.test(l)) continue;
    if (/^\s*CLOCK:/.test(l)) continue;
    if (/^\s*\* State /.test(l)) continue;
    out.push({ k: k, text: l });
  }
  return out;
}

/* 折叠笔记里的普通行：原始 markdown 横杠换成圆点，带序号的行保留序号；悬浮可单行删除 */
function renderPlainLine(item) {
  const s = item.text.replace(/\t/g, '    ');
  const del = `<button class="pl-del" data-line="${item.k}" title="删除此行">✕</button>`;
  let m = /^\s*-\s+(.+)$/.exec(s);
  if (m) return `<div class="plain-line pl-item">${renderText(m[1])}${del}</div>`;
  m = /^\s*(\d+[.)])\s+(.+)$/.exec(s);
  if (m) return `<div class="plain-line pl-item pl-num"><span class="pl-no">${m[1]}</span>${renderText(m[2])}${del}</div>`;
  return `<div class="plain-line pl-cont">${renderText(s)}${del}</div>`;
}

/* 行级删除（折叠笔记 / 任务子行里的单行 ✕） */
document.addEventListener('click', async e => {
  const del = e.target.closest('.pl-del');
  if (!del) return;
  e.stopPropagation();
  if (!confirm('删除这一行？')) return;
  const r = await DS.del({ name: PAGE.name, line: parseInt(del.dataset.line, 10) });
  if (!r.ok) { toast(r.body.message || r.body.error || '删除失败', true); return; }
  noteSelfWrite(PAGE.name);
  toast('已删除');
  loadPage(PAGE.name);
});

/* ---------- 块渲染（含悬浮编辑/删除） ---------- */
function blockEl(b) {
  const isHigh = b.priority === 'A';
  const wrap = document.createElement('div');
  wrap.className = 'block' + (b.status === 'DONE' || b.status === 'CANCELED' ? ' is-done' : '') + (isHigh ? ' high-prio' : '');
  wrap.dataset.line = b.start;

  const row = document.createElement('div');
  row.className = b.kind === 'task' ? 'task' : 'plainline';
  if (b.kind === 'task') {
    row.innerHTML =
      `<span class="chip st-${b.status || 'none'}" data-line="${b.start}">${b.status || '·'}</span>` +
      (b.priority ? `<span class="prio p-${b.priority}" title="优先级 ${b.priority}">${isHigh ? '❗' : ''}${b.priority}</span>` : '') +
      `<span class="task-text">${renderText(b.text)}</span>`;
  } else {
    row.innerHTML = `<span class="task-text">${renderText(b.text)}</span>`;
  }
  wrap.appendChild(row);

  const sub = childLines(b);
  if (sub.length) {
    const d = document.createElement('div');
    d.className = 'task-sub';
    d.innerHTML = sub.map(renderPlainLine).join('');
    wrap.appendChild(d);
  }

  const actions = document.createElement('div');
  actions.className = 'row-actions';
  actions.innerHTML = `<button class="ra ra-edit" title="编辑">✎</button><button class="ra ra-del" title="删除">✕</button>`;
  wrap.appendChild(actions);

  actions.querySelector('.ra-edit').addEventListener('click', e => { e.stopPropagation(); startEdit(wrap, b); });
  actions.querySelector('.ra-del').addEventListener('click', async e => {
    e.stopPropagation();
    if (!confirm('删除这条内容？（连同其子内容，旧月份数据建议保留）')) return;
    const r = await DS.del({ name: PAGE.name, line: b.start });
    if (!r.ok) { toast(r.body.message || r.body.error || '删除失败', true); return; }
    noteSelfWrite(PAGE.name);
    toast('已删除');
    loadPage(PAGE.name);
  });

  const chip = row.querySelector('.chip');
  if (chip) chip.addEventListener('click', e => { e.stopPropagation(); showStatusMenu(e.clientX, e.clientY, b); });
  return wrap;
}

/* ---------- 行内编辑（整块：首行 + 子行） ---------- */
function startEdit(wrap, b) {
  if (wrap.querySelector('.editor')) return;
  const children = childLines(b).map(it => it.text.replace(/^\s+/, ''));
  const hasChildren = children.length > 0;
  const editor = document.createElement('div');
  editor.className = 'editor';
  editor.innerHTML =
    `<textarea spellcheck="false"></textarea>
     <div class="editor-actions">
       <span class="muted-small ed-hint">Enter 保存 · Esc 取消</span>
       <button class="btn small ghost ed-cancel">取消</button>
       <button class="btn small primary ed-save">保存</button>
     </div>`;
  const ta = editor.querySelector('textarea');
  const hint = editor.querySelector('.ed-hint');
  ta.value = hasChildren ? b.text + '\n' + children.join('\n') : b.text;
  ta.style.minHeight = Math.min(340, 56 + ta.value.split('\n').length * 20) + 'px';
  const updateHint = () => {
    hint.textContent = ta.value.includes('\n') ? '⌘/Ctrl+Enter 保存 · Enter 换行 · Esc 取消' : 'Enter 保存 · Esc 取消';
  };
  updateHint();
  wrap.style.display = 'none';
  wrap.parentNode.insertBefore(editor, wrap.nextSibling);
  ta.focus();
  ta.selectionStart = ta.value.length;

  const cancel = () => { editor.remove(); wrap.style.display = ''; };
  const save = async () => {
    const text = ta.value.replace(/\s+$/, '');
    if (!text.trim()) { toast('内容不能为空', true); return; }
    const r = await DS.edit({ name: PAGE.name, line: b.start, text: text });
    if (!r.ok) { toast(r.body.message || r.body.error || '保存失败', true); return; }
    noteSelfWrite(PAGE.name);
    toast('已保存');
    loadPage(PAGE.name);
  };
  editor.querySelector('.ed-cancel').addEventListener('click', cancel);
  editor.querySelector('.ed-save').addEventListener('click', save);
  ta.addEventListener('input', updateHint);
  ta.addEventListener('keydown', e => {
    const multiline = ta.value.includes('\n');
    if (e.key === 'Escape') { cancel(); return; }
    if (e.key === 'Enter') {
      if (!multiline || e.metaKey || e.ctrlKey) { e.preventDefault(); save(); }
    }
  });
}

/* ---------- 分区末尾新增 ---------- */
function attachAddBar(sectionEl) {
  const bar = document.createElement('div');
  bar.className = 'add-bar';
  bar.innerHTML = `<button class="add-btn">＋ 添加</button>
    <div class="add-form" hidden>
      <select class="add-status">${ADD_STATUS.map(s => `<option value="${s}">${s === '' ? '无状态' : s}</option>`).join('')}</select>
      <input class="add-input" placeholder="新条目内容，Enter 添加…">
      <button class="btn small primary add-ok">添加</button>
      <button class="btn small ghost add-cancel">取消</button>
    </div>`;
  sectionEl.appendChild(bar);
  const btn = bar.querySelector('.add-btn');
  const form = bar.querySelector('.add-form');
  const input = bar.querySelector('.add-input');
  const show = () => {
    btn.hidden = true; form.hidden = false; input.focus();
  };
  const hide = () => { btn.hidden = false; form.hidden = true; input.value = ''; };
  btn.addEventListener('click', show);
  bar.querySelector('.add-cancel').addEventListener('click', hide);
  const submit = async () => {
    const text = input.value.trim();
    if (!text) return;
    const afterLine = sectionEl._lastEnd != null ? sectionEl._lastEnd : -1;
    const r = await DS.add({
      name: PAGE.name, afterLine: afterLine,
      status: bar.querySelector('.add-status').value, text: text
    });
    if (!r.ok) { toast(r.body.error || '添加失败', true); return; }
    noteSelfWrite(PAGE.name);
    toast('已添加');
    if (sectionEl._fold) openFolds.add(foldKey(sectionEl._title)); // 折叠的清单分区：添加后展开，让人看到新条目
    loadPage(PAGE.name);
  };
  bar.querySelector('.add-ok').addEventListener('click', submit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    if (e.key === 'Escape') hide();
  });
}

/* ---------- 进行中 / 已完成 清单面板 ---------- */
function hideMetaPanel() {
  const p = document.querySelector('#metaPanel');
  if (p) p.remove();
}
function toggleMetaPanel(kind) {
  const existing = document.querySelector('#metaPanel');
  if (existing) {
    if (existing.dataset.kind === kind) { existing.remove(); return; }
    existing.remove();
  }
  const tasks = pageTasks();
  const list = kind === 'open'
    ? tasks.filter(b => b.status && b.status !== 'DONE' && b.status !== 'CANCELED')
    : tasks.filter(b => b.status === 'DONE' || b.status === 'CANCELED');
  const panel = document.createElement('div');
  panel.id = 'metaPanel';
  panel.dataset.kind = kind;
  let html = `<div class="mp-title">${kind === 'open' ? '进行中' : '已完成'} · ${list.length}</div>`;
  html += list.map(b =>
    `<div class="mp-row" data-line="${b.start}">
       <span class="chip st-${b.status || 'none'}">${b.status || '·'}</span>
       ${b.priority ? `<span class="prio p-${b.priority}">${b.priority}</span>` : ''}
       <span class="mp-text">${renderText(b.text)}</span>
       ${b.section ? `<span class="mp-sec">${escapeHtml(b.section.replace(/\[\[|\]\]/g, ''))}</span>` : ''}
     </div>`).join('');
  if (!list.length) html += '<div class="mp-empty">暂无</div>';
  panel.innerHTML = html;
  panel.addEventListener('click', e => {
    const row = e.target.closest('.mp-row');
    if (!row) return;
    hideMetaPanel();
    scrollToBlock(parseInt(row.dataset.line, 10));
  });
  document.querySelector('.head-titles').appendChild(panel);
}
function scrollToBlock(line) {
  const el = document.querySelector('.block[data-line="' + line + '"]');
  if (!el) return;
  // 目标在折叠块里（如 Bonus 清单）时先展开，否则滚过去也看不见
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.tagName === 'DETAILS') p.open = true;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

/* ---------- 状态菜单 ---------- */
function showStatusMenu(x, y, block) {
  const menu = $('#statusMenu');
  let html = '';
  for (const s of STATUS_ORDER) {
    const cur = (block.status || '') === s;
    html += `<div class="sm-item ${cur ? 'cur' : ''}" data-s="${s}">${s ? `<span class="chip st-${s}">${s}</span>` : '<span class="chip st-none">无状态</span>'}</div>`;
  }
  menu.innerHTML = html;
  menu.hidden = false;
  const rect = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, window.innerWidth - rect.width - 8) + 'px';
  menu.style.top = Math.min(y + 6, window.innerHeight - rect.height - 8) + 'px';
  menu.querySelectorAll('.sm-item').forEach(item => {
    item.addEventListener('click', async () => {
      menu.hidden = true;
      const r = await DS.status({ name: PAGE.name, line: block.start, status: item.dataset.s });
      if (!r.ok) { toast(r.body.error || '修改失败', true); return; }
      noteSelfWrite(PAGE.name);
      toast('已更新状态');
      loadPage(PAGE.name);
    });
  });
}
document.addEventListener('click', e => {
  $('#statusMenu').hidden = true;
  if (!e.target.closest('#metaPanel') && !e.target.closest('.meta-chip.link')) hideMetaPanel();
});
// 顶部统计 chip：点击在当前位置展开清单
document.addEventListener('click', e => {
  const chip = e.target.closest('.meta-chip.link');
  if (!chip) return;
  e.stopPropagation();
  toggleMetaPanel(chip.dataset.kind);
});

/* ---------- wikilink 跳转（页面不存在则创建，和 logseq 行为一致） ---------- */
document.addEventListener('click', async e => {
  const a = e.target.closest('a.wikilink');
  if (!a) return;
  e.preventDefault();
  const name = a.dataset.page;
  if (!name) return;
  if (DATA.months.some(m => m.name === name) || DATA.pages.includes(name)) {
    loadPage(name);
    return;
  }
  const r = await DS.createPage({ name: name });
  if (!r.ok) { toast(r.body.error || '创建失败', true); return; }
  await refreshData();
  toast('已创建页面：' + name);
  loadPage(name);
});

/* ---------- 实时同步（SSE） ---------- */
let lastSelfWrite = { file: null, at: 0 };
function noteSelfWrite(name) { lastSelfWrite = { file: name + '.md', at: Date.now() }; }
let reloadTimer = null;
function scheduleReload(file) {
  if (!PAGE || file !== PAGE.name + '.md') return;
  if (file === lastSelfWrite.file && Date.now() - lastSelfWrite.at < 2000) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => loadPage(PAGE.name), 400);
}
function connectEvents() {
  const dot = $('#syncDot'), txt = $('#syncText');
  if (STATIC) {
    dot.className = 'sync-dot on';
    txt.textContent = '本地数据 · 不上传服务器';
    return;
  }
  const es = new EventSource('/api/events');
  es.onopen = () => { dot.className = 'sync-dot on'; txt.textContent = '已连接，自动同步'; };
  es.onerror = () => { dot.className = 'sync-dot off'; txt.textContent = '连接断开，重试中…'; };
  es.onmessage = e => {
    try { scheduleReload(JSON.parse(e.data).file); } catch (_) {}
  };
  // 从别的窗口切回来时也刷新一次
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && PAGE) loadPage(PAGE.name);
  });
}

/* ---------- 生成新月计划 ---------- */
function nextMonth(ym) {
  const m = /^plan-(\d{4})-(\d{2})$/.exec(ym);
  let y = +m[1], mo = +m[2] + 1;
  if (mo > 12) { mo = 1; y++; }
  return y + '-' + String(mo).padStart(2, '0');
}

function openGenDialog() {
  if (!DATA.months.length) { toast('还没有任何月度计划', true); return; }
  const dlg = $('#genDialog');
  const sel = $('#genSource');
  sel.innerHTML = `<option value="">不携带（纯模板）</option>` +
    DATA.months.slice().reverse()
      .map(m => `<option value="${m.name}">${monthZh(m.name)}</option>`).join('');
  sel.value = DATA.months[DATA.months.length - 1].name;
  $('#genTarget').value = nextMonth(sel.value === '' ? DATA.months[DATA.months.length - 1].name : sel.value);
  $('#genPreview').hidden = true;
  $('#genPreview').innerHTML = '';
  $('#genOverwrite').hidden = true;
  $('#genGo').disabled = false;
  dlg.showModal();
  sel.onchange = () => {
    const base = sel.value === '' ? DATA.months[DATA.months.length - 1].name : sel.value;
    $('#genTarget').value = nextMonth(base);
    $('#genPreview').hidden = true;
  };
}

async function previewGen() {
  const source = $('#genSource').value;
  const target = $('#genTarget').value.trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(target)) { toast('目标月份格式应为 YYYY-MM', true); return; }
  const r = await DS.preview({ source: source, target: target, cleanOpen: $('#genClean').checked });
  if (!r.ok) { toast(r.body.error || '预览失败', true); return; }
  const d = r.body;
  const carried = d.carried, done = d.droppedDone;
  let html =
    `<div class="pv-row ok">✓ 模板 + ${carried.length} 项（未完成事项 + Bonus 清单）</div>
     <div class="pv-row bad">✕ 跳过 ${done.length} 项已完成</div>`;
  if (carried.length) {
    html += `<details class="pv-details"><summary>带入的条目（按分区）</summary><ul>${carried.map(x =>
      `<li>${x.section ? `<span class="pv-sec">${escapeHtml(x.section.replace(/\[\[|\]\]/g, ''))}</span>` : ''}<span class="chip st-${x.status || 'none'}">${x.status || '·'}</span> ${renderText(x.text)}</li>`).join('')}</ul></details>`;
  }
  if (done.length) {
    html += `<details class="pv-details"><summary>跳过的已完成条目</summary><ul>${done.map(x =>
      `<li><s>${renderText(x.text)}</s></li>`).join('')}</ul></details>`;
  }
  const pv = $('#genPreview');
  pv.innerHTML = html;
  pv.hidden = false;
  $('#genOverwrite').hidden = !d.targetExists;
}

async function submitGen() {
  const source = $('#genSource').value;
  const target = $('#genTarget').value.trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(target)) { toast('目标月份格式应为 YYYY-MM', true); return; }
  const overwrite = $('#genOverwrite').hidden === false && $('#genOverwriteChk').checked;
  const r = await DS.generate({
    source: source,
    target: target,
    cleanOpen: $('#genClean').checked,
    overwrite: overwrite
  });
  if (!r.ok) {
    if (r.body.error === 'EXISTS') {
      // 免预览流程里首次撞到已存在：展开覆盖确认
      $('#genOverwrite').hidden = false;
      $('#genOverwriteChk').checked = false;
      toast('目标月份已存在，勾选「确认覆盖」后再点生成', true);
      return;
    }
    toast(r.body.error || '生成失败', true);
    return;
  }
  $('#genDialog').close();
  toast(`已生成 ${target}：模板 + 携带 ${r.body.carried} 项`);
  await refreshData();
  loadPage('plan-' + target);
}

/* ---------- 读书墙 ---------- */
let bookYear = null;
async function loadBooks() {
  const r = await DS.books();
  if (!r.ok) { toast('加载失败', true); return; }
  VIEW = { type: 'books' };
  PAGE = null;
  renderSidebar();
  $('#pageTitle').innerHTML = '📚 读书墙';
  $('#pageMeta').innerHTML = '';
  $('#btnGen').hidden = true;
  $('#btnDeletePage').hidden = true;
  $('#btnOpenLogseq').hidden = true;
  $('#banner').innerHTML = '';
  const d = r.body;

  // 年份统计
  const byYear = {};
  d.books.forEach(b => { const y = b.month.slice(0, 4); byYear[y] = (byYear[y] || 0) + 1; });
  const years = Object.keys(byYear).sort();
  const c = $('#content');
  c.innerHTML = `
    <div class="books-hero">
      <div class="big-num">${d.total}<span class="big-unit">本</span></div>
      <div class="muted">2022 年至今读完的书</div>
      <div class="year-chips">${years.map(y =>
        `<button class="chip year-chip ${bookYear === y ? 'active' : ''}" data-y="${y}">${y} · ${byYear[y]}</button>`).join('')}
      ${bookYear ? '<button class="chip year-chip" data-y="">全部</button>' : ''}</div>
    </div>
    <div class="book-wall"></div>`;
  c.querySelectorAll('.year-chip').forEach(ch =>
    ch.addEventListener('click', () => { bookYear = ch.dataset.y || null; loadBooks(); }));

  const wall = c.querySelector('.book-wall');
  const list = d.books.filter(b => !bookYear || b.month.startsWith(bookYear)).reverse();
  list.forEach(b => {
    const card = document.createElement('a');
    card.className = 'book-card';
    card.href = '#' + b.file;
    card.title = b.text;
    card.innerHTML =
      `<div class="bc-month">${b.month} 完成</div>` +
      `<div class="bc-title">${renderText(b.text)}</div>`;
    card.addEventListener('click', e => { e.preventDefault(); loadPage(b.file); });
    wall.appendChild(card);
  });
  if (!list.length) wall.innerHTML = '<div class="muted-small">这个年份还没有读完的书</div>';
}

/* ---------- 初始化 ---------- */
async function refreshData() {
  const r = await DS.data();
  DATA = r.body;
}

/* ---------- 静态模式欢迎页（选择数据目录 / 上传文件） ---------- */
function showWelcome(needPermission) {
  $('#pageTitle').textContent = 'Logseq 计划助手';
  $('#pageMeta').innerHTML = '';
  $('#btnGen').hidden = true;
  $('#btnOpenLogseq').hidden = true;
  $('#btnDeletePage').hidden = true;
  $('#banner').innerHTML = '';
  const secure = window.isSecureContext;
  const fsApi = typeof window.showDirectoryPicker === 'function';
  // 按钮始终展示：不可用时置灰 + 原因说明，让用户知道功能存在
  const canPick = secure && fsApi;
  let pickTitle = '';
  let diag = '';
  if (!needPermission && !canPick) {
    if (!secure) {
      pickTitle = 'HTTP 页面浏览器禁止目录访问：点击下方提示里的 HTTPS 链接切换后刷新即可';
      diag = `<p class="w-warn">当前是通过 <b>HTTP</b> 打开的，浏览器会禁止目录访问，所以上面的按钮是灰的。<br>
        <a class="w-link" href="https://${location.host}${location.pathname}">点此切换到 HTTPS 重新打开</a>，按钮就能用了。</p>`;
    } else {
      pickTitle = '当前浏览器关闭了目录访问能力：Brave 请开启 brave://flags/#file-system-access-api 后重启浏览器';
      diag = `<p class="w-warn">你的浏览器内核支持、但默认关闭了「文件目录访问」（Brave 出于隐私默认关闭），所以上面的按钮是灰的。<br>
        打开 <b>brave://flags/#file-system-access-api</b> 设为 Enabled 并重启浏览器，刷新本页即可开启。</p>`;
    }
  }
  $('#content').innerHTML = `
    <div class="welcome">
      <div class="w-logo">✦</div>
      <h2>把你的 Logseq 库装进来</h2>
      <p class="w-desc">所有数据只在你自己的浏览器里处理，<b>不会上传到任何服务器</b>。<br>
      选择你的 Logseq 库目录（含 pages/ 的那个文件夹）后即可浏览和编辑，改动直接写回你本地的 md 文件。</p>
      ${needPermission
        ? '<button class="btn primary" id="wReconnect">🔗 重新连接上次的数据目录</button>'
        : `<button class="btn primary" id="wPick" ${canPick ? '' : 'disabled title="' + escapeHtml(pickTitle) + '"'}>📁 选择数据目录</button>`}
      ${diag}
      <div class="w-or">或</div>
      <button class="btn" id="wUpload">⬆️ 上传 pages 文件夹</button>
      <p class="muted-small w-hint">两种方式都支持编辑：目录方式改动写回本地 md；上传方式的数据保存在此浏览器中（刷新不丢），可用侧边栏「导出全部 md」取回。</p>
    </div>`;
  const pick = $('#wPick');
  if (pick) pick.addEventListener('click', () => {
    window.StaticData.pickDirectory().then(() => init()).catch(e => {
      if (e && e.name !== 'AbortError') toast('选择目录失败：' + e.message, true);
    });
  });
  const re = $('#wReconnect');
  if (re) re.addEventListener('click', () => {
    window.StaticData.reconnect().then(ok => {
      if (ok) init();
      else toast('未获得目录权限', true);
    });
  });
  $('#wUpload').addEventListener('click', () => $('#dirInput').click());
}

async function init() {
  $('#pageFilter').addEventListener('input', renderPageList);
  $('#btnGen').addEventListener('click', openGenDialog);
  $('#genPreviewBtn').addEventListener('click', previewGen);
  $('#genGo').addEventListener('click', submitGen);
  $('#genCancel').addEventListener('click', () => $('#genDialog').close());
  $('#navBooks').addEventListener('click', loadBooks);
  $('#btnDownload').addEventListener('click', () => { if (PAGE) window.StaticData.exportPage(PAGE.name); });
  $('#btnExportAll').addEventListener('click', () => {
    if (!window.StaticData.hasData()) { toast('没有可导出的数据', true); return; }
    if (!confirm('将下载 pages/ 下全部 ' + 'md 文件（浏览器可能询问是否允许多文件下载），继续？')) return;
    window.StaticData.exportAll();
  });
  $('#btnReload').addEventListener('click', () => {
    if (PAGE) loadPage(PAGE.name);
    refreshData().then(renderSidebar);
  });
  $('#btnDeletePage').addEventListener('click', async () => {
    if (!PAGE) return;
    const name = PAGE.name;
    if (!confirm('确定删除页面「' + name + '」？\n\n文件会先自动备份到 logseq/bak/pages/，可随时找回。')) return;
    const r = await DS.deletePage({ name: name });
    if (!r.ok) { toast(r.body.error || '删除失败', true); return; }
    toast('已删除「' + name + '」（有备份）');
    PAGE = null; VIEW = null;
    await refreshData();
    // 删完跳到当前月（或最近一个过去的月份）
    const cur = `plan-${DATA.today.year}-${String(DATA.today.month).padStart(2, '0')}`;
    let openName = null;
    if (DATA.months.some(m => m.name === cur)) openName = cur;
    else {
      const past = DATA.months.filter(m => m.year < DATA.today.year || (m.year === DATA.today.year && m.month <= DATA.today.month));
      openName = past.length ? past[past.length - 1].name : (DATA.months.length ? DATA.months[DATA.months.length - 1].name : null);
    }
    if (openName) loadPage(openName);
    else { location.hash = ''; $('#pageTitle').textContent = 'Logseq 计划助手'; $('#content').innerHTML = '<div class="banner">pages/ 下没有月度计划了</div>'; renderSidebar(); }
  });
  connectEvents();

  await refreshData();
  renderSidebar();

  if (STATIC) {
    $('#btnChangeData').hidden = false;
    $('#btnExportAll').hidden = false;
    $('#btnChangeData').addEventListener('click', () => showWelcome(false));
    $('#dirInput').addEventListener('change', e => {
      if (e.target.files.length) {
        window.StaticData.importFiles(e.target.files);
        init();
      }
    });
  }

  if (STATIC && DATA.noData) {
    // 尝试恢复上次的数据目录
    const st = await window.StaticData.tryRestore();
    if (st === 'loaded') { await refreshData(); renderSidebar(); }
    else { showWelcome(st === 'need-permission'); return; }
  }

  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash && (DATA.months.some(m => m.name === hash) || DATA.pages.includes(hash))) {
    loadPage(hash);
  } else if (DATA.months.length) {
    // 默认打开当前月；没有则打开最近一个已过去的月份
    const curName = `plan-${DATA.today.year}-${String(DATA.today.month).padStart(2, '0')}`;
    let openName = curName;
    if (!DATA.months.some(m => m.name === curName)) {
      const past = DATA.months.filter(m =>
        m.year < DATA.today.year || (m.year === DATA.today.year && m.month <= DATA.today.month));
      openName = past.length ? past[past.length - 1].name : DATA.months[DATA.months.length - 1].name;
    }
    loadPage(openName);
  } else {
    $('#pageTitle').textContent = 'Logseq 计划助手';
    $('#content').innerHTML = '<div class="banner">pages/ 下还没有任何页面</div>';
  }
}

init();
