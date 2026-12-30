function postReview(payload) {
  return fetch(location.href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
}

function initReview() {
  Object.assign(messages, {
    submitReview: ['Submit review', 'Отправить ревью'],
    approve: ['Approve', 'Одобрить'], requestChanges: ['Request changes', 'Запросить правки'],
    sendComment: ['Send comment', 'Отправить комментарий'],
    addComment: ['Comment on line', 'Комментарий к строке'],
    lineComments: ['Line comments', 'Комментарии к строкам'],
    generalComment: ['General comment (optional)', 'Общий комментарий (необязательно)'],
    writeComment: ['Leave a comment for the agent…', 'Оставьте комментарий для агента…'],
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
  if (!waiting) return null;

  const originalHint = messages.hint;
  messages.hint = ['Click a line number to comment · F7 next change',
    'Нажмите на номер строки для комментария · F7 следующее изменение'];

  // Each private review URL has its own draft in this browser tab.
  const key = 'trench:' + location.pathname;
  let notes = [], editing = null, previous = '';
  try {
    const draft = JSON.parse(sessionStorage.getItem(key));
    if (draft) {
      notes = draft.notes;
      general.value = draft.general;
    }
  } catch {}
  const path = note => sidePath(files[note.file],note.side === 'old');
  const position = note => t(note.side === 'old' ? 'before' : 'after') + ' · ' + note.line;
  const pending = () => notes.filter(note => note.text.trim());
  function update() {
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
    try {
      if (count) sessionStorage.setItem(key,JSON.stringify({notes:lines,general:general.value}));
      else sessionStorage.removeItem(key);
    } catch {}
  }

  function gutter(line,side) {
    const label = t('addComment') + ' ' + line + ' · ' + t(side === 'old' ? 'before' : 'after');
    return '<button class="ln" data-side="'+side+'" title="'+label+'" aria-label="'+label+'">'+line+'</button>';
  }
  function button(label, action) {
    const el = document.createElement('button');
    el.textContent = t(label);
    el.onclick = action;
    return el;
  }
  function edit(note) {
    if (editing) endEdit();
    if (!notes.includes(note)) notes.push(note);
    editing = note;
    previous = note.text;
    draw();
    const input = doc.querySelector('.line-note textarea');
    input.focus({preventScroll:true});
    input.closest('.line-note').scrollIntoView({block:'nearest'});
  }
  function endEdit(discard = false) {
    if (!editing) return;
    if (discard || !editing.text.trim()) editing.text = previous;
    if (!editing.text.trim()) notes.splice(notes.indexOf(editing),1);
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
        choose(files[note.file],{old:note.side === 'old',line:note.line});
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
      done.disabled = !note.text.trim();
      input.oninput = () => {
        note.text = input.value;
        done.disabled = !note.text.trim();
        update();
      };
      input.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'Escape') endEdit(true);
        else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) done.click();
        else return;
        event.preventDefault();
      };
      actions.append(button('discardEdit',() => endEdit(true)),done);
      panel.append(input,actions);
    } else {
      if (!inSummary) heading.append(button('editComment',() => edit(note)));
      heading.append(button('deleteComment',() => remove(note)));
      const text = document.createElement('p');
      text.textContent = note.text.trim();
      panel.append(text);
    }
    return panel;
  }

  function draw() {
    doc.querySelectorAll('.line-note').forEach(el => el.remove());
    if (!document.body.dataset.live || active.kind === 'context') return;
    for (const note of notes) {
      if (note.file !== active.index) continue;
      const row = doc.querySelector('.row[data-'+note.side+'="'+note.line+'"]');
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

  doc.addEventListener('click', event => {
    const gutter = event.target.closest('button.ln[data-side]');
    if (!gutter || !document.body.dataset.live) return;
    const side = gutter.dataset.side;
    edit({file:active.index,side,line:Number(gutter.closest('.row').dataset[side]),text:''});
  });
  function summary() {
    $('pending').replaceChildren(...pending().map(note => card(note,true)));
    update();
  }
  submit.onclick = () => {
    endEdit();
    summary();
    dialog.showModal();
  };
  $('dismissResponse').onclick = () => dialog.close();
  general.oninput = update;
  $('send').onclick = () => {
    const comments = pending().map(note => ({
      path:path(note),side:note.side,line:note.line,text:note.text.trim()
    }));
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
    delete document.body.dataset.live;
    if (!view.hidden) render();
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
  update();
  return {gutter,draw};
}
