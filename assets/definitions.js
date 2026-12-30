// The snapshot owns both sides. Index each independently and only on first use.
const definitionMessages = {
  definition: ['Go to Definition', 'Перейти к определению'],
  returnToUse: ['Back to use', 'Вернуться к месту вызова'],
  chooseDefinition: ['Choose a definition', 'Выберите определение'],
  pickSymbol: ['Click a name or import first', 'Сначала нажмите на имя или импорт'],
  missing: ['Definition not found', 'Определение не найдено'],
  outside: ['For imports outside the diff, run trench --project', 'Для импортов вне diff запустите trench --project'],
  unavailable: ['Local server unavailable', 'Локальный сервер недоступен'],
  context: ['Source', 'Исходник']
};
const sidePath = (file, old) => old && file.from || file.path;
const sideLines = (file, old) => old ? file.before : file.after;
const indexes = new WeakMap();
let historyStack = [];
let contextId = -1;

function declarations(file, old, wanted) {
  const lines = sideLines(file,old);
  if (!wanted || file.note) return [];
  const cached = indexes.get(lines);
  const selective = lines.length > 2000;
  if (cached && (!selective || cached.has(wanted))) return cached.get(wanted) || [];
  if (!lines.some(line=>line.includes(wanted))) return [];
  const type = fileType(sidePath(file,old));
  if (!type.comments) return [];
  const names = cached || new Map();
  indexes.set(lines,names);
  names.set(wanted,[]);
  const patterns = [];
  if (type.name === 'Rust') {
    patterns.push(/\b(?:fn|struct|enum|trait|type|mod|union|macro_rules!|static(?:\s+mut)?|const(?!\s+fn\b)|let(?:\s+mut)?)\s+(?:r#)?([\p{ID_Continue}]+)/gu);
  } else if (['Python','Ruby'].includes(type.name)) {
    patterns.push(/^\s*(?:(?:async\s+)?(?:def|class|module)\s+(?:self\.)?|(?=[\p{ID_Continue}]+\s*(?::[^=]+)?=[^=]))([\p{ID_Continue}]+)/gu);
  } else if (type.name === 'Go') {
    patterns.push(/^\s*(?:func(?:\s*\([^)]*\))?|type|var|const)\s+([\p{ID_Continue}]+)/gu);
  } else {
    patterns.push(/\b(?:function\s*\*?|class|interface|enum|struct|namespace|trait|type|const|let|var|val|def|fun|func|fn|record|object|protocol|module)\s+([$\p{ID_Continue}]+)/gu);
    if (['C','C++','C#','Java','Dart','Swift'].includes(type.name)) {
      patterns.push(/^\s*#\s*define\s+(\w+)/g,
        /^\s*(?!(?:if|else|while|switch|return|throw|new|case|delete|for)\b)(?:[\w:<>[\],*&?]+\s+)+[*&]*(?:\w+::)*(\w+)(?=\s*\()/g);
    }
    if (['JavaScript','TypeScript','Vue'].includes(type.name)) {
      patterns.push(/^\s*(?!(?:if|for|switch|while|catch|with)\b)(?:(?:public|static|private|protected|async|get|set)\s+)*([$\w]+)(?=\s*\([^)]*\)\s*(?::[^{}]+)?\{)/g);
    }
    if (type.name === 'Shell') patterns.push(/^\s*(\w+)(?=\s*\(\s*\))/g);
  }
  let end = '';
  for (const [i,raw] of lines.entries()) {
    if (raw.length > 4096) continue;
    // On large files index just the requested name. Still process comment
    // boundaries so a declaration inside a block comment stays invisible.
    if (selective && !end && !raw.includes(wanted) && !raw.includes('/*') &&
        !(type.name==='Python' && (raw.includes('"""') || raw.includes("'''")))) continue;
    // Keep offsets intact while ignoring quoted text and comment blocks.
    let line = raw;
    if (end) {
      const at = raw.indexOf(end);
      if (at < 0) continue;
      line = ' '.repeat(at+end.length) + raw.slice(at+end.length);
      end = '';
    }
    line = line.replace(/\/\*.*?(?:\*\/|$)|\/\/.*|"""|'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, part => {
      if (part.startsWith('/*') && !part.endsWith('*/')) end = '*/';
      if (type.name === 'Python' && (part === '"""' || part === "'''")) end = end ? '' : part;
      return ' '.repeat(part.length);
    });
    if (type.comments === '#' || type.comments === '--') line = line.split(type.comments,1)[0];
    for (const pattern of patterns) {
      for (const match of line.matchAll(pattern)) {
        const name = match[1], column = match.index + match[0].length - name.length;
        if (selective && name!==wanted) continue;
        if (!names.has(name)) names.set(name,[]);
        names.get(name).push({file,old,line:i+1,column});
      }
    }
  }
  return names.get(wanted);
}

// Only resolve repository-relative paths. Never ask the browser to open a file URL.
function relative(dir, path) {
  const parts = dir ? dir.split('/') : [];
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.pop()) return '';
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function rustImport(path, lines, index, name, column) {
  const dir = path.split('/').slice(0,-1).join('/');
  const root = path.match(/^((?:.*\/)?src)\//)?.[1] || dir;
  const local = /(?:^|\/)(?:lib|main|mod)\.rs$/.test(path) ? dir : path.slice(0,-3);
  function candidates(parts) {
    const tail = parts.filter(p => p !== 'self' && p !== 'crate').map(p => p === 'super' ? '..' : p).join('/');
    const base = parts[0] === 'crate' ? root : local;
    const here = relative(base,tail);
    if (here === root && (!tail || tail === '..')) return [relative(root,'lib.rs'),relative(root,'main.rs')];
    const paths = [here,relative(root,tail),relative(dir,tail)].filter(Boolean);
    return paths.flatMap(p => [p+'.rs',p+'/mod.rs']);
  }
  function target(parts, leaf) {
    const paths = candidates(parts);
    if (leaf && parts.length > 1) paths.push(...candidates(parts.slice(0,-1)));
    return {paths,name:leaf ? parts.at(-1) : null};
  }
  const line = lines[index];
  if (/\bmod\s+\w+\s*;/.test(line)) return target([name],false);
  const prefix = line.slice(0,column).match(/(?:\w+::)+$/)?.[0];
  const qualifiers = prefix ? prefix.split('::').slice(0,-1) : [];
  const module = /^\s*::/.test(line.slice(column+name.length));

  // Keep the module prefix for each leaf of a grouped use declaration.
  let parts = [], stack = [], reading = false, alias = false;
  const bindings = new Map();
  for (const [i,text] of lines.entries()) {
    if (!reading) {
      if (!/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+/.test(text)) continue;
      reading = true;
    }
    for (const token of text.split('//',1)[0].matchAll(/[\p{ID_Continue}]+|[{},;]/gu)) {
      const word = token[0];
      if (word === 'use') parts = [];
      else if (word === ';') { reading = false; stack = []; break; }
      else if (word === '{') stack.push(parts.slice());
      else if (word === '}') parts = stack.pop() || [];
      else if (word === ',') parts = stack.at(-1)?.slice() || [];
      else if (word === 'as') alias = true;
      else {
        const leaf = !/^\s*::/.test(text.slice(token.index+word.length));
        if (!alias) parts.push(word);
        alias = false;
        if (i === index && token.index === column) return target(parts,leaf);
        if (leaf) bindings.set(word,parts.slice());
      }
    }
  }
  if (qualifiers.length) {
    const [first,...rest] = qualifiers;
    const full = [...(bindings.get(first) || [first]),...rest];
    if (module) return target([...full,name],false);
    const paths = candidates(full);
    // A type in the path can name an impl in its parent module.
    if (full.length > 1 && /^[A-Z]/.test(full.at(-1))) paths.push(...candidates(full.slice(0,-1)));
    return {paths,name};
  }
  if (bindings.has(name)) return target(bindings.get(name),true);
  if (module) return target([name],false);
}

function scriptImport(lines, current, name, dir) {
  let statement = '';
  for (const line of lines) {
    const text = line.trim();
    if (/^(?:import|export)\b/.test(text)) statement = '';
    if (!statement && !/^(?:import|export)\b|\brequire\s*\(|\bimport\s*\(/.test(text)) continue;
    statement += ' ' + text;
    const m = statement.match(/\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"](\.[^'"]+)['"]/);
    if (!m) {
      if (!statement.includes('{') || statement.includes(';') || statement.length > 4096) statement = '';
      continue;
    }
    const symbol = statement.slice(0,m.index).split(/[,{}]/).map(s => s.trim().split(/\s+/))
      .find(tokens => tokens.includes(name));
    statement = '';
    if (!symbol && line !== current) continue;
    const base = relative(dir,m[1]);
    if (!base) return;
    const stem = base.replace(/\.js$/,'');
    const extensions = ['ts','tsx','js','jsx','mjs','cjs','vue'];
    const paths = [...extensions.map(ext => stem+'.'+ext),...extensions.map(ext => stem+'/index.'+ext)];
    if (/\.\w+$/.test(base)) paths.unshift(base);
    const original = symbol?.includes('as') ? symbol[symbol.indexOf('as')-1] : name;
    return {paths,name:symbol ? original : null};
  }
}

function importTarget(file, old, number, name, column) {
  const path = sidePath(file,old), type = fileType(path).name;
  const dir = path.split('/').slice(0,-1).join('/');
  const lines = sideLines(file,old), current = lines[number-1];
  if (type === 'Rust') return rustImport(path,lines,number-1,name,column);
  const include = current.match(/^\s*#\s*include\s*["<]([^">]+)/);
  if (include) return {paths:[relative(dir,include[1]),relative('',include[1]),relative('include',include[1])]};
  if (['JavaScript','TypeScript','Vue'].includes(type)) return scriptImport(lines,current,name,dir);
  if (type === 'Python') {
    for (const line of lines) {
      const m = line.match(/^\s*(?:from\s+([.\w]+)\s+import\s+(.+)|import\s+([.\w]+))/);
      if (!m) continue;
      const mod = m[1] || m[3];
      const member = m[2]?.split(',').find(s => s.trim().split(/\s+/).includes(name));
      if (!member && !mod.split('.').includes(name)) continue;
      const dots = mod.match(/^\.+/)?.[0].length || 0;
      const tail = mod.slice(dots).replaceAll('.','/');
      const dirs = dots ? [relative(dir,'../'.repeat(dots-1))] : ['',dir,'src'];
      const original = member?.trim().split(/\s+/)[0];
      const paths = dirs.flatMap(d => {
        const base = relative(d,tail);
        return [original && relative(base,original)+'.py',base && base+'.py',relative(base,'__init__.py')];
      });
      return {paths,name:original};
    }
  }
}

async function importedFile(paths, old) {
  const candidates = [...new Set(paths.filter(Boolean))];
  // Preserve import precedence when an earlier candidate is outside the diff.
  const available = new Map();
  for (const f of opened) if (f.contextOld === old) available.set(f.path,f);
  for (const f of files) if (f.kind !== (old ? 'A' : 'D')) available.set(sidePath(f,old),f);
  const first = candidates.findIndex(path => available.has(path));
  const known = available.get(candidates[first]);
  if (first === 0 || !document.body.dataset.live || !candidates.length || (sinceReview && old)) return known;
  const reply = await postReview({paths:first < 0 ? candidates : candidates.slice(0,first),old});
  if (!reply.ok) throw new Error();
  const result = await reply.json();
  if (!result) return known;
  const [path,text] = result;
  const lines = text ? text.replace(/\n$/,'').split(/\r?\n/) : [];
  return {path,contextOld:old,index:contextId--,kind:'context',type:fileType(path),
    name:path.split('/').pop(),before:lines,after:lines,changes:[],expanded:[],
    scroll:0,left:0,change:0,add:0,del:0};
}

function symbolLocation(token) {
  const row = token.closest('.row');
  const old = active.contextOld ?? (!row.dataset.new || (row.classList.contains('grid') && row.firstElementChild.contains(token)));
  return {file:active,old,line:Number(row.dataset[old ? 'old' : 'new']),column:Number(token.dataset.col)};
}

function pruneHistory() {
  // Closing a source tab should release its on-demand contents and declaration index.
  historyStack = historyStack.filter(place => place.file.kind !== 'context' || opened.includes(place.file));
  $('returnToUse').hidden = !historyStack.length;
}

function reveal(place) {
  const {file,old,line,column} = place;
  const selector = '[data-' + (old ? 'old' : 'new') + '="' + line + '"]';
  choose(file,place);
  const row = doc.querySelector(selector);
  const cell = old ? row?.firstElementChild : row?.lastElementChild;
  const token = cell?.querySelector('[data-col="' + column + '"]');
  if (token) {
    token.classList.add('current');
    token.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  view.focus({preventScroll:true});
  $('returnToUse').hidden = !historyStack.length;
}

function notifyDefinition(key) {
  const hint = $('definitionHint');
  hint.textContent = t(key);
  hint.hidden = false;
  clearTimeout(hint.timer);
  hint.timer = setTimeout(() => hint.hidden = true,4000);
}

async function goToDefinition(token) {
  if (!token) return notifyDefinition('pickSymbol');
  $('definitionHint').hidden = true;
  const origin = symbolLocation(token);
  const {file,old,line,column} = origin;
  if (token.classList.contains('str') && !token.textContent.slice(1).startsWith('.')) return notifyDefinition('missing');
  const name = token.textContent.replace(/!$/,'');
  const target = importTarget(file,old,line,name,column);
  let matches = [];
  if (target) {
    let source;
    try {
      source = await importedFile(target.paths,old);
    } catch { return notifyDefinition('unavailable'); }
    if (!token.isConnected) return;
    if (source && !source.note) {
      matches = declarations(source,old,target.name);
      if (!matches.length && source !== file) matches = [{file:source,old,line:1}];
    }
  }
  if (!matches.length) {
    const family = path => fileType(path).name.replace(/^(JavaScript|TypeScript|Vue)$/,'JS').replace(/^C\+\+$/,'C');
    const language = family(sidePath(file,old));
    const pool = [file,...files.filter(f => f !== file && family(sidePath(f,old)) === language)];
    matches = pool.flatMap(f => declarations(f,old,name));
  }
  if (!matches.length) return notifyDefinition(target && !document.body.dataset.live ? 'outside' : 'missing');
  function visit(location) {
    historyStack.push(origin);
    if (historyStack.length > 50) historyStack.shift();
    reveal(location);
  }
  if (matches.length === 1) return visit(matches[0]);
  const list = $('definitions');
  list.replaceChildren();
  for (const match of matches) {
    const button = document.createElement('button');
    const code = document.createElement('code');
    code.textContent = sideLines(match.file,old)[match.line-1]?.trim();
    button.textContent = sidePath(match.file,old) + ':' + match.line;
    button.append(code);
    button.onclick = () => { $('chooser').close(); visit(match); };
    list.append(button);
  }
  $('chooser').showModal();
  list.firstElementChild.focus();
}

function bindDefinitions() {
  $('chooser').onclose = () => $('definitions').replaceChildren();
  $('dismissChooser').onclick = () => $('chooser').close();
  $('returnToUse').onclick = () => { if (historyStack.length) reveal(historyStack.pop()); };
  $('definition').onclick = () => goToDefinition(doc.querySelector('.current') || doc.querySelector('[data-col]:hover'));
  doc.addEventListener('click', event => {
    const token = event.target.closest('[data-col]');
    doc.querySelector('.current')?.classList.remove('current');
    if (!token) return;
    token.classList.add('current');
    if (event.ctrlKey || event.metaKey) goToDefinition(token);
  });
  const modifier = e => doc.classList.toggle('modifier',e.ctrlKey || e.metaKey);
  window.addEventListener('keydown',modifier);
  window.addEventListener('keyup',modifier);
  window.addEventListener('blur',() => doc.classList.remove('modifier'));
  doc.addEventListener('mousemove',modifier);
}
