// Логика субтитров: группировка слов, раскладка и рисование на canvas.
// Один и тот же код рисует предпросмотр и кадры готового ролика.

export const FONTS = {
  montserrat: { label: 'Montserrat', css: '800 {px}px "Montserrat"' },
  rubik: { label: 'Rubik', css: '700 {px}px "Rubik"' },
  unbounded: { label: 'Unbounded', css: '700 {px}px "Unbounded"' },
  russo: { label: 'Russo One', css: '400 {px}px "Russo One"' },
  onest: { label: 'Onest', css: '700 {px}px "Onest"' },
};

export const PRESETS = {
  outline: { label: 'Контур', mode: 'outline', font: 'montserrat', color: '#ffffff', accent: '#ffe14d', upper: true },
  marker: { label: 'Маркер', mode: 'marker', font: 'rubik', color: '#ffffff', accent: '#b8ff3c', upper: true },
  box: { label: 'Плашка', mode: 'box', font: 'onest', color: '#ffffff', accent: '#7fd4ff', upper: false },
  glow: { label: 'Свечение', mode: 'glow', font: 'unbounded', color: '#ffffff', accent: '#ff5fd2', upper: true },
  karaoke: { label: 'Караоке', mode: 'karaoke', font: 'russo', color: '#ffffff', accent: '#ffb347', upper: true },
};

export const DEFAULT_STYLE = {
  preset: 'outline', ...PRESETS.outline,
  size: 0.05,       // доля высоты кадра
  y: 0.72,          // центр субтитра по вертикали, 0 = верх
  maxWords: 3,
  stripPunct: true,
  anim: true,
};

const PUNCT_RE = /[.,!?;:…«»"“”„()[\]—–]+/g;

export function displayText(text, style) {
  let s = text;
  if (style.stripPunct) s = s.replace(PUNCT_RE, '').replace(/^-+|-+$/g, '');
  if (style.upper) s = s.toUpperCase();
  return s.trim();
}

/** Делит список слов на короткие субтитры. */
export function groupWords(words, { maxWords = 3, maxChars = 22, gap = 0.6 } = {}) {
  const caps = [];
  let cur = [];
  const flush = () => { if (cur.length) { caps.push(makeCaption(cur)); cur = []; } };
  for (const w of words) {
    if (!w.text.trim()) continue;
    if (cur.length) {
      const prev = cur[cur.length - 1];
      const chars = cur.reduce((n, x) => n + x.text.length + 1, 0) + w.text.length;
      const sentenceEnd = /[.!?…]$/.test(prev.text);
      if (cur.length >= maxWords || chars > maxChars || w.start - prev.end > gap || sentenceEnd) flush();
    }
    cur.push({ text: w.text.trim(), start: w.start, end: w.end });
  }
  flush();
  return fixTimes(caps);
}

function makeCaption(words) {
  return { start: words[0].start, end: words[words.length - 1].end, words: words.slice() };
}

/** Субтитр висит чуть дольше последнего слова, но не залезает на следующий. */
export function fixTimes(caps) {
  for (let i = 0; i < caps.length; i++) {
    const c = caps[i];
    c.start = c.words[0].start;
    const lastEnd = c.words[c.words.length - 1].end;
    const next = caps[i + 1];
    c.end = next ? Math.min(lastEnd + 0.25, Math.max(lastEnd, next.words[0].start)) : lastEnd + 0.25;
    if (c.end - c.start < 0.2) c.end = c.start + 0.2;
  }
  return caps;
}

/** Меняет текст субтитра, сохраняя тайминг слов, насколько это возможно. */
export function setCaptionText(cap, text) {
  const parts = text.split(/\s+/).filter(Boolean);
  if (!parts.length) { cap.words = [{ text: '', start: cap.start, end: cap.end }]; return; }
  if (parts.length === cap.words.length) {
    parts.forEach((p, i) => { cap.words[i].text = p; });
    return;
  }
  const s = cap.words[0].start;
  const e = cap.words[cap.words.length - 1].end;
  const total = parts.reduce((n, p) => n + p.length + 1, 0);
  let t = s;
  cap.words = parts.map((p) => {
    const d = (e - s) * (p.length + 1) / total;
    const w = { text: p, start: t, end: t + d };
    t += d;
    return w;
  });
}

export function findCaption(caps, t) {
  let lo = 0, hi = caps.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = caps[mid];
    if (t < c.start) hi = mid - 1;
    else if (t >= c.end) lo = mid + 1;
    else return c;
  }
  return null;
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fontString(style, px) {
  const f = FONTS[style.font] || FONTS.montserrat;
  return f.css.replace('{px}', String(Math.round(px))) + ', "Arial Black", Arial, sans-serif';
}

/**
 * Рисует субтитр для момента времени t. Ничего не делает, если в этот момент текста нет.
 * ctx может быть обычным или Offscreen-контекстом.
 */
export function drawCaption(ctx, W, H, t, caps, style) {
  const cap = findCaption(caps, t);
  if (!cap) return false;
  const items = cap.words
    .map((w) => ({ w, text: displayText(w.text, style) }))
    .filter((it) => it.text);
  if (!items.length) return false;

  const unit = Math.min(H, W * 16 / 9);
  let px = style.size * unit;
  const maxW = W * 0.86;

  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  // Раскладка по строкам; слишком длинное слово уменьшает кегль.
  let lines, space;
  for (let attempt = 0; attempt < 4; attempt++) {
    ctx.font = fontString(style, px);
    space = px * 0.3;
    let widest = 0;
    for (const it of items) { it.width = ctx.measureText(it.text).width; widest = Math.max(widest, it.width); }
    if (widest > maxW) { px *= maxW / widest * 0.98; continue; }
    lines = [];
    let line = { items: [], width: 0 };
    for (const it of items) {
      const add = (line.items.length ? space : 0) + it.width;
      if (line.items.length && line.width + add > maxW) { lines.push(line); line = { items: [], width: 0 }; }
      line.width += (line.items.length ? space : 0) + it.width;
      line.items.push(it);
    }
    lines.push(line);
    break;
  }
  if (!lines) { ctx.restore(); return false; }

  const lineH = px * 1.22;
  const blockH = lineH * lines.length;
  const blockW = Math.max(...lines.map((l) => l.width));
  let cy = style.y * H;
  cy = Math.max(blockH / 2 + px * 0.4, Math.min(H - blockH / 2 - px * 0.4, cy));
  const cx = W / 2;

  // Появление: лёгкое увеличение за первые 0,12 с.
  if (style.anim) {
    const k = Math.min(1, Math.max(0, (t - cap.start) / 0.12));
    const ease = 1 - (1 - k) * (1 - k);
    const sc = 0.86 + 0.14 * ease;
    ctx.translate(cx, cy);
    ctx.scale(sc, sc);
    ctx.translate(-cx, -cy);
    ctx.globalAlpha = 0.35 + 0.65 * ease;
  }

  // Какое слово звучит сейчас.
  let active = null;
  for (const it of items) if (t >= it.w.start) active = it;

  const mode = style.mode;
  if (mode === 'box') {
    const padX = px * 0.5, padY = px * 0.28;
    ctx.fillStyle = 'rgba(12,12,16,0.78)';
    roundRect(ctx, cx - blockW / 2 - padX, cy - blockH / 2 - padY, blockW + padX * 2, blockH + padY * 2, px * 0.32);
    ctx.fill();
  }

  const baseAlpha = ctx.globalAlpha;
  lines.forEach((line, li) => {
    let x = cx - line.width / 2;
    const baseline = cy - blockH / 2 + lineH * li + lineH * 0.5 + px * 0.35;
    for (const it of line.items) {
      const isActive = it === active;
      const spoken = t >= it.w.start;
      ctx.globalAlpha = baseAlpha;
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      if (mode === 'marker' && isActive) {
        const padX = px * 0.2, top = baseline - px * 0.92, h = px * 1.16;
        ctx.fillStyle = style.accent;
        roundRect(ctx, x - padX, top, it.width + padX * 2, h, px * 0.2);
        ctx.fill();
        ctx.fillStyle = '#101014';
        ctx.fillText(it.text, x, baseline);
      } else if (mode === 'glow') {
        ctx.shadowColor = style.accent;
        ctx.shadowBlur = px * 0.45;
        ctx.fillStyle = isActive ? style.accent : style.color;
        ctx.fillText(it.text, x, baseline);
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = px * 0.12;
        ctx.shadowOffsetY = px * 0.04;
        ctx.fillText(it.text, x, baseline);
      } else if (mode === 'box') {
        ctx.fillStyle = isActive ? style.accent : style.color;
        ctx.fillText(it.text, x, baseline);
      } else {
        // outline, karaoke и неактивные слова маркера
        ctx.strokeStyle = '#0b0b0e';
        ctx.lineWidth = px * 0.2;
        ctx.strokeText(it.text, x, baseline);
        if (mode === 'karaoke') {
          ctx.fillStyle = spoken ? style.accent : style.color;
          if (!spoken) ctx.globalAlpha = baseAlpha * 0.75;
        } else if (mode === 'outline') {
          ctx.fillStyle = isActive ? style.accent : style.color;
        } else {
          ctx.fillStyle = style.color;
        }
        ctx.fillText(it.text, x, baseline);
      }
      x += it.width + space;
    }
  });
  ctx.restore();
  return true;
}

function srtTime(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

export function toSRT(caps) {
  return caps
    .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.words.map((w) => w.text).join(' ')}\n`)
    .join('\n');
}

/** Ищет тихие места, чтобы резать длинную запись на куски до 28 секунд не посреди слова. */
export function splitAtSilence(audio, sr = 16000, maxLen = 28, minLen = 16) {
  const segs = [];
  const total = audio.length;
  let pos = 0;
  const win = Math.round(sr * 0.2);
  while (total - pos > maxLen * sr) {
    const from = pos + minLen * sr;
    const to = pos + maxLen * sr;
    let best = to, bestE = Infinity;
    for (let i = from; i + win <= to; i += win >> 1) {
      let e = 0;
      for (let j = i; j < i + win; j += 4) e += audio[j] * audio[j];
      if (e < bestE) { bestE = e; best = i + (win >> 1); }
    }
    segs.push([pos, best]);
    pos = best;
  }
  if (total - pos > sr * 0.3 || !segs.length) segs.push([pos, total]);
  return segs;
}

// ---------- Старые субтитры, вшитые в ролик ----------

export const DEFAULT_COVER = { mode: 'off', top: 0.62, h: 0.12, w: 0.9, level: 0.5 };

export function coverRect(W, H, c) {
  const w = Math.round(W * c.w);
  const x = Math.round((W - w) / 2);
  const y = Math.min(H - 4, Math.round(H * c.top));
  const h = Math.min(Math.round(H * c.h), H - y);
  return { x, y, w, h };
}

let tmpCanvas = null;
function getTmp(w, h) {
  if (!tmpCanvas) tmpCanvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
  if (tmpCanvas.width !== w || tmpCanvas.height !== h) { tmpCanvas.width = w; tmpCanvas.height = h; }
  return tmpCanvas;
}

/**
 * Убирает старые субтитры в выбранной области кадра. В ctx уже должен быть нарисован кадр.
 * erase: находит светлые буквы и закрашивает их цветом соседних точек;
 * blur: размывает область; box: закрывает тёмной плашкой.
 */
export function applyCover(ctx, W, H, c) {
  if (!c || c.mode === 'off') return;
  const { x, y, w, h } = coverRect(W, H, c);
  if (w < 8 || h < 8) return;
  if (c.mode === 'box') {
    ctx.save();
    ctx.fillStyle = '#101014';
    roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.2);
    ctx.fill();
    ctx.restore();
  } else if (c.mode === 'blur') {
    const sw = Math.max(2, Math.round(w / 40)), sh = Math.max(2, Math.round(h / 40));
    const tmp = getTmp(sw, sh);
    const t = tmp.getContext('2d');
    t.imageSmoothingEnabled = true;
    t.drawImage(ctx.canvas, x, y, w, h, 0, 0, sw, sh);
    ctx.save();
    roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.2);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tmp, 0, 0, sw, sh, x, y, w, h);
    ctx.restore();
  } else if (c.mode === 'erase') {
    const img = ctx.getImageData(x, y, w, h);
    eraseText(img.data, w, h, c.level, Math.max(2, Math.round(W * 0.006)));
    ctx.putImageData(img, x, y);
  }
}

let buf = null;
function buffers(n) {
  if (!buf || buf.n !== n) {
    buf = { n, mask: new Uint8Array(n), m2: new Uint8Array(n), L: new Int32Array(n), R: new Int32Array(n), U: new Int32Array(n), D: new Int32Array(n), copy: new Uint8ClampedArray(n * 4) };
  }
  return buf;
}

/** Закрашивает светлый текст в области. d: RGBA, level 0..1: насколько смело считать точку буквой. */
export function eraseText(d, w, h, level = 0.5, rad = 4) {
  const n = w * h;
  const { mask, m2, L, R, U, D, copy } = buffers(n);
  const thr = 235 - level * 110;
  const spread = 50 + level * 50;
  let any = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p], g = d[p + 1], b = d[p + 2];
    const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const on = mn >= thr && mx - mn < spread ? 1 : 0;
    mask[i] = on;
    any |= on;
  }
  if (!any) return;

  // Расширяем маску, чтобы захватить тень и обводку букв.
  for (let yy = 0; yy < h; yy++) {
    const row = yy * w;
    let last = -1e9;
    for (let xx = 0; xx < w; xx++) { if (mask[row + xx]) last = xx; m2[row + xx] = xx - last <= rad ? 1 : 0; }
    last = 1e9;
    for (let xx = w - 1; xx >= 0; xx--) { if (mask[row + xx]) last = xx; if (last - xx <= rad) m2[row + xx] = 1; }
  }
  for (let xx = 0; xx < w; xx++) {
    let last = -1e9;
    for (let yy = 0; yy < h; yy++) { const i = yy * w + xx; if (m2[i]) last = yy; mask[i] = yy - last <= rad ? 1 : 0; }
    last = 1e9;
    for (let yy = h - 1; yy >= 0; yy--) { const i = yy * w + xx; if (m2[i]) last = yy; if (last - yy <= rad) mask[i] = 1; }
  }

  // Для каждой точки буквы ищем ближайшие чистые точки слева, справа, сверху и снизу.
  for (let yy = 0; yy < h; yy++) {
    const row = yy * w;
    let last = -1;
    for (let xx = 0; xx < w; xx++) { const i = row + xx; if (!mask[i]) last = i; L[i] = last; }
    last = -1;
    for (let xx = w - 1; xx >= 0; xx--) { const i = row + xx; if (!mask[i]) last = i; R[i] = last; }
  }
  for (let xx = 0; xx < w; xx++) {
    let last = -1;
    for (let yy = 0; yy < h; yy++) { const i = yy * w + xx; if (!mask[i]) last = i; U[i] = last; }
    last = -1;
    for (let yy = h - 1; yy >= 0; yy--) { const i = yy * w + xx; if (!mask[i]) last = i; D[i] = last; }
  }
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    let r = 0, g = 0, b = 0, ws = 0;
    const l = L[i], rr = R[i], u = U[i], dn = D[i];
    if (l >= 0) { const k = 1 / (i - l); r += d[l * 4] * k; g += d[l * 4 + 1] * k; b += d[l * 4 + 2] * k; ws += k; }
    if (rr >= 0) { const k = 1 / (rr - i); r += d[rr * 4] * k; g += d[rr * 4 + 1] * k; b += d[rr * 4 + 2] * k; ws += k; }
    if (u >= 0) { const k = w / (i - u); r += d[u * 4] * k; g += d[u * 4 + 1] * k; b += d[u * 4 + 2] * k; ws += k; }
    if (dn >= 0) { const k = w / (dn - i); r += d[dn * 4] * k; g += d[dn * 4 + 1] * k; b += d[dn * 4 + 2] * k; ws += k; }
    if (ws > 0) { const p = i * 4; copy[p] = r / ws; copy[p + 1] = g / ws; copy[p + 2] = b / ws; }
  }
  for (let i = 0; i < n; i++) if (mask[i]) { const p = i * 4; d[p] = copy[p]; d[p + 1] = copy[p + 1]; d[p + 2] = copy[p + 2]; }

  // Сглаживаем закрашенные места, чтобы не было полос.
  copy.set(d.subarray(0, n * 4));
  const br = Math.max(1, rad >> 1);
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const i = yy * w + xx;
      if (!mask[i]) continue;
      let r = 0, g = 0, b = 0, c = 0;
      const y0 = yy - br < 0 ? 0 : yy - br, y1 = yy + br >= h ? h - 1 : yy + br;
      const x0 = xx - br < 0 ? 0 : xx - br, x1 = xx + br >= w ? w - 1 : xx + br;
      for (let y2 = y0; y2 <= y1; y2++) for (let x2 = x0; x2 <= x1; x2++) { const p = (y2 * w + x2) * 4; r += copy[p]; g += copy[p + 1]; b += copy[p + 2]; c++; }
      const p = i * 4;
      d[p] = r / c; d[p + 1] = g / c; d[p + 2] = b / c;
    }
  }
}
