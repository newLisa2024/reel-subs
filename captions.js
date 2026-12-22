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
