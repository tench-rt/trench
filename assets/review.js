function postReview(payload, keepalive=false) {
  const body = JSON.stringify(payload);
  return fetch(location.href,{keepalive:keepalive && new Blob([body]).size<65536,
    method:'POST',headers:{'Content-Type':'application/json'},body});
}

function initReview() {
  Object.assign(messages, {
    submitReview: ['Submit review', 'Отправить ревью'],
    reviewShort: ['Review', 'Ревью'],
    approve: ['Approve', 'Одобрить'], requestChanges: ['Request changes', 'Запросить правки'],
    sendComment: ['Send comment', 'Отправить комментарий'],
    addComment: ['Comment on line', 'Комментарий к строке'],
    lineComments: ['Line comments', 'Комментарии к строкам'],
    generalComment: ['General comment (optional)', 'Общий комментарий (необязательно)'],
    reviewScope: ['Your decision applies to the full diff, including hidden changes.',
      'Решение относится ко всему diff, включая скрытые изменения.'],
    writeComment: ['Leave a comment for the agent…', 'Оставьте комментарий для агента…'],
    suggestion: ['Suggest replacement','Предложить замену'],
    removeSuggestion: ['Remove suggestion','Убрать замену'],
    replacement: ['Replacement code','Код замены'], deleteLines: ['Delete selected lines','Удалить выбранные строки'],
    rangeHint: ['Shift-click another number for a range','Shift + клик по второму номеру для диапазона'],
    historyUnavailable: ['Local history unavailable','Локальная история недоступна'],
    restored: ['Draft restored for this diff','Черновик этого ревью восстановлен'],
    saveComment: ['Done', 'Готово'], editComment: ['Edit', 'Изменить'],
    deleteComment: ['Delete', 'Удалить'], discardEdit: ['Cancel', 'Отмена'],
    noComments: ['No comments. Approving lets the agent proceed.',
      'Комментариев нет. Одобрение разрешит агенту продолжить работу.'],
    withLines: ['The agent will receive each line comment for follow-up. Changes remain unapproved.',
      'Агент разберёт каждое замечание к коду. Изменения останутся без одобрения.'],
    withGeneral: ['Depending on project rules, an explicit push instruction can let the agent publish this diff without another review.',
      'Если правила проекта позволяют, по прямой команде агент может запушить этот diff без повторного ревью.'],
    withBoth: ['The agent will handle your general instruction and line comments separately according to project rules.',
      'Агент обработает общее поручение и замечания к строкам отдельно по правилам проекта.'],
    cancelReview: ['Cancel review', 'Отменить ревью'],
    discardReview: ['Cancel the review and discard all comments?', 'Отменить ревью и удалить все комментарии?'],
    finish: ['Stop local server', 'Остановить локальный сервер'],
    approved: ['Approved', 'Одобрено'], changes_requested: ['Feedback sent', 'Замечания отправлены'],
    cancelled: ['Review cancelled', 'Ревью отменено'], finished: ['Server stopped', 'Сервер остановлен'],
    stale: ['Diff changed. Start a new review.', 'Diff изменился. Откройте новое ревью.'],
    staleDraft: ['Diff changed. Nothing was sent. Copy your comments before closing and start a fresh review.',
      'Diff изменился. Комментарии не отправлены. Скопируйте их перед закрытием и откройте новое ревью.'],
    disconnected: ['No confirmation. Check the CLI.', 'Нет подтверждения. Проверьте CLI.'],
    tooMuchFeedback: ['Review exceeds 1 MiB. Shorten the comments.', 'Ревью больше 1 МиБ. Сократите комментарии.']
  });

  const dialog = $('response'), general = $('comment'), submit = $('submitReview');
  const waiting = document.body.dataset.live === 'wait';
  submit.hidden = !waiting;
  $('finish').hidden = waiting;
  $('finish').onclick = () => decide({decision:'finished'});
  const originalHint = messages.hint;
  const key = 'trench:' + location.pathname;
  let notes = [], editing = null, previous, anchor;
  let queue, saving, finished = false, warned = false;
  let draft = resume.progress;
  if (!resume.disabled) {
    try { draft = JSON.parse(sessionStorage.getItem(key)) || draft; } catch {}
  }
  if (draft) {
    viewed.clear();
    for (const id of draft.viewed) viewed.add(id);
    for (const note of draft.notes) {
      const file = snapshot.files.find(f=>sidePath(f,note.side==='old')===note.path &&
        f.kind !== (note.side==='old' ? 'A' : 'D'));
      if (file) notes.push({...note,file:file.index});
    }
    general.value = draft.general;
  }
  const path = note => sidePath(snapshot.files[note.file],note.side === 'old');
  const end = note => note.end_line || note.line;
  const position = note => t(note.side === 'old' ? 'before' : 'after') + ' · ' + note.line
    + (note.end_line ? '–'+note.end_line : '');
  const valid = note => note.text.trim() || note.suggestion !== undefined;
  const pending = () => notes.filter(valid);
  function comment(note, trim) {
    return {path:path(note),side:note.side,line:note.line,end_line:note.end_line,
      text:trim ? note.text.trim() : note.text,suggestion:note.suggestion};
  }

  // At most one write in flight. Coalesce input events without losing the last
  // keystroke. Session storage also covers a reload while the POST is pending.
  async function flush() {
    while (queue && !finished) {
      const save = queue;
      queue = null;
      try {
        const response = await postReview({save},true);
        if (!response.ok) throw Error();
      } catch {
        if (!warned) notifyDefinition('historyUnavailable');
        warned = true;
      }
    }
    saving = null;
  }
  function persist() {
    if (resume.disabled || finished || !document.body.dataset.live) return;
    queue = {viewed:snapshot.files.filter(f=>viewed.has(f.id)).map(f=>f.id),
      notes:pending().map(note=>comment(note,false)),general:general.value};
    try { sessionStorage.setItem(key,JSON.stringify(queue)); } catch {}
    if (!saving) saving = flush();
  }
  window.addEventListener('pagehide',()=>{
    if (queue && !finished) postReview({save:queue},true).catch(()=>{});
  });

  if (!waiting) return {persist,draw(){}};
  bindRounds();
  messages.hint = ['Click a line number · Shift-click for a range · F7 next change',
    'Клик по номеру строки · Shift + клик для диапазона · F7 следующее изменение'];

  function update(save = true) {
    const lines = pending(), hasGeneral = !!general.value.trim();
    const count = lines.length + Number(hasGeneral);
    $('commentCount').textContent = count;
    $('commentCount').hidden = !count;
    $('lineCommentsLabel').hidden = !lines.length;
    $('lineCount').textContent = lines.length;
    $('send').textContent = t(lines.length ? 'requestChanges' : hasGeneral ? 'sendComment' : 'approve');
    $('send').classList.toggle('request',!!count);
    $('decisionHint').textContent = t(lines.length
      ? (hasGeneral ? 'withBoth' : 'withLines')
      : (hasGeneral ? 'withGeneral' : 'noComments'));
    if (save) persist();
  }

  function gutter(line,side) {
    const label = t('addComment') + ' ' + line + ' · ' + t(side === 'old' ? 'before' : 'after') + ' · ' + t('rangeHint');
    return '<button class="ln" data-side="'+side+'" title="'+label+'" aria-label="'+label+'">'+line+'</button>';
  }
  function button(label, action) {
    const el = document.createElement('button');
    el.textContent = t(label);
    el.onclick = action;
    return el;
  }
  function edit(note) {
    if (editing !== note) {
      endEdit();
      previous = notes.includes(note) ? {...note} : null;
      if (!previous) notes.push(note);
      editing = note;
      anchor = note.line;
    }
    draw();
    let input = doc.querySelector('.line-note textarea');
    if (!input) {
      choose(active,{old:note.side==='old',line:end(note)});
      input = doc.querySelector('.line-note textarea');
    }
    input?.focus({preventScroll:true});
    input?.closest('.line-note').scrollIntoView({block:'nearest'});
  }
  function endEdit(discard = false) {
    if (!editing) return;
    const at = notes.indexOf(editing);
    if (discard || !valid(editing)) {
      if (previous) notes[at] = previous;
      else notes.splice(at,1);
    }
    editing = null;
    update();
    draw();
  }
  function remove(note) {
    notes.splice(notes.indexOf(note),1);
    update();
    draw();
    if (dialog.open) summary();
  }
  function card(note, inSummary) {
    const panel = document.createElement('div'), heading = document.createElement('div');
    panel.className = 'review-card';
    heading.className = 'actions';
    if (inSummary) {
      const go = button('editComment',() => {
        dialog.close();
        if (sinceReview) $('full').click();
        choose(snapshot.files[note.file],{old:note.side === 'old',line:end(note)});
        edit(note);
      });
      go.className = 'comment-link';
      go.textContent = path(note) + ' · ' + position(note);
      go.title = go.textContent;
      heading.append(go);
    } else {
      heading.textContent = position(note);
    }
    const space = document.createElement('span');
    space.className = 'space';
    heading.append(space);
    panel.append(heading);
    if (note === editing) {
      const input = document.createElement('textarea');
      input.placeholder = t('writeComment');
      input.setAttribute('aria-label',t('addComment') + ' ' + note.line);
      input.rows = 3;
      input.maxLength = 4000;
      input.value = note.text;
      const actions = document.createElement('div');
      actions.className = 'actions';
      const done = button('saveComment',() => endEdit());
      done.className = 'save-comment';
      done.disabled = !valid(note);
      const replace = document.createElement('textarea');
      replace.className = 'suggestion-input';
      replace.setAttribute('aria-label',t('replacement'));
      replace.placeholder = t('deleteLines');
      replace.spellcheck = false;
      replace.rows = 4;
      replace.hidden = note.suggestion === undefined;
      replace.value = note.suggestion ?? '';
      const toggle = button(replace.hidden ? 'suggestion' : 'removeSuggestion',()=>{
        replace.hidden = !replace.hidden;
        if (replace.hidden) {
          delete note.suggestion;
          input.focus();
        } else {
          const lines = sideLines(snapshot.files[note.file],note.side==='old');
          note.suggestion = replace.value = lines.slice(note.line-1,end(note)).join('\n');
          replace.focus();
          replace.select();
        }
        toggle.textContent = t(replace.hidden ? 'suggestion' : 'removeSuggestion');
        done.disabled = !valid(note);
        update();
      });
      toggle.className = 'toggle-suggestion';
      input.oninput = replace.oninput = () => {
        note.text = input.value;
        if (!replace.hidden) note.suggestion = replace.value;
        done.disabled = !valid(note);
        update();
      };
      input.onkeydown = replace.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'Escape') endEdit(true);
        else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) done.click();
        else return;
        event.preventDefault();
      };
      actions.append(toggle,button('discardEdit',() => endEdit(true)),done);
      panel.append(input,replace,actions);
    } else {
      if (!inSummary) heading.append(button('editComment',() => edit(note)));
      heading.append(button('deleteComment',() => remove(note)));
      const text = document.createElement('p');
      text.textContent = note.text.trim();
      if (text.textContent) panel.append(text);
      if (note.suggestion !== undefined) {
        const replacement = document.createElement('pre');
        replacement.className = 'suggestion';
        replacement.textContent = note.suggestion || t('deleteLines');
        panel.append(replacement);
      }
    }
    return panel;
  }

  function here(note) {
    return active.kind!=='context' && note.file === (sinceReview ? active.original : active.index)
      && (!sinceReview || note.side==='new');
  }
  function revealNotes(file) {
    if (!document.body.dataset.live || !fold) return;
    for (const note of notes) {
      if (!here(note)) continue;
      let pos = end(note)-1;
      if (note.side==='new') {
        for (const [x,n,y,m] of file.changes) {
          if (y>=end(note)) break;
          if (end(note)<=y+m) { pos = -1; break; }
          pos += n-m;
        }
      }
      if (pos>=0) expose(file,Math.max(0,pos-3),pos+4);
    }
  }
  function draw(root = doc) {
    root.querySelectorAll('.line-note').forEach(el => el.remove());
    root.querySelectorAll('.in-range').forEach(el=>el.classList.remove('in-range'));
    if (!document.body.dataset.live || !notes.length || active.kind==='context') return;
    const rows = {old:new Map(),new:new Map()};
    for (const row of root.querySelectorAll('.row')) {
      for (const side of ['old','new']) {
        if (row.dataset[side]) rows[side].set(Number(row.dataset[side]),row);
      }
    }
    for (const note of notes) {
      if (!here(note)) continue;
      if (note.end_line) {
        for (const [line,row] of rows[note.side]) {
          if (line>=note.line && line<=end(note)) row.querySelector('[data-side="'+note.side+'"]')?.classList.add('in-range');
        }
      }
      const row = rows[note.side].get(end(note));
      if (!row) continue;
      let block = row.nextElementSibling;
      if (!block?.classList.contains('line-note')) {
        block = document.createElement('div');
        block.className = 'line-note';
        block.classList.toggle('grid',row.classList.contains('grid'));
        row.after(block);
      }
      const panel = card(note,false);
      panel.classList.add(note.side);
      block.append(panel);
    }
  }

  doc.addEventListener('mousedown',event=>{
    if (event.shiftKey && event.target.closest('button.ln')) event.preventDefault();
  });
  doc.addEventListener('click', event => {
    const gutter = event.target.closest('button.ln[data-side]');
    if (!gutter || !document.body.dataset.live) return;
    const side = gutter.dataset.side;
    const line = Number(gutter.closest('.row').dataset[side]);
    if (event.shiftKey && editing && here(editing) && editing.side===side) {
      editing.line = Math.min(anchor,line);
      editing.end_line = line===anchor ? undefined : Math.max(anchor,line);
      edit(editing);
      update();
      return;
    }
    edit({file:sinceReview ? active.original : active.index,side,line,text:''});
  });
  function summary() {
    $('reviewScope').hidden = !sinceReview && !ignoreSpace && visible.length===snapshot.files.length;
    $('pending').replaceChildren(...pending().map(note => card(note,true)));
    update(false);
  }
  submit.onclick = () => {
    endEdit();
    summary();
    dialog.showModal();
  };
  $('dismissResponse').onclick = () => dialog.close();
  general.oninput = () => update();
  $('send').onclick = () => {
    const comments = pending().map(note=>comment(note,true));
    const text = general.value.trim();
    const payload = {decision:comments.length || text ? 'changes_requested' : 'approved',comments};
    if (text) payload.general_comment = text;
    if (new Blob([JSON.stringify(payload)]).size > 1024*1024) {
      $('decisionHint').textContent = t('tooMuchFeedback');
      return;
    }
    decide(payload);
  };
  $('cancelReview').onclick = () => {
    if ((!pending().length && !general.value.trim()) || confirm(t('discardReview'))) decide({decision:'cancelled'});
  };

  async function decide(payload) {
    const buttons = $('review').querySelectorAll('button');
    buttons.forEach(button => button.disabled = true);
    $('send').disabled = $('cancelReview').disabled = true;
    if (waiting) {
      dialog.oncancel = event => event.preventDefault();
      dialog.inert = true;
    }
    let result = 'disconnected';
    try {
      await saving;
      const reply = await postReview(payload);
      if (reply.ok) {
        result = payload.decision;
        if (waiting) {
          try { sessionStorage.removeItem(key); } catch {}
        }
      } else if (reply.status === 409) result = 'stale';
    } catch {}
    if (result === 'disconnected' && waiting) {
      // Keep the draft accessible if the agent or local server went away.
      dialog.inert = false;
      dialog.oncancel = null;
      buttons.forEach(button => button.disabled = false);
      $('send').disabled = $('cancelReview').disabled = false;
      $('decisionHint').textContent = t(result);
      return;
    }
    if (result === 'stale' && payload.general_comment) {
      // The server stopped. Leave the unsent draft visible for copying.
      dialog.inert = false;
      dialog.oncancel = null;
      general.readOnly = true;
      $('pending').querySelectorAll('button').forEach(button => button.disabled = true);
      $('send').hidden = $('cancelReview').hidden = true;
      $('decisionHint').textContent = t('staleDraft');
    } else {
      dialog.close();
    }
    finished = true;
    delete document.body.dataset.live;
    // Keep the highlighted source and scroll position when the server exits.
    for (const block of doc.querySelectorAll('.line-note')) block.remove();
    for (const button of doc.querySelectorAll('button.ln')) {
      const label = document.createElement('span');
      label.className = 'ln';
      label.textContent = button.textContent;
      button.replaceWith(label);
    }
    if (!sinceReview) $('round').hidden = true;
    buttons.forEach(button => button.hidden = true);
    const output = $('outcome');
    output.dataset.msg = result;
    output.textContent = t(result);
    output.title = output.textContent;
    output.hidden = false;
    if (result === 'disconnected' || result === 'stale') output.className = 'minus';
    if (waiting) {
      messages.hint = originalHint;
      document.querySelector('.keys').textContent = t('hint');
    }
  }
  update(false);
  if (pending().length || general.value.trim()) notifyDefinition('restored');
  return {gutter,draw,revealNotes,persist,endEdit,translate:()=>update(false)};
}
