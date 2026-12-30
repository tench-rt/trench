// Search the snapshot, including folded and unmounted lines. Shared lines
// appear once in "both". An explicit side includes all lines on that side.
function scanFile(file, query, side, add, onePerLine = false) {
  function scan(lines, old, start, end) {
    for (let i=start; i<end; i++) {
      const text = lines[i].toLowerCase();
      for (let pos = text.indexOf(query); pos>=0; pos = text.indexOf(query,pos+query.length)) {
        add({file,old,line:i+1,pos,length:query.length});
        if (onePerLine) break;
      }
    }
  }
  if (!query || file.note) return;
  if (side !== 'old') scan(file.after,false,0,file.after.length);
  if (side === 'old') scan(file.before,true,0,file.before.length);
  else if (side === 'both' && file.kind !== 'context') {
    for (const [at,n] of file.changes) scan(file.before,true,at,at+n);
  }
}

function highlightHit(row, hit) {
  if (!row || hit?.pos == null) return;
  const cell = hit.old ? row.firstElementChild : row.lastElementChild;
  const code = cell.querySelector('code');
  if (!code || !CSS.highlights || !window.Highlight) return;
  // A match can cross several syntax spans. Leave symbol markup intact.
  const range = document.createRange(), walker = document.createTreeWalker(code,NodeFilter.SHOW_TEXT);
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode, end = offset+node.length;
    if (hit.pos>=offset && hit.pos<end) range.setStart(node,hit.pos-offset);
    if (hit.pos+hit.length<=end) {
      range.setEnd(node,hit.pos+hit.length-offset);
      CSS.highlights.set('match',new Highlight(range));
      const rect = range.getBoundingClientRect(), bounds = view.getBoundingClientRect();
      if (rect.left<bounds.left || rect.right>bounds.right) view.scrollLeft += rect.left-bounds.left-90;
      if (rect.top<bounds.top || rect.bottom>bounds.bottom) view.scrollTop += rect.top-bounds.top-60;
      return;
    }
    offset = end;
  }
}

let results = [], resultIndex = -1;
function searchTree(list, query) {
  results = [];
  const resultRows = [];
  resultIndex = -1;
  $('resultBar').hidden = !query;
  if (!query) return list;
  const matching = [];
  for (const f of list) {
    const start = results.length;
    scanFile(f,query,'both',r => results.push(r),true);
    if (start===results.length && ![f.path,f.from].some(p=>p?.toLowerCase().includes(query))) continue;
    matching.push(f);
    resultRows.push(f);
    for (let i=start; i<results.length; i++) {
      results[i].row = resultRows.length;
      results[i].index = i;
      resultRows.push(results[i]);
    }
  }
  tree.scrollTop = 0;
  showList(resultRows,renderResult,'noHits');
  resultLabel();
  return matching;
}

function resultLabel() {
  $('resultCount').textContent = results.length
    ? (resultIndex+1) + ' / ' + results.length + ' · ' + t('matchingLines')
    : t('noLines');
  $('resultPrev').disabled = $('resultNext').disabled = !results.length;
}

function renderResult(hit) {
  if (!hit.file) return leaf(hit,0);
  const {file,old,line,pos,length,index} = hit;
  const str = sideLines(file,old)[line-1];
  const part = (from,to)=>escapeHtml(str.slice(from,to));
  return '<button class="result'+(index===resultIndex ? ' picked' : '')+'" data-hit="'+index+
    '" data-file="'+file.index+'" data-'+(old ? 'old' : 'new')+'="'+line+'" title="'+
    part(Math.max(0,pos-80),pos+length+144)+'"><small>'+(old ? '−' : '')+line+'</small>'+
    part(Math.max(0,pos-10),pos)+'<b>'+part(pos,pos+length)+'</b>'+part(pos+length,pos+length+72)+'</button>';
}

function selectResult(index) {
  if (!results.length) return;
  resultIndex = (index+results.length)%results.length;
  const hit = results[resultIndex];
  revealTreeRow(hit.row);
  tree.querySelector('.picked')?.classList.remove('picked');
  tree.querySelector('[data-hit="'+resultIndex+'"]')?.classList.add('picked');
  resultLabel();
  choose(hit.file,hit);
}

let inFile = [], matchIndex = -1;
function closeFind() {
  $('findBar').hidden = true;
  inFile = [];
  matchIndex = -1;
  CSS.highlights?.delete('match');
}

function findMatches(move) {
  const input = $('findText');
  const needle = input.value.toLowerCase();
  inFile = [];
  matchIndex = -1;
  CSS.highlights?.delete('match');
  if (needle) {
    scanFile(active,needle,$('findSide').value,match=>inFile.push(match));
    if (move && inFile.length) return nextMatch(1);
  }
  $('findCount').textContent = needle ? '0 / '+inFile.length : '';
  $('findPrev').disabled = $('findNext').disabled = !inFile.length;
}

function openFind() {
  if (view.hidden || active.note) return;
  if (small()) setPanel(false);
  const selection = getSelection();
  if (selection?.anchorNode && doc.contains(selection.anchorNode)) {
    const value = selection.toString();
    if (value && !value.includes('\n') && value.length<=256) $('findText').value=value;
  }
  $('findBar').hidden = false;
  $('findText').focus();
  $('findText').select();
  findMatches(true);
}

function nextMatch(direction) {
  if (!inFile.length) return;
  if (matchIndex<0) matchIndex = direction>0 ? 0 : inFile.length-1;
  else matchIndex = (matchIndex+direction+inFile.length)%inFile.length;
  $('findCount').textContent = (matchIndex+1)+' / '+inFile.length;
  $('findPrev').disabled = $('findNext').disabled = false;
  choose(active,inFile[matchIndex]);
}

function bindSearch() {
  new ResizeObserver(()=>tree.onscroll?.()).observe(tree);
  $('resultPrev').onclick = () => selectResult(resultIndex<0 ? -1 : resultIndex-1);
  $('resultNext').onclick = () => selectResult(resultIndex+1);
  $('fileSearch').onclick = openFind;
  $('findClose').onclick = () => { closeFind(); view.focus(); };
  $('findText').oninput = $('findSide').onchange = () => findMatches(true);
  $('findPrev').onclick = () => nextMatch(-1);
  $('findNext').onclick = () => nextMatch(1);
}
