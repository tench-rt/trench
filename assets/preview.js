const previewMessages = {
  code: ['Code', 'Код'], page: ['Page', 'Страница'], image: ['Image', 'Картинка'], font: ['Font', 'Шрифт'],
  before: ['Before', 'Было'], after: ['After', 'Стало'], swipe: ['Slider', 'Шторка'], pixels: ['Difference', 'Разница'],
  fit: ['Fit', 'Вписать'], zoomIn: ['Zoom in', 'Увеличить'], zoomOut: ['Zoom out', 'Уменьшить'],
  slide: ['Drag to compare', 'Потяните для сравнения'], different: ['pixels changed', 'пикселей изменено'],
  tooLarge: ['Pixel comparison is limited to 16 MP', 'Попиксельное сравнение доступно до 16 Мп'],
  sample: ['Try your own text', 'Введите свой текст'], specimenSize: ['Sample size', 'Размер образца'],
  noPreview: ['Cannot display this file', 'Не удалось отобразить файл'],
  staticPage: ['Static preview · Scripts and network access disabled · Resources from this diff only',
    'Статичная страница · Скрипты и сеть отключены · Ресурсы только из этого сравнения']
};

function setupPreview(f) {
  f.preview = f.media?.kind || (!f.note && ['html', 'htm'].includes(f.type.ext) ? 'page' : null);
  if (!f.preview) return;
  f.source = f.preview === 'page';
  const [left, right] = f.media?.sides || [f.kind !== 'A', f.kind !== 'D'];
  f.paired = !!(left && right);
  f.compare = !right ? 'before' : !left ? 'after' : !small() ? 'split' : f.preview === 'image' ? 'swipe' : 'after';
  f.zoom = 0;
  f.ratio = 50;
}

function assetSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / 1048576).toFixed(2) + ' MiB';
}

function optionsBar(bar, options, selected, change) {
  bar.innerHTML = options.map(key =>
    `<button data-mode="${key}" aria-pressed="${key === selected}">${t(key)}</button>`).join('');
  bar.onclick = event => {
    const mode = event.target.dataset.mode;
    if (mode && mode !== selected) change(mode);
  };
}

let resizePreview;
const previewFonts = [];

function renderPreview(f) {
  resizePreview?.disconnect();
  for (const face of previewFonts.splice(0)) document.fonts.delete(face);
  const area = $('preview'), controls = $('previewControls'), toggle = $('presentation');
  const show = !!f.preview && !f.source;
  area.replaceChildren();
  controls.replaceChildren();
  area.hidden = controls.hidden = !show;
  for (const el of [view, $('textControls'), $('stats'), $('wrap'), $('fold'),
    document.querySelector('.zoom'), document.querySelector('.keys')]) el.hidden = show;
  toggle.hidden = !!f.note || !(f.preview === 'page' || f.type.ext === 'svg' && f.media);
  if (!toggle.hidden) {
    optionsBar(toggle, ['code', f.preview], show ? f.preview : 'code', mode => {
      f.source = mode === 'code';
      choose(f);
    });
  }
  if (!show) return false;
  doc.replaceChildren();
  $('language').textContent = f.type.ext.toUpperCase();
  if (f.paired) {
    const group = document.createElement('div');
    group.className = 'switch';
    controls.append(group);
    const modes = f.preview === 'image' ? ['split', 'swipe', 'pixels'] : ['before', 'split', 'after'];
    optionsBar(group, modes, f.compare, mode => { f.compare = mode; render(); });
  }
  const sides = f.compare === 'before' ? [0] : f.compare === 'after' ? [1] : [0, 1];
  const panes = document.createElement('div');
  panes.className = 'panes' + (f.compare === 'split' ? ' grid' : '');
  area.append(panes);
  if (f.preview === 'image') {
    showImages(f, sides, panes, controls).catch(() => { panes.textContent = t('noPreview'); });
  } else if (f.preview === 'font') {
    showFonts(f, sides, panes);
  } else {
    $('status').textContent = t('staticPage');
    for (const side of sides) {
      const frame = document.createElement('iframe');
      frame.title = f.name + ' · ' + t(side ? 'after' : 'before');
      frame.setAttribute('sandbox', '');
      frame.referrerPolicy = 'no-referrer';
      frame.srcdoc = staticPage(f, side);
      panes.append(frame);
    }
  }
  return true;
}

function imageDiff(images, width, height, caption) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  const [a, b] = images.map(img => {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, width, height);
  });
  const x = a.data, y = b.data;
  let changed = 0;
  for (let i = 0; i < x.length; i += 4) {
    if (x[i] !== y[i] || x[i+1] !== y[i+1] || x[i+2] !== y[i+2] || x[i+3] !== y[i+3]) {
      changed++;
      y[i] = 255; y[i+1] = 102; y[i+2] = 142; y[i+3] = 255;
    } else {
      y[i] = y[i+1] = y[i+2] = (x[i] + x[i+1] + x[i+2]) / 5;
    }
  }
  ctx.putImageData(b, 0, 0);
  caption.textContent = `${changed.toLocaleString(document.documentElement.lang)} ${t('different')} · ${(changed * 100 / (width * height)).toFixed(2)}%`;
  return canvas;
}

async function showImages(f, sides, panes, controls) {
  const assets = sides.map(side => f.media.sides[side]);
  const images = assets.map(asset => {
    const img = new Image();
    img.alt = f.name;
    img.src = asset.url;
    return img;
  });
  const decoded = await Promise.allSettled(images.map(img => img.decode()));
  if (!panes.isConnected) return;
  const split = f.compare === 'split';
  const w = Math.max(...images.map(img => img.naturalWidth)), h = Math.max(...images.map(img => img.naturalHeight));
  const labels = images.map((img, i) => `${img.naturalWidth} × ${img.naturalHeight} px   ·   ${assetSize(assets[i].size)}`);
  const failed = decoded.some(item => item.status === 'rejected');
  if (failed || !w || !h) {
    images.forEach((img, i) => {
      const pane = document.createElement('div');
      pane.className = 'stage';
      if (decoded[i].status === 'rejected') pane.textContent = t('noPreview');
      else pane.append(img);
      panes.append(pane);
    });
    if (images.length === 2) panes.classList.add('grid');
    return;
  }
  if (f.compare === 'pixels' && w * h > 16_000_000) {
    panes.textContent = t('tooLarge');
    return;
  }
  const stages = [], boards = [];
  for (let i = 0; i < (split ? 2 : 1); i++) {
    const pane = document.createElement('div');
    pane.className = 'picture';
    pane.innerHTML = '<div class="stage" tabindex="0"><div class="board"></div></div><div class="caption"></div>';
    const stage = pane.firstChild, board = stage.firstChild, caption = pane.lastChild;
    stages.push(stage);
    boards.push(board);
    panes.append(pane);
    caption.textContent = split ? labels[i] : [...new Set(labels)].join('   →   ');
    if (f.compare === 'pixels') {
      board.append(imageDiff(images, w, h, caption));
      continue;
    }
    const add = img => {
      img.style.width = (img.naturalWidth / w * 100) + '%';
      img.style.height = (img.naturalHeight / h * 100) + '%';
      // Clip against the shared canvas even if the image dimensions changed.
      const layer = document.createElement('div');
      layer.className = 'layer';
      layer.append(img);
      board.append(layer);
    };
    if (f.compare !== 'swipe') {
      add(images[i]);
      continue;
    }
    add(images[1]);
    add(images[0]);
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.value = f.ratio;
    annotate(slider, t('slide'));
    board.append(slider);
    board.classList.add('swipe');
    slider.oninput = () => {
      f.ratio = slider.valueAsNumber;
      board.style.setProperty('--pos', f.ratio + '%');
    };
    slider.oninput();
  }
  if (split) {
    stages.forEach((stage, i) => {
      stage.onscroll = () => stages[1-i].scrollTo(stage.scrollLeft, stage.scrollTop);
    });
  }
  const zoom = document.createElement('div');
  zoom.className = 'imageZoom';
  zoom.innerHTML = `<button title="${t('zoomOut')}">−</button><button>100%</button><button title="${t('zoomIn')}">+</button><button>${t('fit')}</button>`;
  controls.append(zoom);
  const [minus, size, plus, fit] = zoom.children;
  let scale;
  function adjust() {
    const stage = stages[0];
    scale = f.zoom || Math.min(1, Math.max(1, stage.clientWidth - 40) / w, Math.max(1, stage.clientHeight - 40) / h);
    size.textContent = Math.round(scale * 100) + '%';
    minus.disabled = scale <= 0.01;
    plus.disabled = scale >= 16;
    fit.setAttribute('aria-pressed', String(!f.zoom));
    for (const board of boards) {
      board.style.width = w * scale + 'px';
      board.style.height = h * scale + 'px';
      board.classList.toggle('magnified', scale >= 2);
    }
  }
  minus.onclick = () => { f.zoom = Math.max(.01, scale / 1.5); adjust(); };
  plus.onclick = () => { f.zoom = Math.min(16, scale * 1.5); adjust(); };
  size.onclick = () => { f.zoom = 1; adjust(); };
  fit.onclick = () => { f.zoom = 0; adjust(); };
  adjust();
  resizePreview = new ResizeObserver(adjust);
  resizePreview.observe(stages[0]);
}

let specimenText = '', specimenSize = 24;

function showFonts(f, sides, panes) {
  panes.classList.add('samples');
  const toolbar = document.createElement('div');
  toolbar.className = 'specimenTools';
  toolbar.innerHTML = `<input type="text" spellcheck="false" aria-label="${t('sample')}" placeholder="${t('sample')}">
    <input type="range" min="12" max="96" aria-label="${t('specimenSize')}"><output></output>`;
  panes.before(toolbar);
  const [sample, size, number] = toolbar.children;
  sample.value = specimenText;
  size.value = specimenSize;
  size.oninput = () => {
    specimenSize = size.valueAsNumber;
    panes.style.setProperty('--specimenSize', specimenSize + 'px');
    number.textContent = specimenSize + ' px';
  };
  sample.oninput = () => {
    specimenText = sample.value;
    panes.classList.toggle('customText', !!specimenText);
    panes.querySelectorAll('.sample').forEach(node => {
      node.textContent = specimenText || 'Aa Бб 0123';
    });
  };
  sides.forEach(async side => {
    const asset = f.media.sides[side];
    const pane = document.createElement('div');
    pane.className = 'specimen';
    pane.innerHTML = `<div class="caption">${f.type.ext.toUpperCase()}   ·   ${assetSize(asset.size)}</div>
      <div class="sample"></div>
      <div>ABCDEFGHIJKLMNOPQRSTUVWXYZ<br>abcdefghijklmnopqrstuvwxyz</div>
      <div>АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ<br>абвгдеёжзийклмнопрстуфхцчшщъыьэюя</div>
      <div>0123456789 &amp; ! ? # @ % + − = / ( ) [ ] { } « »</div>`;
    panes.append(pane);
    try {
      const family = 'TrenchSample' + side;
      const face = await new FontFace(family, 'url("' + asset.url + '")').load();
      if (!pane.isConnected) return;
      previewFonts.push(face);
      document.fonts.add(face);
      pane.style.fontFamily = family + ', sans-serif';
    } catch {
      pane.textContent = t('noPreview');
    }
  });
  size.oninput();
  sample.oninput();
}

// Resolve only paths captured for this revision. Never ask the filesystem or network.
function staticPage(file, side) {
  const path = f => !side && f.from ? f.from : f.path;
  const source = f => (side ? f.after : f.before).join('\n');
  const entries = new Map(files.filter(f => f.kind !== (side ? 'D' : 'A')).map(f => [path(f), f]));
  function lookup(from, ref) {
    if (!ref || /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(ref.trim())) return;
    try {
      const base = 'https://trench.invalid/' + path(from).split('/').map(encodeURIComponent).join('/');
      const url = new URL(ref, base);
      if (url.origin === 'https://trench.invalid') return entries.get(decodeURIComponent(url.pathname.slice(1)));
    } catch { /* Invalid resource paths are omitted. */ }
  }
  function resource(from, ref) {
    if (/^data:(?:image|font)\//i.test(ref) || ref.startsWith('#')) return ref;
    return lookup(from, ref)?.media?.sides[side]?.url;
  }
  function css(from, text) {
    return text.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (_, dq, sq, plain) => {
      const url = resource(from, dq ?? sq ?? plain);
      return url ? 'url("' + url.replaceAll('"', '%22') + '")' : 'none';
    }).replace(/<\/style/gi, '<\\/style');
  }

  // Parse inertly, then give each version an opaque origin with no script privileges.
  const root = document.implementation.createHTMLDocument('').documentElement;
  root.innerHTML = source(file);
  root.querySelectorAll('script,base,meta,object,embed,iframe,frame,frameset,portal,audio,video,source,track,template,animate,set,animateTransform,animateMotion')
    .forEach(el => el.remove());
  for (const el of root.querySelectorAll('*')) {
    if (el.localName === 'link') {
      const sheet = lookup(file, el.getAttribute('href'));
      if (el.relList?.contains('stylesheet') && sheet?.type.ext === 'css' && !sheet.note) {
        const style = root.ownerDocument.createElement('style');
        style.textContent = css(sheet, source(sheet));
        style.media = el.media;
        el.replaceWith(style);
      } else el.remove();
      continue;
    }
    if (el.localName === 'style') el.textContent = css(file, el.textContent);
    for (const attr of Array.from(el.attributes)) {
      const key = attr.localName.toLowerCase();
      if (key === 'style') attr.value = css(file, attr.value);
      else if (['src','href'].includes(key)) {
        const url = ['img','image','use'].includes(el.localName) && resource(file, attr.value);
        if (url) attr.value = url;
        else el.removeAttributeNode(attr);
      } else if (key.startsWith('on') || ['srcset','srcdoc','action','formaction','ping','target','background','poster'].includes(key)) {
        el.removeAttributeNode(attr);
      }
    }
  }
  const policy = "default-src 'none'; script-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
  const head = root.querySelector('head') || root.insertBefore(root.ownerDocument.createElement('head'), root.firstChild);
  const meta = root.ownerDocument.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = policy;
  head.prepend(meta);
  return '<!doctype html>' + root.outerHTML;
}
