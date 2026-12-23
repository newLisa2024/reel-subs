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
export function drawCaption(ctx, W, H, t, caps, style, yAt = null) {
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
  let cy = (yAt ? yAt((cap.start + cap.end) / 2) : style.y) * H;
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

export const DEFAULT_COVER = { mode: 'off', level: 0.5, sel: 0, bands: [{ top: 0.62, h: 0.12, w: 0.9 }] };

export function cloneCover(c = DEFAULT_COVER) {
  return { mode: c.mode, level: c.level, sel: c.sel, bands: c.bands.map((b) => ({ ...b, spans: b.spans ? b.spans.map((x) => x.slice()) : undefined })) };
}

export function coverRect(W, H, band) {
  const w = Math.round(W * band.w);
  const x = Math.round((W - w) / 2);
  const y = Math.max(0, Math.min(H - 4, Math.round(H * band.top)));
  const h = Math.min(Math.round(H * band.h), H - y);
  return { x, y, w, h };
}

let tmpCanvas = null;
function getTmp(w, h) {
  if (!tmpCanvas) tmpCanvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
  if (tmpCanvas.width !== w || tmpCanvas.height !== h) { tmpCanvas.width = w; tmpCanvas.height = h; }
  return tmpCanvas;
}

/**
 * Убирает старые субтитры в выбранных областях кадра. В ctx уже должен быть нарисован кадр.
 * erase: находит светлые тонкие буквы и закрашивает их цветом соседних точек;
 * blur: размывает область; box: закрывает тёмной плашкой.
 */
export function applyCover(ctx, W, H, c, t = null) {
  if (!c || c.mode === 'off') return;
  for (const band of c.bands) {
    // У найденной автоматически области есть отрезки времени (в секундах), когда в ней идут субтитры.
    if (t != null && band.spans && !band.spans.some(([a, e]) => t >= a && t <= e)) continue;
    const { x, y, w, h } = coverRect(W, H, band);
    if (w < 8 || h < 8) continue;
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
      // Берём кадр с запасом сверху и снизу: буквы ищем только в рамке, а запас нужен,
      // чтобы закрасить подложку целиком и взять цвет фона вокруг неё.
      const m = Math.round(H * 0.03);
      const ya = Math.max(0, y - m), yb = Math.min(H, y + h + m);
      const img = ctx.getImageData(x, ya, w, yb - ya);
      eraseText(img.data, w, yb - ya, c.level, Math.max(2, Math.round(W * 0.006)), Math.max(2, Math.round(W * 0.009)), y - ya, y - ya + h);
      ctx.putImageData(img, x, ya);
    }
  }
}

let buf = null;
function buffers(n) {
  if (!buf || buf.n !== n) {
    buf = { n, mask: new Uint8Array(n), m2: new Uint8Array(n), m3: new Uint8Array(n), L: new Int32Array(n), R: new Int32Array(n), U: new Int32Array(n), D: new Int32Array(n), copy: new Uint8ClampedArray(n * 4) };
  }
  return buf;
}

/** dst = точки, у которых в окне ±r по обеим осям есть (grow) или все (shrink) точки src. tmp: рабочий массив. */
function morph(src, dst, tmp, w, h, r, grow) {
  // Для сжатия считаем край области «светлым», чтобы большое белое пятно у границы не стало «буквой».
  const hit = grow ? 1 : 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let last = -1e9;
    for (let x = 0; x < w; x++) { if (src[row + x] === hit) last = x; tmp[row + x] = x - last <= r ? 1 : 0; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (src[row + x] === hit) last = x; if (last - x <= r) tmp[row + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { const i = y * w + x; if (tmp[i]) last = y; dst[i] = y - last <= r ? 1 : 0; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { const i = y * w + x; if (tmp[i]) last = y; if (last - y <= r) dst[i] = 1; }
  }
  // Сейчас в dst отмечены точки рядом с hit. Для сжатия это «рядом с тёмным», значит переворачиваем.
  if (!grow) for (let i = 0, n = w * h; i < n; i++) dst[i] = dst[i] ? 0 : 1;
}

let scratch = null;
function getScratch(n) {
  if (!scratch || scratch.n !== n) scratch = { n, big: new Uint8Array(n), dark: new Uint8Array(n), tmp: new Uint8Array(n) };
  return scratch;
}

/**
 * Отмечает в mask точки, похожие на буквы субтитров: светлые, тонкие и рядом с тёмным.
 * Большие светлые пятна (белая футболка, карточка, фон) и всё, что с ними слито
 * (например, просветы между тёмными буквами на белом), буквами не считаются.
 * stroke: наибольшая половина толщины штриха буквы в точках.
 */
export function textMask(d, w, h, level, stroke, mask) {
  const n = w * h;
  const { big, dark, tmp } = getScratch(n);
  const thr = 235 - level * 90;
  const darkThr = thr - 75;
  let any = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const l = d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114;
    const on = l >= thr ? 1 : 0;
    mask[i] = on;
    dark[i] = l < darkThr ? 1 : 0;
    any |= on;
  }
  if (!any) return false;
  morph(mask, big, tmp, w, h, stroke, false);     // сердцевины больших пятен
  morph(big, big, tmp, w, h, stroke + 1, true);   // большие пятна целиком
  // Всё светлое, что касается большого пятна, тоже не буквы.
  for (let i = 0; i < n; i++) big[i] &= mask[i];
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) if (mask[i] && !big[i] && ((i % w && big[i - 1]) || (i >= w && big[i - w]))) big[i] = 1;
    for (let i = n - 1; i >= 0; i--) if (mask[i] && !big[i] && (((i + 1) % w && big[i + 1]) || (i + w < n && big[i + w]))) big[i] = 1;
  }
  morph(dark, dark, tmp, w, h, stroke + 2, true); // рядом есть тёмное: обводка, тень или тёмный фон
  any = 0;
  for (let i = 0; i < n; i++) { mask[i] = mask[i] && !big[i] && dark[i] ? 1 : 0; any |= mask[i]; }
  return !!any;
}

/** Закрашивает светлый текст в области. d: RGBA, level 0..1: насколько смело считать точку буквой. */
export function eraseText(d, w, h, level = 0.5, rad = 4, stroke = 8, rowA = 0, rowB = h) {
  const n = w * h;
  const { mask, m2, m3, L, R, U, D, copy } = buffers(n);
  if (!textMask(d, w, h, level, stroke, m2)) return;
  if (rowA > 0) m2.fill(0, 0, rowA * w);
  if (rowB < h) m2.fill(0, rowB * w);
  // Расширяем маску, чтобы захватить тень и обводку букв.
  morph(m2, mask, m3, w, h, rad, true);
  if (!liftPlate(d, w, h, m2, mask, copy) && !coverPlate(d, w, h, m2, mask)) {
    // Подложки нет. Тёмная обводка и тень букв бывают шире: добираем тёмные точки рядом с буквами.
    morph(m2, m3, L, w, h, rad * 2 + 2, true);
    for (let i = 0, p = 0; i < n; i++, p += 4) if (m3[i] && !mask[i] && d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114 < 70) mask[i] = 1;
    morph(mask, m3, L, w, h, 2, true);
    mask.set(m3);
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

/**
 * Полупрозрачная тёмная подложка под субтитром: сквозь неё виден кадр, только темнее.
 * Находим её верхний и нижний край, по точкам над и под краем вычисляем, насколько она затемняет,
 * и возвращаем яркость обратно. Буквы потом закрашиваются по соседним, уже восстановленным точкам.
 * Возвращает true, если подложка найдена и снята.
 */
function liftPlate(d, w, h, text, mask, tmp) {
  const rowCnt = new Uint16Array(h);
  let maxRow = 0;
  for (let y = 0; y < h; y++) { let c = 0; for (let x = 0, row = y * w; x < w; x++) c += text[row + x]; rowCnt[y] = c; if (c > maxRow) maxRow = c; }
  if (maxRow < 8) return false;
  let y0 = 0, y1 = h - 1;
  while (y0 < h && rowCnt[y0] < maxRow * 0.35) y0++;
  while (y1 > y0 && rowCnt[y1] < maxRow * 0.35) y1--;
  const th = y1 - y0 + 1;
  if (th < 8) return false;
  let x0 = w, x1 = -1;
  for (let y = y0; y <= y1; y++) for (let x = 0, row = y * w; x < w; x++) if (text[row + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  if (x1 - x0 < th) return false;

  const lum = (i) => d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  // Край подложки это ровная горизонтальная линия: сразу под ней (над ней) почти все столбцы
  // резко темнее, чем снаружи. Ищем такую строку выше и ниже букв.
  const colAvg = (ya, x) => {
    let v = 0;
    for (let k = 0; k < 3; k++) { const i = (ya + k) * w + x; if (mask[i]) return -1; v += lum(i); }
    return v / 3;
  };
  const edgeScore = (rowOut, rowIn) => {
    let seen = 0, hit = 0;
    for (let x = x0; x <= x1; x += 2) {
      const o = colAvg(rowOut, x), i = colAvg(rowIn, x);
      if (o < 45 || i < 0) continue;
      seen++;
      if (i < o * 0.62) hit++;
    }
    return seen >= (x1 - x0) * 0.1 ? hit / seen : 0;
  };
  const reach = Math.round(th * 1.2);
  let top = -1, bot = -1, best = 0.7;
  const mid = (y0 + y1) >> 1;
  for (let y = mid; y >= Math.max(6, y0 - reach); y--) { const sc = edgeScore(y - 4, y + 1); if (sc > best) { best = sc; top = y; } }
  best = 0.7;
  for (let y = mid; y <= Math.min(h - 7, y1 + reach); y++) { const sc = edgeScore(y + 2, y - 3); if (sc > best) { best = sc; bot = y; } }
  if (top < 0 || bot < 0) return false;

  // Точки над/под краем (снаружи) и сразу за краем (внутри) по каждому столбцу.
  const edges = [[top - 5, top + 2], [bot + 3, bot - 4]];
  const fit = [0, 1, 2].map(() => ({ n: 0, so: 0, si: 0, soo: 0, soi: 0, sii: 0 }));
  const O = new Float32Array(w * 2), I = new Float32Array(w * 2);
  for (let e = 0; e < 2; e++) {
    const [ro, ri] = edges[e];
    for (let x = 0; x < w; x++) {
      let bad = false;
      const o = [0, 0, 0], in_ = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const io = (ro + k) * w + x, ii = (ri + k) * w + x;
        if (mask[io] || mask[ii]) { bad = true; break; }
        for (let c = 0; c < 3; c++) { o[c] += d[io * 4 + c] / 3; in_[c] += d[ii * 4 + c] / 3; }
      }
      O[e * w + x] = bad ? -1 : o[0] * 0.299 + o[1] * 0.587 + o[2] * 0.114;
      I[e * w + x] = bad ? -1 : in_[0] * 0.299 + in_[1] * 0.587 + in_[2] * 0.114;
      if (bad || x < x0 || x > x1) continue;
      for (let c = 0; c < 3; c++) { const f = fit[c]; f.n++; f.so += o[c]; f.si += in_[c]; f.soo += o[c] * o[c]; f.soi += o[c] * in_[c]; f.sii += in_[c] * in_[c]; }
    }
  }
  const sl = [], ic = [];
  for (const f of fit) {
    if (f.n < 40) return false;
    const vo = f.soo - f.so * f.so / f.n, vi = f.sii - f.si * f.si / f.n, cov = f.soi - f.so * f.si / f.n;
    if (vo / f.n < 100) return false;            // фон над краем слишком ровный, затемнение не измерить
    const s = cov / vo;
    if (!(s > 0.08 && s < 0.85) || cov * cov / (vo * vi + 1e-6) < 0.5) return false;
    sl.push(s); ic.push((f.si - s * f.so) / f.n);
  }
  const sLum = sl[0] * 0.299 + sl[1] * 0.587 + sl[2] * 0.114, qLum = ic[0] * 0.299 + ic[1] * 0.587 + ic[2] * 0.114;

  // По ширине: столбец под подложкой, если его точки внутри объясняются затемнением.
  const inside = new Int8Array(w);
  for (let x = 0; x < w; x++) {
    let vote = 0;
    for (let e = 0; e < 2; e++) {
      const o = O[e * w + x], i = I[e * w + x];
      if (o < 0) continue;
      const ep = Math.abs(i - (sLum * o + qLum)), en = Math.abs(i - o);
      vote += ep + 4 < en ? 1 : en + 4 < ep ? -1 : 0;
    }
    inside[x] = vote;
  }
  let xa = x0, xb = x1;
  for (let x = x0 - 1, miss = 0; x >= 0 && miss < 8; x--) { if (inside[x] < 0) miss++; else { miss = 0; xa = x; } }
  for (let x = x1 + 1, miss = 0; x < w && miss < 8; x++) { if (inside[x] < 0) miss++; else { miss = 0; xb = x; } }

  for (let y = top + 2; y <= bot - 2; y++) {
    for (let x = xa; x <= xb; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      for (let c = 0; c < 3; c++) d[i * 4 + c] = (d[i * 4 + c] - ic[c]) / sl[c];
    }
  }
  // Подгоняем каждый столбец так, чтобы у верхнего и нижнего края он совпал с кадром снаружи:
  // это убирает остаточный «призрак» подложки на ровном фоне.
  const span = bot - top;
  const dT = new Float32Array((xb - xa + 1) * 3), dB = new Float32Array((xb - xa + 1) * 3);
  const lastT = [0, 0, 0], lastB = [0, 0, 0];
  for (let x = xa; x <= xb; x++) {
    for (let e = 0; e < 2; e++) {
      const ro = e ? bot + 3 : top - 5, ri = e ? bot - 4 : top + 2;
      let bad = false;
      const df = [0, 0, 0];
      for (let k = 0; k < 3 && !bad; k++) {
        const io = (ro + k) * w + x, ii = (ri + k) * w + x;
        if (mask[io] || mask[ii]) bad = true;
        else for (let c = 0; c < 3; c++) df[c] += (d[io * 4 + c] - d[ii * 4 + c]) / 3;
      }
      const last = e ? lastB : lastT, arr = e ? dB : dT;
      for (let c = 0; c < 3; c++) { if (!bad) last[c] = df[c]; arr[(x - xa) * 3 + c] = last[c]; }
    }
  }
  const smooth = (arr) => {
    const out = new Float32Array(arr.length), nx = arr.length / 3, r = 4;
    for (let c = 0; c < 3; c++) for (let x = 0; x < nx; x++) {
      let sum = 0, k = 0;
      for (let j = Math.max(0, x - r); j <= Math.min(nx - 1, x + r); j++) { sum += arr[j * 3 + c]; k++; }
      out[x * 3 + c] = sum / k;
    }
    return out;
  };
  const sT = smooth(dT), sB = smooth(dB);
  for (let y = top + 2; y <= bot - 2; y++) {
    const f = (y - top) / span;
    for (let x = xa; x <= xb; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      const j = (x - xa) * 3;
      for (let c = 0; c < 3; c++) d[i * 4 + c] += sT[j + c] * (1 - f) + sB[j + c] * f;
    }
  }
  // Затемнение съедает детали, и после возврата яркости лезет цветной шум: сглаживаем полосу.
  const br = Math.max(2, Math.round(w / 260));
  for (let pass = 0; pass < 2; pass++) {
    for (let y = top + 2; y <= bot - 2; y++) tmp.set(d.subarray((y * w + xa) * 4, (y * w + xb + 1) * 4), (y * w + xa) * 4);
    for (let y = top + 2; y <= bot - 2; y++) {
      const ya = Math.max(top + 2, y - br), yb = Math.min(bot - 2, y + br);
      for (let x = xa; x <= xb; x++) {
        const i = y * w + x;
        if (mask[i]) continue;
        let r = 0, g = 0, b = 0, k = 0;
        for (let y2 = ya; y2 <= yb; y2++) for (let x2 = Math.max(xa, x - br), xe = Math.min(xb, x + br); x2 <= xe; x2++) {
          const j = y2 * w + x2;
          if (mask[j]) continue;
          r += tmp[j * 4]; g += tmp[j * 4 + 1]; b += tmp[j * 4 + 2]; k++;
        }
        if (k) { d[i * 4] = r / k; d[i * 4 + 1] = g / k; d[i * 4 + 2] = b / k; }
      }
    }
  }
  // Сами края подложки сглажены: их закрашиваем как буквы.
  for (let y = Math.max(0, top - 2); y <= top + 1; y++) mask.fill(1, y * w + xa, y * w + xb + 1);
  for (let y = bot - 1; y <= Math.min(h - 1, bot + 2); y++) mask.fill(1, y * w + xa, y * w + xb + 1);
  for (let y = top; y <= bot; y++) {
    if (xa > 0) mask.fill(1, y * w + Math.max(0, xa - 2), y * w + Math.min(w, xa + 2));
    if (xb < w - 1) mask.fill(1, y * w + Math.max(0, xb - 1), y * w + Math.min(w, xb + 3));
  }
  return true;
}

/**
 * Если буквы стоят на ровной подложке (тёмная плашка под субтитром), добавляет в маску всю плашку,
 * чтобы она тоже закрасилась фоном. text: точки букв, mask: буквы с тенью (сюда дописываем).
 */
function coverPlate(d, w, h, text, mask) {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0, row = y * w; x < w; x++) if (text[row + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return false;
  const th = y1 - y0 + 1;
  if (th < 6 || x1 - x0 < th) return false;
  // Цвет подложки: средний цвет точек между буквами.
  let r = 0, g = 0, b = 0, c = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * w + x; if (!mask[i]) { r += d[i * 4]; g += d[i * 4 + 1]; b += d[i * 4 + 2]; c++; } }
  if (c < 30) return false;
  r /= c; g /= c; b /= c;
  const tol = 20;
  const like = (i) => Math.abs(d[i * 4] - r) <= tol && Math.abs(d[i * 4 + 1] - g) <= tol && Math.abs(d[i * 4 + 2] - b) <= tol;
  let ok = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * w + x; if (!mask[i] && like(i)) ok++; }
  if (ok / c < 0.85) return false; // фон под буквами пёстрый, значит плашки нет
  const rowLike = (y, a, e) => { let k = 0; for (let x = a; x <= e; x++) if (like(y * w + x)) k++; return k / (e - a + 1) >= 0.85; };
  const colLike = (x, a, e) => { let k = 0; for (let y = a; y <= e; y++) if (like(y * w + x)) k++; return k / (e - a + 1) >= 0.85; };
  const maxV = Math.round(th * 0.9), maxH = Math.round(th * 1.3);
  let top = y0, bot = y1, left = x0, right = x1;
  while (top > 0 && y0 - top < maxV && rowLike(top - 1, x0, x1)) top--;
  while (bot < h - 1 && bot - y1 < maxV && rowLike(bot + 1, x0, x1)) bot++;
  while (left > 0 && x0 - left < maxH && colLike(left - 1, top, bot)) left--;
  while (right < w - 1 && right - x1 < maxH && colLike(right + 1, top, bot)) right++;
  const m = 3;
  top = Math.max(0, top - m); bot = Math.min(h - 1, bot + m); left = Math.max(0, left - m); right = Math.min(w - 1, right + m);
  for (let y = top; y <= bot; y++) mask.fill(1, y * w + left, y * w + right + 1);
  return true;
}

/**
 * Ищет в ролике вшитые субтитры по набору кадров (RGBA, все одного размера, по порядку времени).
 * Субтитры это светлый тонкий текст, который стоит на одной высоте и часто меняется.
 * Заголовки и логотипы, которые не меняются, не считаются.
 * Возвращает до двух областей [{ top, h, w }] в долях кадра.
 */
export function detectOldSubs(frames, w, h, step = 1) {
  const N = frames.length;
  const n = w * h;
  if (N < 6) return [];
  const stroke = Math.max(2, Math.round(w * 0.009));
  const masks = frames.map((d) => { const m = new Uint8Array(n); textMask(d, w, h, 0.5, stroke, m); return m; });

  const cnt = new Uint16Array(n);
  for (const m of masks) for (let i = 0; i < n; i++) cnt[i] += m[i];
  const staticMin = Math.max(4, Math.round(N * 0.6));
  const minPx = Math.max(6, Math.round(w * 0.06));

  const rows = masks.map((m) => {
    const r = new Uint16Array(h);
    for (let y = 0; y < h; y++) { let c = 0; const row = y * w; for (let x = 0; x < w; x++) if (m[row + x] && cnt[row + x] < staticMin) c++; r[y] = c; }
    return r;
  });
  const rowFrames = new Uint16Array(h);
  let peak = 0;
  for (const r of rows) for (let y = 0; y < h; y++) if (r[y] >= minPx) { rowFrames[y]++; if (rowFrames[y] > peak) peak = rowFrames[y]; }

  const gap = Math.round(h * 0.02);
  const taken = new Uint8Array(h);
  const found = [];

  // Проверяет полосу строк: в скольких кадрах в ней есть текст и как часто он меняется.
  const check = (y0, y1) => {
    const bh = y1 - y0 + 1;
    if (bh < h * 0.012 || bh > h * 0.2) return;
    const has = rows.map((r) => { let c = 0; for (let y = y0; y <= y1; y++) c += r[y]; return c >= minPx * 3; });
    // Где по горизонтали начинается и где середина текста в каждом кадре. У субтитров новая
    // фраза встаёт на то же место (по левому краю или по центру), у случайных надписей нет.
    const edge = has.map((on, k) => {
      if (!on) return null;
      const col = new Uint16Array(w);
      let total = 0;
      const m = masks[k];
      for (let y = y0; y <= y1; y++) for (let x = 0, row = y * w; x < w; x++) if (m[row + x] && cnt[row + x] < staticMin) { col[x]++; total++; }
      const cut = total * 0.03;
      let a = 0, e = w - 1, acc = 0;
      while (a < w && (acc += col[a]) < cut) a++;
      acc = 0;
      while (e > 0 && (acc += col[e]) < cut) e--;
      return [a, (a + e) / 2];
    });
    const tolX = w * 0.03;
    let pairs = 0, changed = 0, present = 0;
    for (let k = 0; k < N; k++) {
      if (!has[k]) continue;
      present++;
      if (k + 1 < N && has[k + 1]) {
        let diff = 0, uni = 0;
        const m1 = masks[k], m2 = masks[k + 1];
        for (let i = y0 * w, e = (y1 + 1) * w; i < e; i++) {
          if (cnt[i] >= staticMin) continue;
          if (m1[i] | m2[i]) { uni++; if (m1[i] !== m2[i]) diff++; }
        }
        pairs++;
        const e1 = edge[k], e2 = edge[k + 1];
        const aligned = Math.abs(e1[0] - e2[0]) <= tolX || Math.abs(e1[1] - e2[1]) <= tolX;
        if (uni && diff / uni > 0.45 && aligned) changed++;
      }
    }
    if (present < 3 || changed < 2 || changed / pairs < 0.25) return;
    // Когда в полосе идут субтитры. Текст, который не меняется четыре кадра подряд и дольше,
    // это надпись в кадре, а не субтитр: в такие отрезки полосу не трогаем.
    const act = new Uint8Array(N);
    let runStart = -1;
    const same = (k) => {
      let diff = 0, uni = 0;
      const m1 = masks[k - 1], m2 = masks[k];
      for (let i = y0 * w, e = (y1 + 1) * w; i < e; i++) if (m1[i] | m2[i]) { uni++; if (m1[i] !== m2[i]) diff++; }
      return uni > 0 && diff / uni < 0.25;
    };
    for (let k = 0; k <= N; k++) {
      const cont = k < N && has[k] && k > 0 && has[k - 1] && same(k);
      if (k < N && has[k]) act[k] = 1;
      if (cont) { if (runStart < 0) runStart = k - 1; }
      else if (runStart >= 0) { if ((k - runStart) * step >= 4.5) for (let j = runStart; j < k; j++) act[j] = 0; runStart = -1; }
    }
    const spans = [];
    for (let k = 0; k < N; k++) {
      if (!act[k]) continue;
      const a = Math.max(0, (k - 1.5) / N), e = Math.min(1, (k + 2.5) / N);
      const last = spans[spans.length - 1];
      if (last && a <= last[1]) last[1] = e; else spans.push([a, e]);
    }
    let bandPeak = 0;
    for (let y = y0; y <= y1; y++) if (rowFrames[y] > bandPeak) bandPeak = rowFrames[y];
    const amount = rows.map((r, k) => { if (!act[k]) return 0; let c = 0; for (let y = y0; y <= y1; y++) c += r[y]; return c; });
    found.push({ y0, y1, score: changed + changed / pairs, spans, peak: bandPeak, edge: edge.filter(Boolean), amount, cy: (y0 + y1 + 1) / 2 / h });
    for (let y = Math.max(0, y0 - gap); y <= Math.min(h - 1, y1 + gap); y++) taken[y] = 1;
  };

  // Сначала главные места, где текст стоит чаще всего, потом места, где он бывает недолго.
  for (const level of [Math.max(3, Math.round(peak * 0.35)), 3]) {
    let start = -1, lastOn = -1;
    for (let y = 0; y <= h; y++) {
      const on = y < h && !taken[y] && rowFrames[y] >= level;
      if (on) { if (start < 0) start = y; lastOn = y; }
      else if (start >= 0 && (y === h || taken[y] || y - lastOn > gap)) { check(start, lastOn); start = -1; }
    }
  }

  if (!found.length) return [];
  found.sort((p, q) => q.score - p.score);
  found[0].main = true;
  // Вторая строка субтитров бывает реже первой: расширяем полосу на соседние строки с текстом.
  const reach = Math.round(h * 0.07);
  const gap2 = Math.round(h * 0.035);
  const taken2 = new Uint8Array(h); // строки других найденных полос: в них не заходим
  // Остальные места должны быть оформлены как главное: текст начинается у того же края
  // или стоит по тому же центру. Так отсеиваются подписи и плашки, которые не субтитры.
  const med = (arr) => { const v = arr.slice().sort((p, q) => p - q); return v[v.length >> 1]; };
  const mainEdge = found[0].edge;
  const mx0 = med(mainEdge.map((e) => e[0])), mcx = med(mainEdge.map((e) => e[1]));
  const spread = (i, m) => med(mainEdge.map((e) => Math.abs(e[i] - m)));
  const which = spread(0, mx0) <= spread(1, mcx) ? 0 : 1;
  const mval = which === 0 ? mx0 : mcx;
  const tolA = w * 0.035;
  const sameStyle = (f) => f.edge.filter((e) => Math.abs(e[which] - mval) <= tolA).length >= f.edge.length * 0.5;
  const best = found.filter((f, i) => i === 0 || sameStyle(f)).slice(0, 4);
  for (const f of best) for (let y = f.y0; y <= f.y1; y++) taken2[y] = 1;
  for (const f of best) {
    const lvl = Math.max(3, f.peak * 0.18);
    for (let y = f.y1 + 1, lim = Math.min(h - 1, f.y1 + reach); y <= lim; y++) { if (taken2[y]) break; if (rowFrames[y] >= lvl) f.y1 = y; else if (y - f.y1 > gap2) break; }
    for (let y = f.y0 - 1, lim = Math.max(0, f.y0 - reach); y >= lim; y--) { if (taken2[y]) break; if (rowFrames[y] >= lvl) f.y0 = y; else if (f.y0 - y > gap2) break; }
  }
  // На какой высоте стоит субтитр в каждом кадре выборки (null, если его нет): по этому следу
  // новые субтитры можно ставить туда же, где были старые, даже если место меняется от сцены к сцене.
  const track = [];
  for (let k = 0; k < N; k++) {
    let bestF = null;
    for (const f of best) if (f.amount[k] > 0 && (!bestF || f.amount[k] > bestF.amount[k])) bestF = f;
    track.push(bestF ? bestF.cy : null);
  }
  // Поля вокруг текста, чтобы поместилась подложка. Соседние полосы делят промежуток пополам.
  const pad = Math.round(h * 0.02);
  best.sort((p, q) => p.y0 - q.y0);
  const bands = best.map((f, i) => {
    const prev = best[i - 1], next = best[i + 1];
    let y0 = Math.max(0, f.y0 - pad), y1 = Math.min(h, f.y1 + pad + 1);
    if (prev) y0 = Math.max(y0, Math.ceil((prev.y1 + f.y0) / 2));
    if (next) y1 = Math.min(y1, Math.ceil((f.y1 + next.y0) / 2));
    return { top: y0 / h, h: (y1 - y0) / h, w: 0.96, main: !!f.main, spans: mergeSpans(f.spans) };
  });
  bands.track = track;
  return bands;
}

function mergeSpans(spans) {
  const s = spans.slice().sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const [a, e] of s) { const last = out[out.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], e); else out.push([a, e]); }
  return out;
}

// ---------- Исправление частых ошибок распознавания ----------

const BUILTIN_FIXES = [
  [/^ч[аэ][тд][\s-]?д?ж[иы]?[\s-]?п[иы]?[\s-]?т[иы]?$/i, 'ChatGPT'],
  [/^(джи|жи)[\s-]?пи[\s-]?ти$/i, 'GPT'],
  [/^[аэ]п+[иы]?фа[йи]$/i, 'Apify'],
  [/^кло[уa]?д(а|у|ом|е)?$/i, 'Claude'],
  [/^скил(а|ы|у|ом|е|ов|ам|ами|ах)?$/i, 'скилл$1'],
  [/^(.*)сервисс(.*)$/i, '$1сервис$2'],
];

function splitPunct(text) {
  const m = /^([«"“„(\[]*)(.*?)([.,!?;:…»"”)\]]*)$/u.exec(text);
  return m ? [m[1], m[2], m[3]] : ['', text, ''];
}

/** Правит известные ошибки и применяет свои замены человека [{ from, to }]. Меняет words на месте. */
export function fixWords(words, userFixes = []) {
  const user = userFixes
    .filter((f) => f.from && f.from.trim())
    .map((f) => [f.from.trim().toLowerCase(), f.to.trim()]);
  let changed = 0;
  for (const w of words) {
    const [pre, core, post] = splitPunct(w.text);
    if (!core) continue;
    let out = core;
    const low = core.toLowerCase();
    const u = user.find(([from]) => from === low);
    if (u) out = u[1];
    else {
      for (const [re, to] of BUILTIN_FIXES) {
        if (re.test(core)) {
          out = core.replace(re, to);
          if (core === core.toUpperCase() && /[а-яё]/.test(out)) out = out.toUpperCase();
          else if (/^[А-ЯЁ]/.test(core) && /^[а-яё]/.test(out)) out = out[0].toUpperCase() + out.slice(1);
          break;
        }
      }
    }
    if (out !== core) { w.text = pre + out + post; changed++; }
  }
  return changed;
}

/**
 * Ищет высоту, где новые субтитры меньше всего закроют лицо, графику и старый текст.
 * Смотрит, в какой горизонтальной полосе кадра за весь ролик меньше всего деталей.
 * frames: кадры RGBA шириной w и высотой h. avoid: полосы [{ top, h }], куда вставать нельзя.
 * Возвращает { y: доля высоты кадра (центр субтитра), sure: нашлось ли явно свободное место }.
 */
export function findFreeY(frames, w, h, avoid = [], lo = 0.16, hi = 0.8) {
  const N = frames.length;
  if (!N) return { y: DEFAULT_STYLE.y, sure: false };
  const x0 = Math.round(w * 0.08), x1 = Math.round(w * 0.92);
  const rows = frames.map((d) => {
    const r = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      let s = 0, p = y * w * 4 + x0 * 4;
      let prev = d[p] * 2 + d[p + 1] * 5 + d[p + 2];
      for (let x = x0 + 1; x < x1; x++) {
        p += 4;
        const l = d[p] * 2 + d[p + 1] * 5 + d[p + 2];
        const g = Math.abs(l - prev);
        if (g > 48) s += Math.min(g, 480);
        // кожа: лицо закрывать хуже всего
        const R = d[p], G = d[p + 1], B = d[p + 2];
        if (R > 95 && G > 40 && B > 20 && R > G + 15 && R > B + 15 && R - Math.min(G, B) < 130) s += 110;
        prev = l;
      }
      r[y] = s / (x1 - x0) / 8;
    }
    return r;
  });
  const half = Math.round(h * 0.075);
  let best = DEFAULT_STYLE.y, bestCost = Infinity, usual = Infinity;
  const per = new Float32Array(N);
  for (let c = Math.round(h * lo); c <= Math.round(h * hi); c += Math.max(1, Math.round(h * 0.01))) {
    const a = Math.max(0, c - half), b = Math.min(h - 1, c + half);
    for (let k = 0; k < N; k++) {
      let s = 0;
      for (let y = a; y <= b; y++) s += rows[k][y];
      per[k] = s / (b - a + 1);
    }
    const sorted = Float32Array.from(per).sort();
    let mean = 0;
    for (let k = 0; k < N; k++) mean += per[k];
    let cost = mean / N + 0.6 * sorted[Math.min(N - 1, Math.floor(N * 0.9))];
    for (const z of avoid) {
      const over = Math.min(b / h, z.top + z.h) - Math.max(a / h, z.top);
      if (over > 0) cost += 40 * over / (2 * half / h);
    }
    cost += Math.abs(c / h - 0.72) * 1.5;   // при прочих равных ближе к привычному месту
    if (Math.abs(c / h - DEFAULT_STYLE.y) <= 0.006) usual = cost;
    if (cost < bestCost) { bestCost = cost; best = c / h; }
  }
  // Явно свободного места нет: остаёмся на привычном.
  if (bestCost > usual * 0.6) return { y: DEFAULT_STYLE.y, sure: false };
  return { y: best, sure: true };
}
