const $ = id => document.getElementById(id);
const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const snapshot = JSON.parse($('snapshot').textContent);
$('snapshot').remove();
const resume = JSON.parse($('resume').textContent);
$('resume').remove();
const {project} = snapshot;
const offline = !document.body.dataset.live;
let files = snapshot.files, sinceReview = false, ignoreSpace = false, hideViewed = false;
const viewed = new Set(resume.progress?.viewed || []);
const progressKey = 'trench:viewed:' + JSON.stringify([project,snapshot.base,snapshot.left,snapshot.right]);
if (offline && !resume.disabled) {
  try {
    const saved = new Set(JSON.parse(localStorage.getItem(progressKey)));
    for (const f of files) if (saved.has(f.id)) viewed.add(f.id);
  } catch {}
}
const base = snapshot.base.slice(0,8), head = snapshot.head.slice(0,8);
const tree = $('tree'), tabs = $('tabs'), view = $('view'), doc = $('doc');
const main = document.querySelector('main');
const small = () => window.innerWidth <= 740;
document.title = project + ' · Trench';
for (const label of document.querySelectorAll('.project')) label.textContent = label.title = project;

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
  space: 'M4 8v7h16V8 M8 5h8 M12 5v6',
  check: 'M3 12l6 6 12-12', unchecked: 'M4 4h16v16H4z'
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
  remaining: ['Hide viewed files','Скрыть просмотренные'],
  viewed: ['Mark file as viewed','Отметить как просмотренный'], unview: ['Mark as unviewed','Снять отметку'],
  allViewed: ['All files viewed','Все файлы просмотрены'],
  fullDiff: ['Full diff','Весь diff'], since: ['Since review','После ревью'],
  previous: ['Last review','Прошлое ревью'], noNew: ['No changes since last review','После ревью изменений нет'],
  ignore: ['Ignore whitespace','Игнорировать пробелы'], both: ['Both sides','Обе стороны'],
  fileSearch: ['Find in file','Найти в файле'], side: ['Search side','Сторона поиска'],
  prevHit: ['Previous match','Предыдущее совпадение'], nextHit: ['Next match','Следующее совпадение'],
  matchingLines: ['matching lines','строк найдено'], noLines: ['No matching lines','В коде совпадений нет'],
  metadata: ['File metadata changed','Изменены свойства файла'],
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
  download: ['Download full Git patch', 'Скачать полный патч Git'], copy: ['Copy path', 'Скопировать путь'],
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
  search:'Ctrl/⌘ + Shift + F', fileSearch:'Ctrl/⌘ + F', nextHit:'Enter / F3', prevHit:'Shift + Enter / Shift + F3',
  viewed:'V', clear:'Esc', help:'?'};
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
  $('findText').placeholder = t('fileSearch');
  $('findText').setAttribute('aria-label',t('fileSearch'));
  $('findSide').setAttribute('aria-label',t('side'));
  $('q').placeholder = t('search');
  $('q').setAttribute('aria-label', t('search'));
  $('branch').innerHTML = icon('branch') + revision(snapshot.right,head);
  $('bindings').innerHTML = Object.entries(bindings).map(([k, v]) =>
    `<div>${t(k)}<kbd>${v}</kbd></div>`).join('');
  comparisonLabels();
  reviewUI?.translate?.();
}

function comparisonLabels() {
  $('refs').innerHTML = icon('branch') + '<span>' + (sinceReview ? t('previous') : baseLabel()) + '</span>'
    + icon('forward') + '<span>' + revision(snapshot.right,head) + '</span>';
  $('total').textContent = t('files') + ' ' + files.length;
  $('numbers').innerHTML = stats(files.reduce((n,f)=>n+f.add,0),files.reduce((n,f)=>n+f.del,0));
}

function prepareFile(file, index) {
  file.index = index;
  file.type = fileType(file.path);
  setupPreview(file);
  file.name = file.path.split('/').pop();
  file.add = file.del = 0;
  file.after = [];
  file.changes = [];
  file.expanded = [];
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

files.forEach(prepareFile);

const sourceFile = f => !f.note && f.changes.length &&
  !['Config', 'TOML', 'Lockfile', 'Git', 'Markdown', 'Text', 'JSON', 'YAML'].includes(f.type.name);
function firstFile() {
  return files.find(f => f.kind === 'M' && (sourceFile(f) || f.media))
  || files.find(f => f.kind === 'M' && f.changes.length)
  || files.find(sourceFile) || files.find(f => !f.note && f.changes.length) || files[0];
}
let active = firstFile();
let opened = [], visible = [], filter = 'all';
let split = !small(), wrap = true, fold = true, font = innerWidth <= 1080 ? 13 : 14;
const closed = new Set();
const directories = new Set();
function listDirectories() {
  directories.clear();
  for (const file of files) {
    let path = file.path;
    while (path.includes('/')) {
      path = path.slice(0, path.lastIndexOf('/'));
      directories.add(path);
    }
  }
}
listDirectories();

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
  const checked = viewed.has(f.id);
  const title = t(checked ? 'unview' : 'viewed');
  return `<div class="file-row"><button class="file kind-${f.kind} ${f === active ? 'selected' : ''}"
    style="padding-left:${depth * 13 + 19}px" data-file="${f.index}"
    title="${escapeHtml(t(f.kind) + ' · ' + (f.from ? f.from + ' → ' : '') + f.path)}">
    ${fileIcon(f.type)}<span class="name">${escapeHtml(f.name)}</span><span class="stats">${signs || f.kind}</span></button>
    <button class="tick" data-viewed="${f.index}" aria-pressed="${checked}" aria-label="${title}" title="${title}">${icon(checked ? 'check' : 'unchecked')}</button></div>`;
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

function walk(dir, folded, rows, depth = 0, parent = '') {
  const entries = [...dir].sort(([a,x],[b,y]) =>
    Number(y instanceof Map) - Number(x instanceof Map) || a.localeCompare(b));
  for (let [name, node] of entries) {
    if (!(node instanceof Map)) {
      visible.push(node);
      if (!rows) continue;
      treePositions.set(node,rows.length);
      rows.push({file:node,depth});
      continue;
    }
    if (!rows) {
      walk(node,folded,null);
      continue;
    }
    while (node.size === 1) {
      const [key, child] = node.entries().next().value;
      if (!(child instanceof Map)) break;
      name += '/' + key;
      node = child;
    }
    const full = parent + name, shut = closed.has(full);
    const nested = [...node.values()].some(entry => entry instanceof Map);
    let html = `<div class="branch"><button class="dir" data-dir="${escapeHtml(full)}" style="padding-left:${depth * 13 + 2}px"
      aria-expanded="${!shut}">${icon(shut ? 'right' : 'open','arrow')}${icon('folder','folder')}${escapeHtml(name)}</button>`;
    if (nested) {
      const action = folded.has(full) ? 'expand' : 'collapse';
      const label = t(action+'Branch');
      html += `<button class="subtree" data-${action}-dir="${escapeHtml(full)}"
        title="${label}" aria-label="${label}">${icon(action)}</button>`;
    }
    rows.push(html+'</div>');
    walk(node,folded,shut ? null : rows,depth + 1,full + '/');
  }
}

function paintProgress() {
  const count = files.reduce((total,f)=>total+Number(viewed.has(f.id)),0);
  $('progressCount').textContent = count + '/' + files.length;
  pressed('progress',hideViewed);
  const button = $('fileViewed');
  button.hidden = !active || active.kind==='context';
  if (!button.hidden) {
    const checked = viewed.has(active.id);
    pressed('fileViewed',checked);
    button.innerHTML = icon(checked ? 'check' : 'unchecked');
    annotate(button,t(checked ? 'unview' : 'viewed')+' (V)');
  }
}

function toggleViewed(f) {
  if (!f || f.kind==='context') return;
  const checked = !viewed.has(f.id);
  if (checked) viewed.add(f.id);
  else viewed.delete(f.id);
  if (document.body.dataset.live) reviewUI?.persist();
  else if (offline && !resume.disabled) {
    try { localStorage.setItem(progressKey,JSON.stringify([...viewed])); } catch {}
  }
  if (hideViewed) {
    const pos = visible.indexOf(f);
    drawTree();
    if (f===active && checked && visible.length) choose(visible[Math.max(0,pos)%visible.length]);
  } else {
    const button = tree.querySelector('[data-viewed="'+f.index+'"]');
    if (button) {
      button.setAttribute('aria-pressed',String(checked));
      button.innerHTML = icon(checked ? 'check' : 'unchecked');
      annotate(button,t(checked ? 'unview' : 'viewed'));
    }
    paintProgress();
  }
}

function selectLeaf() {
  if (!$('q').value.trim()) {
    if (!treePositions.has(active) && visible.includes(active)) {
      for (const dir of closed) if (active.path.startsWith(dir+'/')) closed.delete(dir);
      drawTree();
    }
    revealTreeRow(treePositions.get(active));
  }
  tree.querySelector('.file.selected')?.classList.remove('selected');
  const current = tree.querySelector('.file[data-file="'+active.index+'"]');
  current?.classList.add('selected');
  paintProgress();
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
  const eligible = files.filter(f => (filter === 'all' || f.kind === filter) && !(hideViewed && viewed.has(f.id)));
  treePositions.clear();
  visible = searchTree(eligible,query);
  if (!query) {
    const folded = new Set();
    for (let path of closed) {
      while (path && !folded.has(path)) {
        folded.add(path);
        path = path.slice(0,Math.max(0,path.lastIndexOf('/')));
      }
    }
    const rows = [];
    // F7 and file navigation follow the tree's directory-first order,
    // including files in collapsed folders but excluding filtered files.
    visible = [];
    walk(folders(eligible),folded,rows);
    showList(rows, row => row.file ? leaf(row.file,row.depth) : row, hideViewed ? 'allViewed' : 'noHits');
  }
  paintProgress();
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
  let next = 0;
  function part(start, end) {
    if (!mask?.length) return escapeHtml(s.slice(start,end));
    let out = '';
    while (next < mask.length && mask[next][1] <= start) next++;
    for (let n=next; n<mask.length && mask[n][0]<end; n++) {
      const a = Math.max(start,mask[n][0]), b = Math.min(end,mask[n][1]);
      if (b<=a) continue;
      out += escapeHtml(s.slice(start,a))+'<mark>'+escapeHtml(s.slice(a,b))+'</mark>';
      start = b;
    }
    return out + escapeHtml(s.slice(start,end));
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

function applyTextStyle() {
  const anchor = viewport?.anchor();
  $('size').textContent = font + ' px';
  pressed('wrap',wrap);
  doc.classList.toggle('nowrap',!wrap);
  doc.style.setProperty('--font',font + 'px');
  if (!wrap) {
    if (active.longest == null) {
      let longest = 0;
      for (const lines of [active.before,active.after]) {
        for (const text of lines) longest = Math.max(longest,text.replaceAll('\t','    ').length);
      }
      active.longest = longest;
    }
    const columns = $('versions').classList.contains('grid') ? 2 : 1;
    doc.style.setProperty('--natural', ((active.longest+16)*columns*font*.625+20)+'px');
  }
  viewport?.resize(anchor);
}

function render(target) {
  stopWindow();
  CSS.highlights?.delete('match');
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
  $('fileSearch').hidden = !!(preview || f.note);
  $('ignore').hidden = !!(preview || context || f.note);
  pressed('ignore',ignoreSpace);
  if (preview || f.note) closeFind();
  const plan = displayPlan(f);
  f.change = Math.min(f.change, Math.max(plan.count-1,0));
  $('prev').disabled = $('next').disabled = !plan.count && visible.length<2;
  $('stats').innerHTML = f.note || context ? '' : stats(plan.add,plan.del);
  $('size').textContent = font + ' px';
  $('language').textContent = f.note ? t(f.note) : f.type.name;
  $('path').title = f.path;
  const parts = f.path.split('/').map(escapeHtml);
  parts[parts.length-1] = '<b>' + parts.at(-1) + '</b>';
  $('path').innerHTML = '<span>' + (f.from ? escapeHtml(f.from) + ' → ' : '') + parts.join('<em>›</em>') + '</span>';
  const old = icon('branch') + '<span>' + (sinceReview ? t('previous') : baseLabel()) + '</span><small>' + (sinceReview ? '' : base) + '</small>';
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
  applyTextStyle();
  doc.style.setProperty('--gutter',(Math.max(3, String(Math.max(a.length,b.length)).length) * .63 + 1.8) + 'em');
  if (f.note || (!a.length && !b.length)) {
    doc.innerHTML = `<div class="note"><strong>${t(f.note || 'empty')}</strong>${escapeHtml(f.name)}</div>`;
    return;
  }
  reviewUI?.revealNotes?.(f);
  const {rows,hit} = layoutRows(f,two,context,target);
  const number = (n, side) => n && !context && document.body.dataset.live === 'wait'
      && (!sinceReview || (side==='new' && f.original != null))
    ? reviewUI.gutter(n,side) : `<span class="ln">${n ?? ''}</span>`;
  function cell(gutter, text, cls, mask) {
    return `<div class="cell ${cls}">${gutter}<code>${paint(text,f.type,mask)}</code></div>`;
  }
  function html(row,index) {
    if (row.start !== undefined) {
      const label = !context && !plan.count ? t('same') + ' · ' : '';
      return `<button class="fold" data-expand="${row.start}" data-end="${row.end}">${icon('expand')}${label}${t('show')} ${row.number}–${row.number+row.end-row.start-1}</button>`;
    }
    const {x,y,h,pair} = row;
    const removed = y === null, added = x === null;
    const cls = h < 0 ? '' : added ? 'add' : removed ? 'remove' : 'changed';
    const from = added ? null : x+1, to = removed ? null : y+1;
    const attrs = ' data-row="'+index+'"' + (h >= 0 ? ' data-change="' + h + '"' : '') +
      (from ? ' data-old="' + from + '"' : '') + (to ? ' data-new="' + to + '"' : '');
    const masks = h>=0 && ((!added && !removed) || pair!=null) ? difference(a[x ?? pair],b[y ?? pair]) : [];
    if (two) {
      const divider = h<0 ? '' : added ? 'ins' : removed ? 'rem' : 'mod';
      return `<div class="row grid"${attrs}>` +
        cell(number(from,'old'),added ? '' : a[x],added ? 'empty' : cls,masks[0]) +
        `<div class="divider ${divider}"></div>` +
        cell(number(to,'new'),removed ? '' : b[y],removed ? 'empty' : cls,masks[1]) + '</div>';
    }
    const gutter = f.kind === 'A' || context ? number(to,'new') : f.kind === 'D' ? number(from,'old') : number(from,'old') + number(to,'new');
    return `<div class="row"${attrs}>`+cell(gutter,removed ? a[x] : b[y],cls,masks[removed ? 0 : 1])+'</div>';
  }
  showRows(rows,html,hit);
}

function countLabel() {
  const count = displayPlan(active).count;
  $('counter').textContent = (count ? active.change + 1 : 0) + ' / ' + count;
}

function focusRow(row, cls) {
  if (!row) return;
  doc.querySelectorAll('.focus,.hit').forEach(el => el.classList.remove('focus','hit'));
  row.classList.add(cls);
  view.scrollTop = Math.max(0,row.offsetTop - 90);
}

function jump(delta) {
  if (!active) return;
  const n = displayPlan(active).count;
  let index = active.change+delta;
  if (delta && (index<0 || index>=n || view.hidden || !visible.includes(active))) {
    const start = visible.indexOf(active);
    for (let i=1; i<=visible.length; i++) {
      const at = (start<0 ? (delta>0 ? -1 : 0) : start)+delta*i;
      const file = visible[(at+visible.length)%visible.length];
      const count = displayPlan(file).count;
      if (!count || file.note) continue;
      index = delta>0 ? 0 : count-1;
      if (file !== active || view.hidden) {
        file.source = true;
        choose(file);
      }
      break;
    }
  }
  if (index<0 || index>=displayPlan(active).count || view.hidden) return;
  active.change = index;
  countLabel();
  viewport?.show(active.stops[index]);
  focusRow(doc.querySelector('[data-change="' + index + '"]'),'focus');
}

function setPanel(show) {
  main.classList.toggle('collapsed',!show);
  pressed('panel',show);
  if (show) revealTreeRow(treePositions.get(active));
}

function choose(file, target) {
  if (!file) return;
  const previous = active;
  if (previous && !view.hidden) {
    previous.scroll = view.scrollTop;
    previous.left = view.scrollLeft;
  }
  if (target) file.source = true;
  active = file;
  if (!opened.includes(file)) opened.push(file);
  if (file !== previous || !tabs.childElementCount) {
    selectLeaf();
    drawTabs();
  }
  const selector = target && '[data-' + (target.old ? 'old' : 'new') + '="' + target.line + '"]';
  // Navigating to an already visible match shouldn't rebuild the file.
  if (!target || previous!==file || view.hidden || !doc.querySelector(selector)) render(target);
  if (!target) {
    view.scrollTop = file.scroll;
    view.scrollLeft = file.left;
  } else {
    const row = doc.querySelector(selector);
    focusRow(row,'hit');
    highlightHit(row,target);
    if (row?.dataset.change !== undefined) {
      file.change = Number(row.dataset.change);
      countLabel();
    }
  }
  if (previous!==file && !$('findBar').hidden) findMatches(false);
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
  bindSearch();
  $('q').oninput = drawTree;
  $('fileViewed').onclick = () => toggleViewed(active);
  $('progress').onclick = () => {
    hideViewed = !hideViewed;
    drawTree();
    if (visible.length && !visible.includes(active)) choose(visible[0]);
  };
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
    if (button.dataset.viewed !== undefined) return toggleViewed(files[button.dataset.viewed]);
    if (button.dataset.hit !== undefined) return selectResult(Number(button.dataset.hit));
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
      const index = Number(button.dataset.expand);
      expose(active,index,Number(button.dataset.end));
      choose(active,{old:true,line:index+1});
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
  $('ignore').onclick = () => { ignoreSpace = !ignoreSpace; render(); jump(0); };
  $('wrap').onclick = () => { wrap = !wrap; applyTextStyle(); };
  $('fold').onclick = () => { active.expanded = []; fold = !fold; render(); jump(0); };
  $('smaller').onclick = () => { font = Math.max(10,font-1); applyTextStyle(); };
  $('bigger').onclick = () => { font = Math.min(24,font+1); applyTextStyle(); };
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
    if ((ctrlKey || metaKey) && !altKey && event.code==='KeyF') {
      if (shiftKey) find();
      else if (view.hidden || active.note) return;
      else openFind();
    }
    else if (key==='F3' || (key==='Enter' && event.target===$('findText'))) {
      if ($('findBar').hidden) openFind();
      else nextMatch(shiftKey ? -1 : 1);
    }
    else if (key==='Escape' && !$('findBar').hidden) $('findClose').click();
    else if (event.target===$('findText') || event.target===$('findSide')) return;
    else if (event.target!==$('q') && !ctrlKey && !altKey && !metaKey && event.code==='KeyV') toggleViewed(active);
    else if (event.target !== $('q') && ctrlKey && altKey && key === 'ArrowLeft') $('returnToUse').click();
    else if (event.target !== $('q') && !view.hidden && !altKey && !shiftKey &&
      (key === 'F12' || ((ctrlKey || metaKey) && event.code === 'KeyB'))) $('definition').click();
    else if (key === 'F7') jump(shiftKey ? -1 : 1);
    else if (altKey && key === '1') $('panel').click();
    else if (altKey && key === 'ArrowRight') step(1);
    else if (altKey && key === 'ArrowLeft') step(-1);
    else if (key === 'Escape') { clear(); view.focus(); if (small()) setPanel(false); }
    else if (key === 'Enter' && event.target === $('q')) {
      if (results.length) $(shiftKey ? 'resultPrev' : 'resultNext').click();
      else tree.querySelector('[data-file]')?.click();
    }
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
  bindViewer();
  drawTree();
  setPanel(!small());
  choose(active);
} else {
  for (const child of main.children) child.hidden = child.id !== 'empty';
  $('shortcuts').hidden = true;
  document.querySelectorAll('.zoom,.keys').forEach(el => el.hidden = true);
  $('branch').textContent = '';
}
