const $ = id => document.getElementById(id);
const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const snapshot = JSON.parse($('snapshot').textContent);
const {files, project} = snapshot;
const base = snapshot.base.slice(0,8), head = snapshot.head.slice(0,8);
const tree = $('tree'), tabs = $('tabs'), view = $('view'), doc = $('doc');
const main = document.querySelector('main');
const small = () => window.innerWidth <= 740;
document.title = project + ' · Trench';

const icons = {
  branch: 'M6 3v12m0 0c0-6 12 0 12-9 M3 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  forward: 'M5 12h14m-6-6 6 6-6 6', back: 'M19 12H5m6-6-6 6 6 6',
  up: 'M12 19V5m-6 6 6-6 6 6', down: 'M12 5v14m-6-6 6 6 6-6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  tree: 'M3 4h18v16H3zM10 4v16M6 8h1m-1 4h1',
  search: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15l6 6',
  folder: 'M2 5h8l2 3h10v12H2z', right: 'M9 6l6 6-6 6', open: 'M6 9l6 6 6-6',
  collapse: 'M6 3l6 6 6-6M6 21l6-6 6 6', expand: 'M6 9l6-6 6 6M6 15l6 6 6-6',
  wrap: 'M3 6h18M3 11h14a3 3 0 0 1 0 6h-5m3-3-3 3 3 3M3 17h5',
  copy: 'M9 9h11v12H9zM5 15H3V3h11v2', close: 'M6 6l12 12M6 18 18 6',
  split: 'M3 4h18v16H3zM12 4v16', unified: 'M3 4h18v16H3zM3 12h18',
  keys: 'M2 5h20v14H2zM5 9h1m3 0h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1m3 0h1M9 15h6',
  definition: 'M8 5H3v14h5M16 5h5v14h-5M7 12h10m-4-4 4 4-4 4',
  check: 'M3 12l6 6 12-12'
};
function icon(key, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el => {
  el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
});

const messages = {
  ...previewMessages, ...definitionMessages,
  changes: ['Changes', 'Изменения'], all: ['All', 'Все'], files: ['Files', 'Файлов'],
  panel: ['File tree', 'Дерево файлов'], search: ['Search files and code', 'Поиск по файлам и коду'],
  clear: ['Clear search', 'Очистить поиск'], noHits: ['No matches', 'Совпадений нет'],
  collapse: ['Collapse all folders', 'Свернуть все папки'], expand: ['Expand all folders', 'Развернуть все папки'],
  expandBranch: ['Expand this subtree', 'Развернуть всю ветку'],
  collapseBranch: ['Collapse subfolders', 'Свернуть все подпапки'],
  closeOthers: ['Close Other Tabs', 'Закрыть другие вкладки'],
  closeLeft: ['Close Tabs to the Left', 'Закрыть вкладки слева'],
  closeRight: ['Close Tabs to the Right', 'Закрыть вкладки справа'],
  M: ['Modified', 'Изменён'], A: ['Added', 'Добавлен'], D: ['Deleted', 'Удалён'],
  R: ['Renamed', 'Переименован'], C: ['Copied', 'Скопирован'], T: ['Type changed', 'Изменён тип'],
  prev: ['Previous change', 'Предыдущее изменение'], next: ['Next change', 'Следующее изменение'],
  back: ['Previous file', 'Предыдущий файл'], forward: ['Next file', 'Следующий файл'],
  unified: ['Unified', 'Вместе'], split: ['Side by side', 'Рядом'],
  wrap: ['Wrap long lines', 'Переносить строки'], fold: ['Fold unchanged lines', 'Свернуть неизменённые строки'],
  keys: ['Keyboard shortcuts', 'Горячие клавиши'], close: ['Close', 'Закрыть'],
  download: ['Download Git patch', 'Скачать патч Git'], copy: ['Copy path', 'Скопировать путь'],
  copied: ['Path copied', 'Путь скопирован'], smaller: ['Decrease font size', 'Уменьшить шрифт'],
  bigger: ['Increase font size', 'Увеличить шрифт'], hint: ['Shift + F7  /  F7  ·  Navigate changes', 'Shift + F7  /  F7  ·  По изменениям'],
  lines: ['lines', 'стр.'], show: ['Show lines', 'Показать строки'],
  clean: ['No differences', 'Изменений нет'], noChanges: ['Nothing changed in this comparison.', 'В выбранном сравнении различий нет.'],
  binary: ['Binary file', 'Двоичный файл'], encoding: ['Text is not UTF-8', 'Текст не в UTF-8'],
  type: ['File type changed', 'Тип файла изменён'], submodule: ['Submodule', 'Подмодуль'],
  same: ['Contents unchanged', 'Содержимое совпадает'], empty: ['Empty file', 'Пустой файл'],
  'Working tree': ['Working tree', 'Рабочая копия'], Index: ['Index', 'Индекс'], 'Empty tree': ['Empty tree', 'Пустое дерево'],
  mergeBase: ['merge base', 'общий предок'], help: ['Show shortcuts', 'Показать горячие клавиши']
};
const bindings = {definition:'', returnToUse:'Ctrl + Alt + ←',
  next:'F7', prev:'Shift + F7', forward:'Alt + →', back:'Alt + ←', panel:'Alt + 1',
  search:'Ctrl + Shift + F', clear:'Esc', help:'?'};
let locale = navigator.language.toLowerCase().startsWith('ru') ? 1 : 0;
const t = key => Object.hasOwn(messages, key) ? messages[key][locale] : key;
const revision = (name, sha) => escapeHtml(sha && name !== 'Empty tree' ? name : t(name));
const baseLabel = () => revision(snapshot.left,base) + (snapshot.merge_base ? ' · ' + t('mergeBase') : '');
const pressed = (id, value) => $(id).setAttribute('aria-pressed', String(value));
const stats = (add, del) => `<span class="plus">+${add}</span>  <span class="minus">−${del}</span>`;
const annotate = (el, text) => { el.title = text; el.setAttribute('aria-label', text); };

function translate() {
  document.documentElement.lang = locale ? 'ru' : 'en';
  bindings.definition = 'F12 · Ctrl/⌘ + B · Ctrl/⌘ + ' + (locale ? 'клик' : 'Click');
  document.querySelectorAll('[data-msg]').forEach(n => {
    const label = t(n.dataset.msg);
    if (n.dataset.icon) n.innerHTML = icon(n.dataset.icon) + label;
    else n.textContent = label;
  });
  document.querySelectorAll('[data-title]').forEach(n => {
    const key = n.dataset.title;
    annotate(n, t(key) + (bindings[key] ? ' (' + bindings[key] + ')' : ''));
  });
  $('locale').innerHTML = ['EN', 'RU'].map((lang, i) =>
    '<span class="' + (locale === i ? 'selected' : '') + '">' + lang + '</span>').join('');
  annotate($('locale'), locale ? 'English' : 'Русский');
  $('q').placeholder = t('search');
  $('q').setAttribute('aria-label', t('search'));
  $('project').textContent = $('project').title = project;
  $('refs').innerHTML = icon('branch') + '<span>' + baseLabel() + '</span>'
    + icon('forward') + '<span>' + revision(snapshot.right,head) + '</span>';
  $('branch').innerHTML = icon('branch') + revision(snapshot.right,head);
  $('bindings').innerHTML = Object.entries(bindings).map(([k, v]) =>
    `<div>${t(k)}<kbd>${v}</kbd></div>`).join('');
  $('total').textContent = t('files') + ' ' + files.length;
}

for (const [index, file] of files.entries()) {
  file.index = index;
  file.type = fileType(file.path);
  setupPreview(file);
  file.name = file.path.split('/').pop();
  file.add = file.del = 0;
  file.after = [];
  file.changes = [];
  file.expanded = new Set();
  file.scroll = file.left = file.change = 0;
  let old = 0;
  for (const [at, removed, added] of file.edits) {
    while (old < at) file.after.push(file.before[old++]);
    file.changes.push([at,removed,file.after.length,added.length]);
    old += removed;
    for (const line of added) file.after.push(line);
    file.add += added.length;
    file.del += removed;
  }
  while (old < file.before.length) file.after.push(file.before[old++]);
  delete file.edits;
}

const sourceFile = f => !f.note && f.changes.length &&
  !['Config', 'TOML', 'Lockfile', 'Git', 'Markdown', 'Text', 'JSON', 'YAML'].includes(f.type.name);
let active = files.find(f => f.kind === 'M' && (sourceFile(f) || f.media))
  || files.find(f => f.kind === 'M' && f.changes.length)
  || files.find(sourceFile) || files.find(f => !f.note && f.changes.length) || files[0];
let opened = [], visible = [], filter = 'all';
let split = !small(), wrap = true, fold = true, font = innerWidth <= 1080 ? 13 : 14;
const closed = new Set();
const directories = new Set();
for (const file of files) {
  let path = file.path;
  while (path.includes('/')) {
    path = path.slice(0, path.lastIndexOf('/'));
    directories.add(path);
  }
}

function setBranch(dir, collapse) {
  for (const path of directories) {
    if (!dir || path === dir || path.startsWith(dir + '/')) {
      if (collapse) closed.add(path);
      else closed.delete(path);
    }
  }
}

function leaf(f, depth) {
  const signs = [f.add ? '+' + f.add : '', f.del ? '−' + f.del : ''].filter(Boolean).join(' ');
  return `<button class="file kind-${f.kind} ${f === active ? 'selected' : ''}"
    style="padding-left:${depth * 13 + 19}px" data-file="${f.index}"
    title="${escapeHtml(t(f.kind) + ' · ' + (f.from ? f.from + ' → ' : '') + f.path)}">
    ${fileIcon(f.type)}<span class="name">${escapeHtml(f.name)}</span><span class="stats">${signs || f.kind}</span></button>`;
}

function folders(list) {
  const root = new Map();
  for (const file of list) {
    let dir = root;
    const parts = file.path.split('/');
    parts.pop();
    for (const part of parts) {
      if (!dir.has(part)) dir.set(part, new Map());
      dir = dir.get(part);
    }
    dir.set(file.name + '/', file);
  }
  return root;
}

function walk(dir, folded, depth = 0, parent = '') {
  const entries = [...dir].sort(([a,x],[b,y]) =>
    Number(y instanceof Map) - Number(x instanceof Map) || a.localeCompare(b));
  let html = '';
  for (let [name, node] of entries) {
    if (!(node instanceof Map)) { html += leaf(node,depth); continue; }
    while (node.size === 1) {
      const [key, child] = node.entries().next().value;
      if (!(child instanceof Map)) break;
      name += '/' + key;
      node = child;
    }
    const full = parent + name, shut = closed.has(full);
    const nested = [...node.values()].some(entry => entry instanceof Map);
    html += `<div class="branch"><button class="dir" data-dir="${escapeHtml(full)}" style="padding-left:${depth * 13 + 2}px"
      aria-expanded="${!shut}">${icon(shut ? 'right' : 'open','arrow')}${icon('folder','folder')}${escapeHtml(name)}</button>`;
    if (nested) {
      const action = folded.has(full) ? 'expand' : 'collapse';
      const label = t(action+'Branch');
      html += `<button class="subtree" data-${action}-dir="${escapeHtml(full)}"
        title="${label}" aria-label="${label}">${icon(action)}</button>`;
    }
    html += '</div>';
    if (!shut) html += walk(node,folded,depth + 1,full + '/');
  }
  return html;
}

function searchRows(f, query) {
  const results = [];
  function match(str, line, side) {
    const pos = str.toLowerCase().indexOf(query);
    if (pos < 0) return;
    const part = (from, to) => escapeHtml(str.slice(from, to));
    results.push(`<button class="result" data-file="${f.index}" data-${side}="${line}" title="${escapeHtml(str)}">
      <small>${side === 'old' ? '−' : ''}${line}</small>${part(Math.max(0,pos-10),pos)}<b>${part(pos,pos+query.length)}</b>${part(pos+query.length,pos+72)}</button>`);
  }
  for (let j = 0; j < f.after.length && results.length < 20; j++) match(f.after[j],j+1,'new');
  for (const [at, removed] of f.changes) {
    for (let j = at; j < at + removed && results.length < 20; j++) match(f.before[j],j+1,'old');
  }
  return results.join('');
}

function drawTree() {
  const query = $('q').value.trim().toLowerCase();
  $('clear').hidden = !query;
  const kinds = ['all', ...new Set(files.map(f => f.kind))];
  $('filters').innerHTML = kinds.map(k => {
    const count = k === 'all' ? files.length : files.filter(f => f.kind === k).length;
    const tag = k === 'all' ? t(k) : `<span class="tag kind-${k}">${k}</span>`;
    return `<button data-filter="${k}" aria-pressed="${filter === k}" title="${t(k)}">${tag} ${count}</button>`;
  }).join('');
  visible = files.filter(f => filter === 'all' || f.kind === filter);
  if (!query) {
    const folded = new Set();
    for (let path of closed) {
      while (path && !folded.has(path)) {
        folded.add(path);
        path = path.slice(0,Math.max(0,path.lastIndexOf('/')));
      }
    }
    tree.innerHTML = walk(folders(visible),folded);
  } else {
    let html = '';
    visible = visible.filter(f => {
      const rows = searchRows(f,query);
      if (!rows && ![f.path,f.from].some(p => p?.toLowerCase().includes(query))) return false;
      html += leaf(f,0) + rows;
      return true;
    });
    tree.innerHTML = html || `<div class="message">${t('noHits')}</div>`;
  }
  $('count').textContent = visible.length;
}

function drawTabs() {
  tabs.innerHTML = opened.map(f => {
    const parent = f.kind === 'context' ? t(f.contextOld ? 'before' : 'after')
      : opened.some(o => o !== f && o.name === f.name) ? f.path.split('/').at(-2) : '';
    return `<div class="tab ${f === active ? 'active' : ''}"><button class="file kind-${f.kind}"
      title="${escapeHtml(f.path)}" data-tab="${f.index}">${fileIcon(f.type)}<span class="short">${escapeHtml(f.name)}</span>
      ${parent ? '<small>' + escapeHtml(parent) + '</small>' : ''}</button>
      ${opened.length > 1 ? '<button class="close" title="' + t('close') + '" data-close="' + f.index + '">' + icon('close') + '</button>' : ''}</div>`;
  }).join('');
  tabs.querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
}


// A small line painter keeps the exported report usable offline.
const keywords = new Set(('as async await break case catch class const continue crate def default do dyn else enum export extends extern false final finally fn for from func function if impl import in interface is let loop match mod move mut new null None of package pass private protected pub public raise ref return self Self static struct super switch this throw trait true try type typeof undefined unsafe use var void where while with yield').split(' '));
const tokens = /\/\/.*|--.*|#.*|\/\*.*|<!--.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|\b(?:0x[0-9A-Fa-f_]+|\d[\d_]*(?:\.\d+)?)\b|[$_\p{ID_Start}][$\p{ID_Continue}]*!?/gu;

function paint(s, type, mask) {
  function part(start, end) {
    if (!mask || end <= mask[0] || start >= mask[1]) return escapeHtml(s.slice(start,end));
    const a = Math.max(start,mask[0]), b = Math.min(end,mask[1]);
    return escapeHtml(s.slice(start,a)) + '<mark>' + escapeHtml(s.slice(a,b)) + '</mark>' + escapeHtml(s.slice(b,end));
  }
  if (s.length > 4096 || !type.comments || type.name === 'Text') {
    const text = part(0,s.length);
    return type.name === 'Markdown' && s.startsWith('#') ? '<span class="fn">' + text + '</span>' : text;
  }
  let html = '', at = 0;
  for (const token of s.matchAll(tokens)) {
    const start = token.index, text = token[0];
    html += part(at,start);
    at = start + text.length;
    let cls = '';
    if (text.startsWith(type.comments) || text.startsWith('/*')) cls = 'comment';
    else if (text.startsWith('#') && type.ext === 'rs') cls = 'attr';
    else if (/^["'`]/.test(text)) cls = type.name === 'JSON' && s[at] === ':' ? 'key' : 'str';
    else if (/^\d/.test(text)) cls = 'num';
    else if (keywords.has(text) || /^(?:[iu](?:8|16|32|64|128|size)|f(?:32|64)|bool|str)$/.test(text)) cls = 'kw';
    else if (text.endsWith('!')) cls = 'mac';
    else if (s[at] === '(') cls = 'fn';
    else if (/^[A-Z]/.test(text)) cls = 'type';
    else if (s[start-1] === '.' || (s[at] === ':' && s[at+1] !== ':')) cls = 'field';
    else if (type.comments === '#' && /^\s*=/.test(s.slice(at))) cls = 'key';
    const value = part(start,at);
    const symbol = /^[$_\p{ID_Start}]/u.test(text) ||
      (cls === 'str' && /\b(?:from|import|require)\b/.test(s)) || /^#\s*include\b/.test(text);
    const attr = symbol ? ' data-col="' + start + '"' : '';
    html += cls || symbol ? '<span class="' + cls + '"' + attr + '>' + value + '</span>' : value;
  }
  return html + part(at,s.length);
}

// Use code points to avoid splitting a surrogate pair at a highlight boundary.
function difference(a, b) {
  const x = Array.from(a), y = Array.from(b);
  let start = 0, end = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  while (end < Math.min(x.length,y.length) - start && x[x.length-1-end] === y[y.length-1-end]) end++;
  const left = x.slice(0,start).join('').length;
  const right = end ? x.slice(-end).join('').length : 0;
  return [[left,a.length-right],[left,b.length-right]];
}

function render(target) {
  const f = active, a = f.before, b = f.after;
  const context = f.kind === 'context', largeSource = context && a.length > 500;
  const preview = f.preview && !f.source;
  const two = preview ? f.compare === 'split' : split && !f.note && !['A','D','context'].includes(f.kind);
  pressed('split',two);
  pressed('unified',!two);
  pressed('fold',fold);
  pressed('wrap',wrap);
  $('split').disabled = !!f.note || ['A','D','context'].includes(f.kind);
  $('definition').hidden = !!(preview || f.note);
  $('fold').disabled = (context && !largeSource) || !!f.note || !a.length || !b.length;
  $('prev').disabled = $('next').disabled = !f.changes.length;
  $('stats').innerHTML = f.note || context ? '' : stats(f.add,f.del);
  $('size').textContent = font + ' px';
  $('language').textContent = f.note ? t(f.note) : f.type.name;
  $('path').title = f.path;
  const parts = f.path.split('/').map(escapeHtml);
  parts[parts.length-1] = '<b>' + parts.at(-1) + '</b>';
  $('path').innerHTML = '<span>' + (f.from ? escapeHtml(f.from) + ' → ' : '') + parts.join('<em>›</em>') + '</span>';
  const old = icon('branch') + '<span>' + baseLabel() + '</span><small>' + base + '</small>';
  const next = icon('branch') + '<span>' + revision(snapshot.right,head) + '</span><small>' + head + '</small>';
  const badge = `<span class="badge kind-${f.kind}">${t(f.kind)}</span>`;
  $('versions').className = two ? 'grid' : '';
  $('versions').innerHTML = context
    ? '<div class="ver">' + (f.contextOld ? old : next) + badge + '</div>' : two
    ? `<div class="ver">${old}</div><div class="divider"></div><div class="ver">${next}${badge}</div>`
    : `<div class="ver">${old}${icon('forward')}${next}${badge}</div>`;
  $('status').textContent = [t(f.kind),f.modes, f.note ? '' : (f.kind === 'D' ? a.length : b.length) + ' ' + t('lines')].filter(Boolean).join('  ·  ');
  if (renderPreview(f)) return;
  $('textControls').hidden = context;
  countLabel();
  doc.classList.toggle('nowrap',!wrap);
  doc.style.setProperty('--font',font + 'px');
  doc.style.setProperty('--gutter',(Math.max(3, String(Math.max(a.length,b.length)).length) * .63 + 1.8) + 'em');
  if (f.note || (!a.length && !b.length)) {
    doc.innerHTML = `<div class="note"><strong>${t(f.note || 'empty')}</strong>${escapeHtml(f.name)}</div>`;
    return;
  }
  const lines = [];
  let i = 0, j = 0, longest = 0;
  const number = (n, side) => n && !context && reviewUI && document.body.dataset.live === 'wait'
    ? reviewUI.gutter(n,side) : `<span class="ln">${n ?? ''}</span>`;
  function cell(gutter, text, cls, mask) {
    if (!wrap) longest = Math.max(longest,text.replaceAll('\t','    ').length);
    return `<div class="cell ${cls}">${gutter}<code>${paint(text,f.type,mask)}</code></div>`;
  }
  function line(x, y, h = -1, masks = []) {
    const removed = y === null, added = x === null;
    const cls = added ? 'add' : removed ? 'remove' : h >= 0 ? 'changed' : '';
    const from = added ? null : x+1, to = removed ? null : y+1;
    const attrs = (h >= 0 ? ' data-change="' + h + '"' : '') + (from ? ' data-old="' + from + '"' : '') + (to ? ' data-new="' + to + '"' : '');
    if (two) {
      const divider = added ? 'ins' : removed ? 'rem' : h >= 0 ? 'mod' : '';
      lines.push(`<div class="row grid"${attrs}>`,
        cell(number(from,'old'),added ? '' : a[x],added ? 'empty' : cls,masks[0]),
        `<div class="divider ${divider}"></div>`,
        cell(number(to,'new'),removed ? '' : b[y],removed ? 'empty' : cls,masks[1]),'</div>');
    } else {
      const gutter = f.kind === 'A' || context ? number(to,'new') : f.kind === 'D' ? number(from,'old') : number(from,'old') + number(to,'new');
      lines.push(`<div class="row"${attrs}>`,cell(gutter,removed ? a[x] : b[y],cls,masks[removed ? 0 : 1]),'</div>');
    }
  }
  function same(end) {
    const up = i && !context ? 4 : 0, down = end === a.length || context ? 0 : 4;
    const count = end-i-up-down;
    if (target) {
      const start = target.old ? i : j;
      if (target.line > start + up && target.line <= start + up + count) f.expanded.add(end);
    }
    if (fold && (!context || largeSource) && count > 1 && !f.expanded.has(end)) {
      for (let n = 0; n < up; n++) line(i++,j++);
      const label = !context && !f.changes.length ? t('same') + ' · ' : '';
      lines.push(`<button class="fold" data-expand="${end}">${icon('expand')}${label}${t('show')} ${j+1}–${j+count}</button>`);
      j += count;
      i += count;
    }
    while (i < end) line(i++,j++);
  }
  f.changes.forEach(([start,removed,offset,added], h) => {
    same(start);
    const masks = Array.from({length:Math.min(removed,added)},(_,n) => difference(a[start+n],b[offset+n]));
    if (two) {
      for (let n = 0; n < Math.max(removed,added); n++) line(n < removed ? i+n : null,n < added ? j+n : null,h,masks[n]);
    } else {
      for (let n = 0; n < removed; n++) line(i+n,null,h,masks[n]);
      for (let n = 0; n < added; n++) line(null,j+n,h,masks[n]);
    }
    i += removed;
    j += added;
  });
  if (largeSource) {
    while (i + 200 < a.length) same(i+200);
  }
  same(a.length);
  doc.style.setProperty('--natural', ((longest+16)*(two ? 2 : 1)*font*.625 + 20) + 'px');
  doc.innerHTML = lines.join('');
  reviewUI?.draw();
}


function countLabel() {
  const count = active.changes.length;
  $('counter').textContent = (count ? active.change + 1 : 0) + ' / ' + count;
}

function focusRow(row, cls) {
  if (!row) return;
  doc.querySelectorAll('.focus,.hit').forEach(el => el.classList.remove('focus','hit'));
  row.classList.add(cls);
  view.scrollTop = Math.max(0,row.offsetTop - 90);
}

function jump(delta) {
  if (view.hidden || !active.changes.length) return;
  const n = active.changes.length;
  active.change = (active.change + delta + n) % n;
  countLabel();
  focusRow(doc.querySelector('[data-change="' + active.change + '"]'),'focus');
}

function setPanel(show) {
  main.classList.toggle('collapsed',!show);
  pressed('panel',show);
}

function choose(file, target) {
  if (!file) return;
  if (!view.hidden) {
    active.scroll = view.scrollTop;
    active.left = view.scrollLeft;
  }
  if (target) file.source = true;
  active = file;
  if (!opened.includes(file)) opened.push(file);
  drawTree();
  drawTabs();
  if (!$('q').value) tree.querySelector('.selected')?.scrollIntoView({block:'nearest'});
  render(target);
  view.scrollTop = file.scroll;
  view.scrollLeft = file.left;
  if (target) {
    const row = doc.querySelector('[data-' + (target.old ? 'old' : 'new') + '="' + target.line + '"]');
    focusRow(row,'hit');
    if (row?.dataset.change !== undefined) {
      file.change = Number(row.dataset.change);
      countLabel();
    }
  }
  if (small()) setPanel(false);
}

function step(delta) {
  if (!visible.length) return;
  const index = visible.indexOf(active);
  choose(visible[index === -1 ? 0 : (index+delta+visible.length)%visible.length]);
  tree.querySelector('.selected')?.scrollIntoView({block:'nearest'});
}

function find() {
  setPanel(true);
  $('q').focus();
  $('q').select();
}

function clear() {
  $('q').value = '';
  drawTree();
}

function closeTab(index) {
  if (opened.length === 1) return;
  const pos = opened.findIndex(f => f.index === index);
  if (pos < 0) return;
  const [closedFile] = opened.splice(pos,1);
  pruneHistory();
  if (closedFile === active) choose(opened[Math.max(0,pos-1)]);
  else drawTabs();
}

function bindTabs() {
  const menu = $('tabMenu');
  const indexOf = tab => opened.findIndex(f => f.index === Number(tab.querySelector('[data-tab]').dataset.tab));
  // Firefox can light-dismiss an automatic popover on the same right-button
  // release that opened it. Dismiss only on a subsequent press outside.
  document.addEventListener('pointerdown', event => {
    if (menu.matches(':popover-open') && !menu.contains(event.target)) menu.hidePopover();
  }, true);
  let menuTab;
  tabs.oncontextmenu = event => {
    const tab = event.target.closest('.tab');
    if (!tab) return;
    event.preventDefault();
    const pos = indexOf(tab), target = opened[pos];
    const actions = {
      close: i => i === pos,
      closeOthers: i => i !== pos,
      closeLeft: i => i < pos,
      closeRight: i => i > pos
    };
    for (const item of menu.children) {
      const remove = actions[item.dataset.msg];
      item.disabled = opened.length === 1 || !opened.some((_,i) => remove(i));
      item.onclick = () => {
        menu.hidePopover();
        opened = opened.filter((_,i) => !remove(i));
        pruneHistory();
        if (opened.includes(active)) drawTabs();
        else choose(opened.includes(target) ? target : opened[Math.max(0,pos-1)]);
      };
    }
    menuTab = tab.querySelector('[data-tab]');
    menu.showPopover();
    menu.style.left = Math.max(0,Math.min(event.clientX,innerWidth-menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(0,Math.min(event.clientY,innerHeight-menu.offsetHeight)) + 'px';
    (menu.querySelector(':enabled') || menu).focus({preventScroll:true});
  };
  menu.onkeydown = event => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.stopPropagation();
      if (event.key === 'Escape') event.preventDefault();
      menu.hidePopover();
      menuTab.focus({preventScroll:true});
      return;
    }
    const items = [...menu.querySelectorAll(':enabled')];
    if (items.length && ['ArrowDown','ArrowUp'].includes(event.key)) {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(items.indexOf(document.activeElement)+step+items.length)%items.length].focus();
      event.preventDefault();
    }
  };

  // Capture the pointer on the button so a fast drag can cross the tab strip.
  tabs.onpointerdown = event => {
    const button = event.target.closest('[data-tab]');
    if (!button || event.button !== 0 || !event.isPrimary) return;
    const tab = button.closest('.tab'), from = indexOf(tab);
    const start = event.clientX;
    let marker, to;
    button.setPointerCapture(event.pointerId);
    button.onpointermove = move => {
      if (!marker && Math.abs(move.clientX - start) < 5) return;
      const bounds = tabs.getBoundingClientRect();
      if (move.clientX < bounds.left+24) tabs.scrollLeft -= 16;
      if (move.clientX > bounds.right-24) tabs.scrollLeft += 16;
      tab.classList.add('dragging');
      marker?.classList.remove('drop-left','drop-right');
      marker = document.elementFromPoint(Math.max(bounds.left+1,Math.min(move.clientX,bounds.right-1)),
        bounds.top+10)?.closest('.tab') || tabs.lastElementChild;
      const rect = marker.getBoundingClientRect();
      const right = move.clientX >= rect.left+rect.width/2;
      marker.classList.add(right ? 'drop-right' : 'drop-left');
      to = indexOf(marker) + Number(right);
    };
    button.onpointerup = () => {
      if (!marker) return;
      const [file] = opened.splice(from,1);
      opened.splice(to > from ? to-1 : to,0,file);
      drawTabs();
    };
    button.onlostpointercapture = () => {
      marker?.classList.remove('drop-left','drop-right');
      tab.classList.remove('dragging');
      button.onpointermove = button.onpointerup = button.onlostpointercapture = null;
    };
  };
}

function bindViewer() {
  $('panel').onclick = () => setPanel(main.classList.contains('collapsed'));
  $('search').onclick = find;
  $('clear').onclick = clear;
  $('q').oninput = drawTree;
  $('collapse').onclick = () => { setBranch('',true); clear(); };
  $('expand').onclick = () => { closed.clear(); clear(); };
  $('filters').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    filter = button.dataset.filter;
    drawTree();
    if (visible.length && !visible.includes(active)) choose(visible[0]);
  };
  tree.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const {dir,file,old:from,new:to,expandDir,collapseDir} = button.dataset;
    if (expandDir || collapseDir) {
      setBranch(expandDir || collapseDir,!!collapseDir);
      if (collapseDir) closed.delete(collapseDir);
      drawTree();
    } else if (dir !== undefined) {
      if (closed.has(dir)) closed.delete(dir);
      else setBranch(dir,true);
      drawTree();
    } else {
      choose(files[file], to || from ? {old:!!from,line:Number(to || from)} : null);
    }
  };
  bindTabs();
  tabs.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.tab !== undefined) choose(opened.find(f => f.index === Number(button.dataset.tab)));
    else closeTab(Number(button.dataset.close));
  };
  tabs.onauxclick = event => {
    if (event.button !== 1) return;
    const tab = event.target.closest('.tab')?.querySelector('[data-tab]');
    if (tab) closeTab(Number(tab.dataset.tab));
  };
  tabs.onwheel = event => {
    if (tabs.scrollWidth > tabs.clientWidth && !event.deltaX) {
      tabs.scrollLeft += event.deltaY;
      event.preventDefault();
    }
  };
  const drag = $('drag');
  drag.onpointerdown = event => {
    drag.setPointerCapture(event.pointerId);
    drag.classList.add('dragging');
    drag.onpointermove = e => main.style.setProperty('--side',Math.min(innerWidth*.52,Math.max(200,e.clientX-40)) + 'px');
  };
  drag.onlostpointercapture = () => { drag.onpointermove = null; drag.classList.remove('dragging'); };
  doc.onclick = event => {
    const button = event.target.closest('[data-expand]');
    if (button) {
      const after = button.nextElementSibling?.dataset.new;
      const top = button.offsetTop;
      active.expanded.add(Number(button.dataset.expand));
      render();
      const row = after && doc.querySelector('[data-new="' + after + '"]');
      view.scrollTop = row ? Math.max(top-40,row.offsetTop-view.clientHeight*.65) : top;
      return;
    }
    const row = event.target.closest('[data-change]');
    if (row) {
      active.change = Number(row.dataset.change);
      countLabel();
    }
  };
  bindDefinitions();
  $('next').onclick = () => jump(1);
  $('prev').onclick = () => jump(-1);
  $('forward').onclick = () => step(1);
  $('back').onclick = () => step(-1);
  $('unified').onclick = () => { split = false; render(); jump(0); };
  $('split').onclick = () => { split = true; render(); jump(0); };
  $('wrap').onclick = () => { wrap = !wrap; render(); };
  $('fold').onclick = () => { active.expanded.clear(); fold = !fold; render(); jump(0); };
  $('smaller').onclick = () => { font = Math.max(10,font-1); render(); };
  $('bigger').onclick = () => { font = Math.min(24,font+1); render(); };
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(active.path);
      $('status').textContent = t('copied');
    } catch { $('status').textContent = active.path; }
  };
  $('download').onclick = () => {
    const link = document.createElement('a');
    link.download = project + '.diff';
    link.href = URL.createObjectURL(new Blob([snapshot.patch], {type:'text/x-diff'}));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),10000);
  };
  window.onkeydown = event => {
    if (document.querySelector('dialog[open]') || $('tabMenu').matches(':popover-open')) return;
    if (event.target.closest('.line-note')) return;
    if (event.target.closest('#preview input, #previewControls input')) {
      if (event.key === 'Escape') event.target.blur();
      return;
    }
    const {key, altKey, shiftKey, ctrlKey, metaKey} = event;
    if (event.target !== $('q') && ctrlKey && altKey && key === 'ArrowLeft') $('returnToUse').click();
    else if (event.target !== $('q') && !view.hidden && !altKey && !shiftKey &&
      (key === 'F12' || ((ctrlKey || metaKey) && event.code === 'KeyB'))) $('definition').click();
    else if (key === 'F7') jump(shiftKey ? -1 : 1);
    else if ((ctrlKey || metaKey) && shiftKey && event.code === 'KeyF') find();
    else if (altKey && key === '1') $('panel').click();
    else if (altKey && key === 'ArrowRight') step(1);
    else if (altKey && key === 'ArrowLeft') step(-1);
    else if (key === 'Escape') { clear(); view.focus(); if (small()) setPanel(false); }
    else if (key === 'Enter' && event.target === $('q')) (tree.querySelector('.result') || tree.querySelector('[data-file]'))?.click();
    else if (key === '?' && event.target !== $('q')) $('shortcuts').click();
    else return;
    event.preventDefault();
  };
}

$('shortcuts').onclick = () => $('help').showModal();
$('dismiss').onclick = () => $('help').close();
$('locale').onclick = event => {
  const target = event.target;
  locale = target.tagName === 'SPAN' ? Number(target.textContent === 'RU') : 1 - locale;
  translate();
  if (active) {
    const top = view.scrollTop, left = view.scrollLeft;
    drawTree();
    drawTabs();
    render();
    view.scrollTop = top;
    view.scrollLeft = left;
  }
};
const reviewUI = document.body.dataset.live ? initReview() : null;
translate();
$('download').disabled = !snapshot.patch;
if (active) {
  $('numbers').innerHTML = stats(files.reduce((n,f) => n + f.add,0),files.reduce((n,f) => n + f.del,0));
  bindViewer();
  setPanel(!small());
  choose(active);
} else {
  for (const child of main.children) child.hidden = child.id !== 'empty';
  $('shortcuts').hidden = true;
  document.querySelectorAll('.zoom,.keys').forEach(el => el.hidden = true);
  $('branch').textContent = '';
}
