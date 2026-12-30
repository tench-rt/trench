// Compare lines between review rounds, or words within a single replacement.
// Keep the LCS table bounded. For long spans split at unique, ordered matches.
function editsBetween(a, b) {
  const edits = [];
  function compare(x, end, y, limit, depth) {
    while (x < end && y < limit && a[x] === b[y]) { x++; y++; }
    while (x < end && y < limit && a[end-1] === b[limit-1]) { end--; limit--; }
    const n = end-x, m = limit-y;
    if (!n && !m) return;
    if (!n || !m || depth >= 12) {
      edits.push([x,n,y,m]);
      return;
    }
    function match(i, j) {
      if (x < i || y < j) edits.push([x,i-x,y,j-y]);
      x = i+1;
      y = j+1;
    }
    if (n*m <= 65536) {
      const stride = m+1, lengths = new Uint16Array((n+1)*stride);
      for (let i=n-1; i>=0; i--) {
        for (let j=m-1; j>=0; j--) {
          const k = i*stride+j;
          lengths[k] = a[x+i] === b[y+j] ? 1+lengths[k+stride+1]
            : Math.max(lengths[k+1],lengths[k+stride]);
        }
      }
      for (let i=end-n, j=limit-m; i<end && j<limit;) {
        const k = (i-end+n)*stride+j-limit+m;
        if (a[i] === b[j]) match(i++,j++);
        else if (lengths[k+stride] >= lengths[k+1]) i++;
        else j++;
      }
      match(end,limit);
      return;
    }
    function unique(values, start, stop) {
      const positions = new Map();
      for (let i=start; i<stop; i++) {
        const value = values[i];
        positions.set(value,positions.has(value) ? -1 : i);
      }
      return positions;
    }
    const left = unique(a,x,end), right = unique(b,y,limit), tails = [];
    for (const [value,i] of left) {
      const j = right.get(value);
      if (i < 0 || j === undefined || j < 0) continue;
      let lo = 0, hi = tails.length;
      while (lo < hi) {
        const mid = (lo+hi)>>1;
        if (tails[mid].j < j) lo = mid+1;
        else hi = mid;
      }
      tails[lo] = {i,j,prev:tails[lo-1]};
    }
    if (!tails.length) { edits.push([x,n,y,m]); return; }
    const matches = [];
    for (let p = tails.at(-1); p; p = p.prev) matches.push(p);
    for (const {i,j} of matches.reverse()) {
      compare(x,i,y,j,depth+1);
      x = i+1;
      y = j+1;
    }
    compare(x,end,y,limit,depth+1);
  }
  compare(0,a.length,0,b.length,0);
  return edits;
}

const noSpace = s => s.replace(/\s+/gu,'');

// All offsets use the original strings. Ignoring whitespace changes only the
// presentation and navigation, never the patch or the line numbers sent out.
function displayPlan(f) {
  const key = ignoreSpace ? 'trimmed' : 'exact';
  if (f[key]) return f[key];
  const chunks = [];
  let count = 0, add = 0, del = 0;
  function change(x, n, y, m, hidden = false) {
    chunks.push([x,n,y,m,hidden ? -1 : count++]);
    if (!hidden) { add += m; del += n; }
  }
  for (const [x,n,y,m] of f.changes) {
    if (!ignoreSpace) { change(x,n,y,m); continue; }
    const a = f.before.slice(x,x+n).map(noSpace);
    const b = f.after.slice(y,y+m).map(noSpace);
    for (const [i,r,j,s] of editsBetween(a,b)) {
      const blank = !a.slice(i,i+r).some(Boolean) && !b.slice(j,j+s).some(Boolean);
      change(x+i,r,y+j,s,blank);
    }
  }
  return f[key] = {chunks,count,add,del};
}

function difference(a, b) {
  if (a === b) return [[],[]];
  // Very long lines (minified code, payloads) should never need a token table.
  if (Math.max(a.length,b.length) > 4096) {
    const n = Math.min(a.length,b.length);
    let i = 0, j = 0;
    while (i<n && a[i]===b[i]) i++;
    if (i && /[\uD800-\uDBFF]/.test(a[i-1])) i--;
    while (i+j<n && a[a.length-j-1]===b[b.length-j-1]) j++;
    if (j && /[\uDC00-\uDFFF]/.test(a[a.length-j])) j--;
    return [[[i,a.length-j]],[[i,b.length-j]]];
  }
  const splitWords = s => [...s.matchAll(/[\p{L}\p{N}\p{M}_$]+|\s+|./gu)]
    .filter(token => !ignoreSpace || token[0].trim());
  const left = splitWords(a), right = splitWords(b);
  const changes = editsBetween(left.map(t=>t[0]),right.map(t=>t[0]));
  const masks = [[],[]];
  function range(list, start, len, side) {
    if (len) {
      const tail = list[start+len-1];
      masks[side].push([list[start].index,tail.index+tail[0].length]);
    }
  }
  for (const [i,n,j,m] of changes) {
    range(left,i,n,0);
    range(right,j,m,1);
  }
  return masks;
}
