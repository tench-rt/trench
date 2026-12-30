// Compare the two RIGHT sides. A path missing from one snapshot is back at
// its base version, unless it was added. Include files reverted by the agent.
function sinceFiles(previous) {
  previous.forEach(prepareFile);
  const baseEntries = new Map(), paths = new Set();
  for (const list of [previous,snapshot.files]) {
    for (const file of list) {
      paths.add(file.path);
      if (file.kind !== 'A') {
        const path = file.from || file.path;
        paths.add(path);
        baseEntries.set(path,{file,old:true});
      }
    }
  }
  function after(list) {
    const map = new Map(baseEntries);
    for (const f of list) {
      if (f.kind==='D' || f.kind==='R') map.delete(f.from || f.path);
    }
    for (const file of list) if (file.kind!=='D') map.set(file.path,{file,old:false});
    return map;
  }
  const left = after(previous), right = after(snapshot.files);
  const removed = new Map(snapshot.files.filter(f=>f.kind==='D').map(f=>[f.path,f]));
  const delta = [];
  const text = entry => entry ? sideLines(entry.file,entry.old) : [];
  const asset = entry => entry?.file.media?.sides[entry.old ? 0 : 1] || null;
  for (const path of [...paths].sort()) {
    const a = left.get(path), b = right.get(path);
    if (a===b || (a && b && a.old===b.old && a.file.id===b.file.id)) continue;
    const before = text(a), next = text(b);
    const current = b && !b.old ? b.file : removed.get(path);
    const file = {
      id:current?.id || 'reverted-'+(a || b).file.id, original:current?.index,
      path,kind:!a ? 'A' : !b ? 'D' : 'M',before,
      note:a?.file.note || b?.file.note,
      edits:editsBetween(before,next).map(([x,n,y,m])=>[x,n,next.slice(y,y+m)])
    };
    const sides = [asset(a),asset(b)];
    if (sides.some(Boolean)) file.media = {kind:(b?.file.media || a.file.media).kind,sides};
    if (a && b && !file.note && !file.edits.length && !file.media) file.note = 'metadata';
    prepareFile(file,delta.length);
    delta.push(file);
  }
  return delta;
}

function bindRounds() {
  let delta;
  const states = new Map();
  function switchTo(since) {
    if (sinceReview===since) return;
    if (since && !delta.length) return notifyDefinition('noNew');
    reviewUI?.endEdit();
    if (!view.hidden) {
      active.scroll = view.scrollTop;
      active.left = view.scrollLeft;
    }
    states.set(sinceReview,{active,opened,historyStack,filter,hideViewed});
    const oldPath = active.path;
    sinceReview = since;
    files = since ? delta : snapshot.files;
    const saved = states.get(since);
    opened = saved?.opened || [];
    historyStack = saved?.historyStack || [];
    filter = saved?.filter || 'all';
    hideViewed = saved?.hideViewed || false;
    active = null;
    tabs.replaceChildren();
    closeFind();
    $('q').value = '';
    $('returnToUse').hidden = !historyStack.length;
    comparisonLabels();
    pressed('since',since);
    pressed('full',!since);
    listDirectories();
    drawTree();
    choose(saved?.active || files.find(f=>f.path===oldPath) || firstFile());
  }
  $('full').onclick = () => switchTo(false);
  $('since').onclick = async () => {
    if (delta) return switchTo(true);
    $('since').disabled = true;
    try {
      const response = await postReview({previous:true});
      if (!response.ok) throw Error();
      delta = sinceFiles(await response.json());
      if (document.body.dataset.live) switchTo(true);
    } catch { notifyDefinition('historyUnavailable'); }
    finally { $('since').disabled = false; }
  };
  $('round').hidden = !resume.previous;
}
