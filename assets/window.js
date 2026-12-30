// Large files use measured pages. Unmounted pages retain their height so
// wrapped code and line comments don't move the viewport during scrolling.
let viewport;
function stopWindow() {
  viewport?.disconnect();
  viewport = null;
  document.oncopy = null;
}

function showRows(rows, html, target) {
  document.oncopy = event => copyCode(event, rows);
  const pageSize = 32;
  const slice = (from, to) => {
    let output = '';
    for (let i=from; i<to; i++) output += html(rows[i],i);
    return output;
  };
  if (rows.length <= 160) {
    doc.innerHTML = slice(0,rows.length);
    reviewUI?.draw();
    return;
  }
  const pages = [], mounted = new Set();
  const fragment = document.createDocumentFragment();
  function estimate(index) {
    const count = Math.min(pageSize,rows.length - index*pageSize);
    return (count*font*1.53) + 'px';
  }
  for (let i=0; i<rows.length; i+=pageSize) {
    const page = document.createElement('div');
    page.className = 'chunk';
    page.style.height = estimate(pages.length);
    pages.push(page);
    fragment.append(page);
  }
  doc.replaceChildren(fragment);

  function pageAt(top) {
    let lo = 0, hi = pages.length;
    while (lo+1 < hi) {
      const mid = (lo+hi)>>1;
      if (pages[mid].offsetTop <= top) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  function update(index, reset = false) {
    const top = view.scrollTop;
    const here = index == null ? pageAt(top) : Math.floor(index/pageSize);
    const anchor = pages[here], before = anchor.offsetTop;
    const from = Math.max(0,here-1);
    const to = Math.min(pages.length,here+2+Math.ceil(view.clientHeight / (pageSize*font*1.53)));
    const selection = getSelection();
    const remove = [];
    for (const i of mounted) {
      const el = pages[i];
      if ((i>=from && i<to) || el.contains(document.activeElement) || el.querySelector('.hit,.focus') ||
          (selection && !selection.isCollapsed && selection.containsNode(el,true))) continue;
      remove.push([i,el.getBoundingClientRect().height]);
    }
    for (const [i,height] of remove) {
      pages[i].style.height = height + 'px';
      pages[i].replaceChildren();
      mounted.delete(i);
    }
    if (reset) pages.forEach((p,i) => { if (!mounted.has(i)) p.style.height = estimate(i); });
    for (let i=from; i<to; i++) {
      if (mounted.has(i)) continue;
      const start = i*pageSize;
      pages[i].style.height = '';
      pages[i].innerHTML = slice(start,Math.min(rows.length,start+pageSize));
      mounted.add(i);
      reviewUI?.draw(pages[i]);
    }
    const delta = anchor.offsetTop-before;
    if (index == null && delta) view.scrollTop = top+delta;
  }
  const onScroll = () => update();
  const observer = new ResizeObserver(() => update(null,true));
  observer.observe(view);
  view.addEventListener('scroll',onScroll,{passive:true});
  viewport = {
    show: index => update(index),
    anchor() {
      const top = view.scrollTop;
      const row = [...doc.querySelectorAll('.row,.fold')].find(el=>el.offsetTop+el.offsetHeight>top);
      if (row) return {row,dy:row.offsetTop-top};
    },
    resize(anchor) {
      if (!anchor) return update(null,true);
      update(pages.indexOf(anchor.row.parentElement)*pageSize,true);
      view.scrollTop = anchor.row.offsetTop-anchor.dy;
    },
    disconnect() {
      observer.disconnect();
      view.removeEventListener('scroll',onScroll);
    }
  };
  if (target == null) view.scrollTop = active.scroll;
  update(target);
}

// A selection can cross unloaded pages. Use source offsets instead of DOM
// text so copying a column doesn't also copy the other side or review cards.
function copyCode(event, rows) {
  const selection = getSelection();
  if (!event.clipboardData || !selection?.rangeCount || selection.isCollapsed ||
      document.activeElement?.matches('input,textarea')) return;
  const range = selection.getRangeAt(0);
  function endpoint(node, offset) {
    const el = node.nodeType===Node.TEXT_NODE ? node.parentElement : node;
    const code = el.closest?.('.row code');
    if (!code || !doc.contains(code)) return;
    const row = code.closest('.row');
    const grid = row.classList.contains('grid');
    const old = grid && row.firstElementChild.contains(code);
    if (grid && !row.dataset[old ? 'old' : 'new']) return;
    const prefix = document.createRange();
    prefix.selectNodeContents(code);
    prefix.setEnd(node,offset);
    return {old,grid,index:Number(row.dataset.row),col:prefix.toString().length};
  }
  const a = endpoint(range.startContainer,range.startOffset);
  const b = endpoint(range.endContainer,range.endOffset);
  if (!a || !b || a.old!==b.old || a.index>=b.index) return;
  const lines = [];
  for (let i=a.index; i<=b.index; i++) {
    const {x,y,start} = rows[i];
    if (start!==undefined) return; // Never include folded context silently.
    const old = a.grid ? a.old : y===null;
    const line = old ? x : y;
    if (line!==null) lines.push(sideLines(active,old)[line]);
  }
  lines[0] = lines[0].slice(a.col);
  lines[lines.length-1] = lines.at(-1).slice(0,b.col);
  event.clipboardData.setData('text/plain',lines.join('\n'));
  event.preventDefault();
}

function expose(f, start, end) {
  const ranges = [];
  for (const [a,b] of f.expanded) {
    if (a>end || b<start) ranges.push([a,b]);
    else { start = Math.min(start,a); end = Math.max(end,b); }
  }
  ranges.push([start,end]);
  f.expanded = ranges.sort((a,b)=>a[0]-b[0]);
}

function layoutRows(f, two, context, target) {
  const a = f.before, b = f.after;
  const rows = [], stops = [], plan = displayPlan(f);
  let i = 0, j = 0, hit;
  function line(x, y, h=-1, pair=null) {
    if (h >= 0 && stops[h] === undefined) stops[h] = rows.length;
    if (target && (target.old ? x : y) === target.line-1) hit = rows.length;
    rows.push({x,y,h,pair});
  }
  function same(end) {
    const first = i+(i && !context ? 4 : 0);
    const last = end-(end===a.length || context ? 0 : 4);
    if (fold && (!context || a.length>500) && last-first>1) {
      if (target) {
        const pos = target.line-1+(target.old ? 0 : i-j);
        if (pos>=first && pos<last) expose(f,Math.max(first,pos-80),Math.min(last,pos+81));
      }
      while (i<first) line(i++,j++);
      function hide(stop) {
        if (stop-i<=1) return;
        rows.push({start:i,end:stop,number:j+1});
        j += stop-i;
        i = stop;
      }
      for (const [x,y] of f.expanded) {
        if (y<=i || x>=last) continue;
        hide(x);
        while (i<Math.min(last,y)) line(i++,j++);
      }
      hide(last);
    }
    while (i<end) line(i++,j++);
  }
  for (const [start,removed,offset,added,h] of plan.chunks) {
    same(start);
    if (two) {
      for (let n=0; n<Math.max(removed,added); n++)
        line(n<removed ? i+n : null,n<added ? j+n : null,h);
    } else {
      for (let n=0; n<removed; n++) line(i+n,null,h,n<added ? offset+n : null);
      for (let n=0; n<added; n++) line(null,j+n,h,n<removed ? start+n : null);
    }
    i += removed;
    j += added;
  }
  same(a.length);
  f.stops = stops;
  return {rows,hit};
}

// The tree and search hits share a fixed row height. Keep overlapping
// buttons mounted so keyboard focus survives scrolling or selecting a file.
const treeHeight = 27;
const treePositions = new Map();
function showList(rows, html, empty) {
  tree.onscroll = null;
  if (!rows.length) {
    tree.innerHTML = '<div class="message">' + t(empty) + '</div>';
    return;
  }
  const slice = (a,b) => rows.slice(a,b).map(html).join('');
  if (rows.length <= 140) {
    tree.innerHTML = slice(0,rows.length);
    return;
  }
  const top = document.createElement('div'), bottom = document.createElement('div');
  top.style.height = rows.length*treeHeight+'px';
  tree.replaceChildren(top,bottom);
  let start = 0, end = 0;
  tree.onscroll = () => {
    const first = Math.floor(tree.scrollTop/treeHeight);
    const last = first + Math.ceil(tree.clientHeight/treeHeight);
    if ((start===0 || first-start>10) && (end===rows.length || end-last>10)) return;
    const a = Math.max(0,first-32), b = Math.min(rows.length,last+32);
    while (start<end && start<a) { top.nextElementSibling.remove(); start++; }
    while (end>start && end>b) { bottom.previousElementSibling.remove(); end--; }
    if (start===end) start = end = a;
    if (start>a) top.insertAdjacentHTML('afterend',slice(a,start));
    if (end<b) bottom.insertAdjacentHTML('beforebegin',slice(end,b));
    top.style.height = a*treeHeight+'px';
    bottom.style.height = (rows.length-b)*treeHeight+'px';
    start = a;
    end = b;
  };
  tree.onscroll();
}

function revealTreeRow(index) {
  if (index == null || !tree.clientHeight) return;
  const y = index*treeHeight;
  if (y<tree.scrollTop || y+treeHeight>tree.scrollTop+tree.clientHeight) {
    tree.scrollTop = Math.max(0,y-tree.clientHeight/2);
    tree.onscroll?.();
  }
}
