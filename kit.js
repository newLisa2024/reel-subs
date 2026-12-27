// «Набор на неделю»: нарезки, посты и карусель из одного ролика.
// Видео остаётся в браузере. На сервер уходит только текст с отметками времени.

// Адрес сервера по умолчанию. Другой адрес можно вписать в настройках на вкладке.
export const DEFAULT_SERVER = 'https://reel-week-elenal777.waw0.amvera.tech';

const LS = { url: 'kit-url', key: 'kit-key', theme: 'kit-theme', write: 'kit-write', color: 'kit-color' };
const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const put = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* ничего */ } };

// ---------- Фразы для ИИ ----------

/** Собирает из слов фразы: до точки, до паузы или до 28 слов. */
export function buildSegments(caps) {
  const words = caps.flatMap((c) => c.words).filter((w) => w.text.trim());
  const segs = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    segs.push({ start: cur[0].start, end: cur[cur.length - 1].end, text: cur.map((w) => w.text.trim()).join(' ') });
    cur = [];
  };
  for (const w of words) {
    if (cur.length) {
      const prev = cur[cur.length - 1];
      if (/[.!?…]$/.test(prev.text.trim()) || w.start - prev.end > 0.8 || cur.length >= 28) flush();
    }
    cur.push(w);
  }
  flush();
  return segs;
}

/** Время нарезки: чуть раньше первого слова и чуть позже последнего, не залезая на соседние фразы. */
export function clipTimes(clip, segs, duration) {
  const a = segs[clip.first], b = segs[clip.last];
  const prevEnd = clip.first > 0 ? segs[clip.first - 1].end : 0;
  const nextStart = clip.last < segs.length - 1 ? segs[clip.last + 1].start : duration;
  const start = Math.max(0, Math.max(a.start - 0.2, Math.min(a.start, (prevEnd + a.start) / 2)));
  const end = Math.min(duration, Math.min(b.end + 0.35, Math.max(b.end, (b.end + nextStart) / 2 + 0.05)));
  return { start, end };
}

// ---------- Рисование слайда ----------

// img: 'bg' = кадр из ролика во весь слайд, 'top' = кадр сверху, текст под ним.
export const THEMES = {
  dark: { label: 'Тёмная', bg: '#16141b', ink: '#ffffff', soft: '#d9d5e2', mute: '#8d879a', glow: true, font: '700 {s}px "Unbounded"', upper: true, k: 1 },
  light: { label: 'Светлая', bg: '#f4efe6', ink: '#1b1a17', soft: '#4a463e', mute: '#8c8577', bar: true, font: '700 {s}px "Unbounded"', upper: true, k: 1 },
  photo: { label: 'Кадр фоном', bg: '#111014', ink: '#ffffff', soft: '#eeeaf3', mute: '#c9c4d4', img: 'bg', font: '800 {s}px "Montserrat"', upper: true, k: 1.02 },
  card: { label: 'Кадр сверху', bg: '#f6f2ea', ink: '#1d1b18', soft: '#4a463e', mute: '#8c8577', img: 'top', font: '700 {s}px "Rubik"', upper: false, k: 0.9 },
  poster: { label: 'Плакат', bg: 'accent', ink: '#141414', soft: '#1f1f1f', mute: '#2b2b2b', font: '400 {s}px "Russo One"', upper: true, k: 1.08, solid: true },
};

function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const test = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(test).width > maxW) { out.push(line); line = word; } else line = test;
    }
    out.push(line);
  }
  return out;
}

/** Светлый ли цвет: от этого зависит цвет текста на плакате. */
function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150;
}

/**
 * Рисует кадр так, чтобы он закрыл прямоугольник. Берётся верх кадра (там обычно голова),
 * полоса вшитых субтитров (img._maxY) остаётся за краем. shift сдвигает кадр: доля высоты, плюс = ниже.
 */
function cover(ctx, img, x, y, w, h, fy = 0.06, shift = 0) {
  const k = Math.max(w / img.width, h / img.height);
  const sw = w / k, sh = h / k;
  const sx = (img.width - sw) / 2, room = img.height - sh;
  let sy = Math.min(room, img.height * fy);
  const maxY = (img._maxY ?? 1) * img.height;
  if (sy + sh > maxY) sy = maxY - sh;
  sy = Math.max(0, Math.min(room, sy + shift * img.height));
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** Рисует один слайд карусели 1080x1350. image: кадр из ролика (canvas) или null. */
export function drawSlide(ctx, slide, index, total, themeKey, accent, swipe = 'Листайте дальше', image = null, shift = 0) {
  const W = 1080, H = 1350, pad = 84, maxW = W - pad * 2;
  let th = THEMES[themeKey] || THEMES.dark;
  if (th.img && !image) th = { ...th, img: null, glow: th.img === 'bg', bar: th.img === 'top' };
  if (th.solid) th = isLight(accent) ? th : { ...th, ink: '#ffffff', soft: '#f3f3f3', mute: '#e6e6e6' };
  const hot = th.solid ? th.ink : (th.glow || th.img === 'bg') ? accent : darken(accent);
  ctx.textAlign = 'left';
  ctx.fillStyle = th.bg === 'accent' ? accent : th.bg;
  ctx.fillRect(0, 0, W, H);
  let top = 120, bottom = H - 110, align = 'center';
  if (th.img === 'bg') {
    cover(ctx, image, 0, 0, W, H, 0.04, shift);
    align = 'bottom';
  } else if (th.img === 'top') {
    const ih = 600;
    ctx.save(); roundRect(ctx, pad - 24, 60, W - (pad - 24) * 2, ih, 40); ctx.clip();
    cover(ctx, image, pad - 24, 60, W - (pad - 24) * 2, ih, 0.07, shift);
    ctx.restore();
    ctx.fillStyle = accent; ctx.fillRect(pad, 60 + ih + 44, 120, 12);
    top = 60 + ih + 96; align = 'top';
  } else if (th.glow) {
    const g = ctx.createRadialGradient(W + 60, -60, 0, W + 60, -60, 760);
    g.addColorStop(0, `${accent}55`); g.addColorStop(1, `${accent}00`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else if (th.bar) {
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W, 18);
  } else if (th.solid) {
    ctx.strokeStyle = th.ink; ctx.lineWidth = 10; ctx.strokeRect(36, 36, W - 72, H - 72);
  }
  ctx.textBaseline = 'alphabetic';
  const upper = (s) => (th.upper ? String(s || '').toUpperCase() : String(s || ''));
  const title = upper(slide.title), acc = upper(slide.accent).trim();
  const font = (size) => th.font.replace('{s}', size);

  // Заголовок и текст: уменьшаем шрифт, пока всё не уложится в отведённое место.
  const room = bottom - top;
  const kick = slide.kicker ? 70 : 0;
  let size = Math.round((index === 0 ? 98 : 88) * th.k * (th.img === 'top' ? 0.74 : 1)), bsize = th.img === 'top' ? 40 : 46;
  let lines, body, lh, blh, total_h;
  for (;; size -= 4) {
    ctx.font = font(size);
    lines = wrap(ctx, title, maxW);
    const tooWide = lines.some((l) => ctx.measureText(l).width > maxW);
    lh = Math.round(size * 1.14);
    if (size < 56 && bsize > 34) bsize -= 2;
    ctx.font = `500 ${bsize}px "Onest"`;
    body = slide.text ? wrap(ctx, slide.text, maxW) : [];
    blh = Math.round(bsize * 1.35);
    total_h = kick + lines.length * lh + (body.length ? 40 + body.length * blh : 0);
    if ((lines.length <= 6 && !tooWide && total_h <= room) || size <= 40) break;
  }
  let y = align === 'bottom' ? Math.max(top, bottom - 30 - total_h) : align === 'top' ? top : Math.max(top, Math.round((H - 110 - total_h) / 2));

  if (th.img === 'bg') {
    // Затемнение начинается чуть выше текста, чтобы он читался на любом кадре.
    const t0 = Math.max(0.05, (y - 220) / H), t1 = Math.max(t0 + 0.02, (y - 10) / H);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(10,9,14,0.25)'); g.addColorStop(t0, 'rgba(10,9,14,0.30)'); g.addColorStop(t1, 'rgba(10,9,14,0.86)'); g.addColorStop(1, 'rgba(10,9,14,0.95)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (slide.kicker) {
    ctx.font = '700 30px "Onest"';
    ctx.fillStyle = th.solid ? th.ink : (th.glow || th.img === 'bg') ? accent : th.mute;
    try { ctx.letterSpacing = '5px'; } catch { /* старый браузер */ }
    ctx.fillText(String(slide.kicker).toUpperCase(), pad, y + 30);
    try { ctx.letterSpacing = '0px'; } catch { /* ничего */ }
    y += kick;
  }

  // Какие слова заголовка выделять.
  const flat = lines.join(' ');
  let from = -1, to = -1;
  if (acc) { from = flat.indexOf(acc); if (from >= 0) to = from + acc.length; }
  ctx.font = font(size);
  const space = ctx.measureText(' ').width;
  let pos = 0;
  for (const line of lines) {
    let x = pad;
    y += lh;
    for (const word of line.split(' ')) {
      const hit = pos < to && pos + word.length > from;
      const ww = ctx.measureText(word).width;
      if (hit && th.solid) {
        // На плакате выделение это плашка под словом.
        ctx.fillStyle = th.ink; ctx.fillRect(x - 10, y - Math.round(size * 1.02), ww + 20, Math.round(size * 1.08));
        ctx.fillStyle = accent;
      } else ctx.fillStyle = hit ? hot : th.ink;
      ctx.fillText(word, x, y - Math.round(size * 0.2));
      x += ww + space;
      pos += word.length + 1;
    }
  }
  if (body.length) {
    y += 40;
    ctx.font = `500 ${bsize}px "Onest"`;
    ctx.fillStyle = th.soft;
    for (const line of body) { y += blh; ctx.fillText(line, pad, y - Math.round(bsize * 0.35)); }
  }
  ctx.font = '500 28px "Onest"';
  ctx.fillStyle = th.mute;
  if (index > 0) ctx.fillText(`${index + 1} / ${total}`, pad, H - 64);
  if (index < total - 1 && swipe) {
    ctx.textAlign = 'right';
    ctx.fillStyle = th.solid ? th.ink : (th.glow || th.img === 'bg') ? accent : th.ink;
    ctx.font = '700 28px "Onest"';
    ctx.fillText(swipe, W - pad, H - 64);
    ctx.textAlign = 'left';
  }
}

/**
 * Кадр из ролика для слайда. times: моменты-кандидаты в секундах; берётся самый чёткий
 * и не тёмный. band: полоса вшитых субтитров, её потом оставляет за краем cover().
 */
export async function grabFrame(video, times, band = null) {
  // Ждём, пока ролик правда встанет на нужное место и кадр будет готов. На тяжёлых роликах
  // это бывает дольше пары секунд; рисовать раньше нельзя, получится чёрный кадр.
  const seek = async (t) => {
    video.currentTime = t;
    const until = performance.now() + 10000;
    while (performance.now() < until) {
      await new Promise((r) => setTimeout(r, 40));
      if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - t) < 0.3) break;
    }
    // Ещё один кадр отрисовки, чтобы декодер успел отдать картинку.
    await new Promise((r) => requestAnimationFrame(() => r()));
    return !video.seeking && video.readyState >= 2;
  };
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const small = document.createElement('canvas');
  small.width = 64; small.height = Math.max(16, Math.round(64 * vh / vw));
  const sx = small.getContext('2d', { willReadFrequently: true });
  let best = null;
  for (const t of times) {
    if (!await seek(Math.max(0, Math.min((video.duration || t) - 0.1, t)))) continue;
    sx.drawImage(video, 0, 0, small.width, small.height);
    const d = sx.getImageData(0, 0, small.width, small.height).data;
    let lum = 0, edge = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
      lum += v;
      if (i >= 4) edge += Math.abs(v - (d[i - 4] * 0.3 + d[i - 3] * 0.59 + d[i - 2] * 0.11));
    }
    const n = d.length / 4;
    lum /= n; edge /= n;
    // Чёрный или выбеленный кадр не берём совсем: лучше слайд без кадра, чем с пустым.
    if (lum < 20 || lum > 245) continue;
    const score = edge;
    if (!best || score > best.score) {
      // Кадр сохраняем целиком: обрезку под слайд делает cover(), её можно сдвигать.
      const c = document.createElement('canvas');
      const k = Math.min(1, 1080 / vw);
      c.width = Math.round(vw * k); c.height = Math.round(vh * k);
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      if (band) {
        // Полоса вшитых субтитров с запасом остаётся за краем кадра.
        // Только для полосы в нижней половине: текст вверху кадра обычно заголовок, а под ним лицо.
        if (band.top + band.h / 2 > 0.5) c._maxY = Math.max(0.3, band.top - 0.015);
      }
      best = { score, canvas: c };
    }
  }
  return best ? best.canvas : null;
}

function darken(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(v * 0.62).toString(16).padStart(2, '0');
  return `#${f(n >> 16)}${f((n >> 8) & 255)}${f(n & 255)}`;
}

// ---------- Архив без сжатия ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** files: [{ name, data: Uint8Array }] → Blob zip. */
export function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint32(14, crc, true); h.setUint32(18, n, true); h.setUint32(22, n, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + n;
  }
  const csize = central.reduce((s, p) => s + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

// ---------- Вкладка ----------

export function initKit(app) {
  const $ = (id) => document.getElementById(id);
  const el = {
    need: $('kitNeed'), setup: $('kitSetup'), url: $('kitUrl'), key: $('kitKey'), go: $('kitGo'),
    progress: $('kitProgress'), error: $('kitError'), out: $('kitOut'), note: $('kitNote'),
    clips: $('kitClips'), allClips: $('kitAllClips'), withSubs: $('kitWithSubs'),
    tg: $('kitTg'), ig: $('kitIg'), th: $('kitTh'), thNone: $('kitThNone'), slides: $('kitSlides'), theme: $('kitTheme'), zip: $('kitZip'),
    settings: $('kitSettings'), len: $('kitLen'), color: $('kitColor'), colorReset: $('kitColorReset'), frameNote: $('kitFrameNote'), frameMiss: $('kitFrameMiss'), clipsBox: $('kitClipsBox'), lang: $('kitLang'), asr: $('kitAsr'), write: $('kitWrite'),
  };
  const kit = { plan: null, segs: [], duration: 0, theme: get(LS.theme) || 'dark', urls: [] };
  const server = () => (get(LS.url) || DEFAULT_SERVER).replace(/\/+$/, '');

  el.url.value = get(LS.url) || DEFAULT_SERVER;
  el.key.value = get(LS.key);
  el.url.addEventListener('change', () => put(LS.url, el.url.value.trim() === DEFAULT_SERVER ? '' : el.url.value.trim()));
  el.key.addEventListener('change', () => put(LS.key, el.key.value.trim()));
  el.settings.open = !server() || !get(LS.key);

  // Язык речи: тот же выбор, что на вкладке «Речь».
  for (const o of app.els.lang.options) el.lang.append(new Option(o.textContent, o.value));
  el.lang.addEventListener('change', () => { app.els.lang.value = el.lang.value; app.els.lang.dispatchEvent(new Event('change')); });
  app.els.lang.addEventListener('change', () => { el.lang.value = app.els.lang.value; });
  el.asr.addEventListener('click', () => app.startAsr('kit'));
  document.querySelectorAll('#kitNav button').forEach((b) => b.addEventListener('click', () => $(b.dataset.go).scrollIntoView({ behavior: 'smooth', block: 'start' })));
  el.write.value = get(LS.write);
  el.write.addEventListener('change', () => { put(LS.write, el.write.value); if (kit.plan) renderSlides(); });
  el.withSubs.addEventListener('change', () => app.setOwnSubs(el.withSubs.checked));

  /** Подпись «листайте» на языке набора. Для остальных языков её нет. */
  function swipeText() {
    const w = el.write.value, l = app.els.lang.value;
    // Смотрим на сам текст слайдов, а не на выбранный язык речи.
    const text = (kit.plan?.slides || []).map((x) => `${x.title} ${x.text}`).join(' ');
    const cyr = (text.match(/[А-Яа-яЁё]/g) || []).length, lat = (text.match(/[A-Za-z]/g) || []).length;
    if (cyr > lat) return (w === 'русский' || l === 'russian') ? 'Листайте дальше' : '';
    return lat && (w === 'английский' || l !== 'uzbek') ? 'Swipe' : '';
  }
  function sync() {
    el.withSubs.checked = app.state.ownSubs;
    el.lang.value = app.els.lang.value;
  }

  function fail(text) { el.progress.hidden = true; el.error.hidden = false; el.error.textContent = text; }
  function fmt(t) { const m = Math.floor(t / 60); return `${m}:${String(Math.floor(t - m * 60)).padStart(2, '0')}`; }

  /** Вызывается при открытии вкладки и при смене ролика. */
  function refresh() {
    const has = app.state.caps.length > 0;
    el.need.hidden = has;
    el.setup.hidden = !has;
    sync();
    const d = app.els.video.duration || 0;
    el.len.hidden = !(d > 0);
    el.len.classList.toggle('warn', d > 0 && d < 45);
    el.len.classList.toggle('hint', !(d > 0 && d < 45));
    el.len.textContent = d < 45
      ? `Ролик длится ${Math.round(d)} с, для нарезок он короткий. Нарезка это кусок от 12 до 60 секунд, поэтому нужен ролик от минуты, лучше 2–3 минуты и длиннее. Из этого ролика сделаю посты и карусель, нарезок не будет.`
      : d < 90 ? `Ролик длится ${Math.round(d)} с: получится одна-две нарезки. Для набора на неделю лучше ролик 2–3 минуты и длиннее.`
        : `Ролик длится ${fmt(d)}: нарезки, посты и карусель.`;
    if (kit.file !== app.state.file) { kit.file = app.state.file; reset(); }
  }
  function reset() {
    kit.plan = null;
    kit.urls.forEach((u) => URL.revokeObjectURL(u)); kit.urls = [];
    el.out.hidden = true; el.error.hidden = true; el.progress.hidden = true;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const WAIT_MS = 5 * 60 * 1000;

  /** Запрос к серверу с понятной ошибкой вместо кода. */
  async function call(path, init = {}, ms = 30000) {
    const r = await fetch(`${server()}${path}`, { ...init, headers: { 'content-type': 'application/json', 'x-access-key': get(LS.key) }, signal: AbortSignal.timeout(ms) });
    if (r.ok) return r.json();
    let msg = `Сервер ответил ошибкой ${r.status}.`;
    try { const j = await r.json(); if (typeof j.detail === 'string') msg = j.detail; } catch { /* ничего */ }
    const e = new Error(msg);
    e.status = r.status; e.settings = r.status === 401;
    throw e;
  }

  /**
   * Набор в два шага: сервер сразу отвечает номером, готовый ответ забираем отдельно.
   * Платный запрос к ИИ уходит один раз; при обрыве связи повторяется только бесплатная проверка.
   */
  async function askPlan(body) {
    let id;
    try {
      id = (await call('/api/plan/start', { method: 'POST', body })).id;
    } catch (e) {
      // Сервер старой версии: спрашиваем одним долгим запросом, как раньше.
      if (e.status === 404 || e.status === 405) return call('/api/plan', { method: 'POST', body }, WAIT_MS);
      throw e;
    }
    const t0 = Date.now();
    let misses = 0;
    while (Date.now() - t0 < WAIT_MS) {
      await sleep(2500);
      let j;
      try {
        j = await call(`/api/plan/result/${id}`);
        misses = 0;
      } catch (e) {
        if (e.status) throw e;
        if (++misses >= 6) throw new Error('Связь с сервером пропала, пока ИИ писал набор. Проверьте интернет и нажмите «Сделать набор» ещё раз.');
        continue;
      }
      if (j.status === 'done') return j.plan;
      if (j.status === 'error') throw new Error(j.detail || 'ИИ не дал ответа. Попробуйте ещё раз.');
      const sec = Math.round((Date.now() - t0) / 1000);
      app.setProgress(el.progress, Math.min(0.9, 0.3 + sec / 200), `ИИ читает текст ролика и собирает набор: ${sec} с. Обычно это до минуты…`);
    }
    throw new Error('ИИ отвечает слишком долго, больше пяти минут. Попробуйте ещё раз чуть позже.');
  }

  /** Запрос не дошёл. Один раз проверяем связь без запроса к ИИ и говорим, в чём дело. */
  async function whyNoLink() {
    if (!navigator.onLine) return 'На этом устройстве сейчас нет интернета. Подключитесь и нажмите «Сделать набор» ещё раз.';
    await sleep(1500);
    try {
      await call('/api/check', {}, 15000);
      return 'Сервер на связи и пароль подходит, но этот запрос оборвался по дороге. Нажмите «Сделать набор» ещё раз.';
    } catch (e) {
      if (e.status === 401) { el.settings.open = true; return 'Сервер на связи, но пароль не подошёл. Проверьте его в настройках ниже.'; }
      if (e.status) return `Сервер на связи, но ответил ошибкой: ${e.message}`;
      return 'Сервер не отвечает. Если включён VPN, попробуйте его выключить (или наоборот включить) и нажмите ещё раз. Если не поможет, сервер, скорее всего, перезапускается: попробуйте через пару минут.';
    }
  }

  el.go.addEventListener('click', async () => {
    if (app.state.busy) return;
    put(LS.key, el.key.value.trim());
    if (!server()) { el.settings.open = true; fail('Впишите адрес сервера в настройках ниже.'); return; }
    if (!get(LS.key)) { el.settings.open = true; fail('Впишите пароль в настройках ниже.'); return; }
    if (/[^\x21-\x7e]/.test(get(LS.key))) { el.settings.open = true; fail('В пароле есть русские буквы или пробел. Похоже, он набран не той раскладкой: переключите клавиатуру на английский и впишите пароль заново в настройках ниже.'); return; }
    el.error.hidden = true;
    app.setBusy(true); el.go.disabled = true;
    app.setProgress(el.progress, 0.3, 'ИИ читает текст ролика и собирает набор. Обычно это до минуты…');
    try {
      kit.segs = buildSegments(app.state.caps);
      kit.duration = app.els.video.duration || kit.segs[kit.segs.length - 1].end + 0.5;
      const body = JSON.stringify({ segments: kit.segs.map((s) => ({ start: +s.start.toFixed(2), end: +s.end.toFixed(2), text: s.text.slice(0, 600) })), duration: kit.duration, language: app.els.lang.value, write_language: el.write.value });
      kit.plan = await askPlan(body);
      // Кусок почти во весь ролик это не нарезка, а тот же ролик.
      kit.plan.clips = (kit.plan.clips || []).filter((c) => { const t = clipTimes(c, kit.segs, kit.duration); return t.end - t.start <= kit.duration * 0.8; });
      kit.shots = new Map();
      kit.urls.forEach((u) => URL.revokeObjectURL(u)); kit.urls = [];
      render();
      el.progress.hidden = true;
      el.settings.open = false;
    } catch (err) {
      if (err.settings) el.settings.open = true;
      fail(err instanceof TypeError || err.name === 'TimeoutError' || err.name === 'AbortError' ? await whyNoLink() : String(err.message || err));
    } finally {
      app.setBusy(false); el.go.disabled = false;
    }
  });

  // ----- Нарезки -----

  function render() {
    const p = kit.plan;
    el.out.hidden = false;
    const none = p.clips.length === 0;
    el.clipsBox.hidden = none;
    el.note.textContent = none
      ? `Нарезок нет: ролик длится ${Math.round(kit.duration)} с, отдельных кусков из него не вырезать. Для нарезок нужен ролик от минуты, лучше 2–3 минуты. Посты и карусель ниже готовы.`
      : (p.clips.length === 1 ? 'Нарезка получилась одна: ролик короткий. ' : '') + (p.clips_note || '');
    el.clips.textContent = '';
    el.allClips.hidden = p.clips.length < 2;
    p.clips.forEach((clip, i) => {
      const { start, end } = clipTimes(clip, kit.segs, kit.duration);
      const card = document.createElement('div');
      card.className = 'kcard';
      const h = document.createElement('b');
      h.textContent = `${i + 1}. ${clip.title}`;
      const meta = document.createElement('p');
      meta.className = 'hint tiny';
      meta.textContent = `${fmt(start)}–${fmt(end)}, ${Math.round(end - start)} с. ${clip.why || ''}`;
      const cap = document.createElement('textarea');
      cap.rows = 2; cap.value = clip.caption || '';
      cap.addEventListener('input', () => { clip.caption = cap.value; });
      const row = document.createElement('div');
      row.className = 'krow';
      const look = button('Посмотреть', () => { app.els.video.currentTime = start; app.els.video.play(); stopAt(end); });
      const make = button('Собрать MP4', () => buildClip(i));
      make.classList.add('primary');
      const link = document.createElement('a');
      link.className = 'btn small'; link.hidden = true; link.textContent = 'Скачать';
      const prog = document.createElement('div');
      prog.className = 'progress'; prog.hidden = true; prog.innerHTML = '<div class="bar"><i></i></div><p></p>';
      row.append(look, make, link);
      card.append(h, meta, cap, row, prog);
      clip._ui = { make, link, prog, start, end };
      el.clips.append(card);
    });
    el.tg.value = p.telegram || '';
    el.ig.value = p.instagram || '';
    el.th.value = p.threads || '';
    el.thNone.hidden = !!p.threads;
    renderSlides();
  }

  function button(text, fn) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn small'; b.textContent = text;
    b.addEventListener('click', fn);
    return b;
  }

  let stopTimer = 0;
  function stopAt(end) {
    cancelAnimationFrame(stopTimer);
    const step = () => {
      if (app.els.video.paused) return;
      if (app.els.video.currentTime >= end) { app.els.video.pause(); return; }
      stopTimer = requestAnimationFrame(step);
    };
    stopTimer = requestAnimationFrame(step);
  }

  async function buildClip(i) {
    const clip = kit.plan.clips[i], ui = clip._ui;
    if (app.state.busy) return false;
    app.setBusy(true); el.go.disabled = true;
    app.els.video.pause();
    ui.link.hidden = true;
    try {
      const subs = app.state.ownSubs;
      const blob = await app.renderVideo(
        (p) => app.setProgress(ui.prog, p, `Собираю нарезку: ${Math.round(p * 100)}%`),
        subs ? app.state.caps : [], app.state.style, app.state.file,
        subs ? app.state.cover : { ...app.state.cover, mode: 'off' },
        { start: ui.start, end: ui.end },
      );
      const url = URL.createObjectURL(blob);
      kit.urls.push(url);
      ui.link.href = url;
      ui.link.download = `${app.baseName()}-narezka-${i + 1}.mp4`;
      ui.link.hidden = false;
      app.setProgress(ui.prog, 1, `Готово, ${(blob.size / 1048576).toFixed(1)} МБ.`);
      return true;
    } catch (err) {
      ui.prog.hidden = true;
      fail(`Не получилось собрать нарезку ${i + 1}: ${err?.message || err}`);
      return false;
    } finally {
      app.setBusy(false); el.go.disabled = false;
    }
  }

  el.allClips.addEventListener('click', async () => {
    for (let i = 0; i < kit.plan.clips.length; i++) {
      if (!kit.plan.clips[i]._ui.link.hidden) continue;
      if (!(await buildClip(i))) break;
    }
  });

  // ----- Посты -----

  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const ta = $(b.dataset.copy);
    try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); }
    const was = b.textContent; b.textContent = 'Скопировано';
    setTimeout(() => { b.textContent = was; }, 1500);
  }));

  // ----- Карусель -----

  for (const [key, th] of Object.entries(THEMES)) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = th.label; b.dataset.v = key;
    b.addEventListener('click', () => { kit.theme = key; put(LS.theme, key); renderSlides(); });
    el.theme.append(b);
  }
  if (!THEMES[kit.theme]) kit.theme = 'dark';
  const color = () => get(LS.color) || app.state.style.accent;
  el.color.addEventListener('input', () => { put(LS.color, el.color.value); kit.plan?.slides.forEach((s) => s._draw?.()); });
  el.colorReset.addEventListener('click', () => { put(LS.color, ''); el.color.value = color(); kit.plan?.slides.forEach((s) => s._draw?.()); });

  /** Моменты ролика, из которых можно взять кадр для слайда i; n-й вариант сдвигает их. */
  function shotTimes(s, i, total, n) {
    const d = kit.duration || 1;
    const seg = Number.isInteger(s.first) && s.first >= 0 ? kit.segs[s.first] : null;
    if (seg && n === 0) { const len = Math.max(0.4, seg.end - seg.start); return [seg.start + len * 0.25, seg.start + len * 0.55, seg.start + len * 0.85]; }
    const base = seg ? seg.start : d * (i + 0.5) / total;
    // Первые нажатия «Другой кадр» берут соседние мгновения того же места (моргнул, смазалось),
    // следующие уходят в другие места ролика.
    if (n > 0 && n <= 4) return [Math.min(d - 0.05, Math.max(0, base + 0.15 + n * 0.45))];
    const t = (base + (n - 4) * d / 5) % d;
    return [t, (t + 0.4) % d, (t + 0.9) % d];
  }

  let shotVideo = null, shotBusy = null;
  /** Берёт кадры для всех слайдов, которым они ещё не взяты, и перерисовывает их. По одному запуску за раз. */
  async function loadShots() {
    while (shotBusy) await shotBusy;
    shotBusy = loadShotsNow().finally(() => { shotBusy = null; });
    return shotBusy;
  }
  async function loadShotsNow() {
    if (!kit.plan || !THEMES[kit.theme].img || !app.state.url) return;
    const slides = kit.plan.slides, plan = kit.plan;
    const open = async () => {
      shotVideo = document.createElement('video');
      shotVideo.muted = true; shotVideo.playsInline = true; shotVideo.preload = 'auto';
      shotVideo._url = shotVideo.src = app.state.url;
      await new Promise((res) => { shotVideo.onloadeddata = res; shotVideo.onerror = res; setTimeout(res, 15000); });
    };
    if (!shotVideo || shotVideo._url !== app.state.url) await open();
    // Самая нижняя из найденных полос вшитых субтитров.
    const band = [...(app.state.oldBands || [])].sort((a, b) => b.top - a.top)[0] || null;
    const d = kit.duration || 1;
    for (let i = 0; i < slides.length; i++) {
      const s = slides[i], n = s._shotN || 0, key = `${i}:${n}`;
      if (!kit.shots.get(key)) {
        let shot = await grabFrame(shotVideo, shotTimes(s, i, slides.length, n), band);
        // Кадр не получился (тёмное место, ролик не успел): пробуем соседние места.
        if (!shot) shot = await grabFrame(shotVideo, [0.5, 1.5, -1.5, 3, -3].map((x) => Math.min(d - 0.1, Math.max(0, shotTimes(s, i, slides.length, 0)[0] + x))), band);
        if (!shot) shot = await grabFrame(shotVideo, [d * (i + 0.5) / slides.length, d * 0.3, d * 0.6], band);
        if (!shot) {
          // Ролик «залип»: открываем его заново и пробуем ещё раз.
          await open();
          shot = await grabFrame(shotVideo, [...shotTimes(s, i, slides.length, n), d * (i + 0.5) / slides.length], band);
        }
        if (plan !== kit.plan) return;
        if (shot) kit.shots.set(key, shot);
      }
      s._draw?.();
    }
    const miss = slides.filter((s, i) => !kit.shots.get(`${i}:${s._shotN || 0}`)).length;
    el.frameMiss.hidden = !miss;
    el.frameMiss.textContent = miss ? `Для ${miss} из ${slides.length} слайдов кадр из ролика взять не получилось, они нарисованы без кадра. Нажмите под таким слайдом «Другой кадр».` : '';
  }

  async function renderSlides() {
    el.theme.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === kit.theme));
    el.color.value = color();
    const th = THEMES[kit.theme], withImg = !!th.img;
    el.frameNote.hidden = !withImg;
    el.frameMiss.hidden = true;
    await Promise.all([document.fonts.load(th.font.replace('{s}', 80), 'Привет Hi'), document.fonts.load('500 46px "Onest"', 'Привет Hi'), document.fonts.load('700 30px "Onest"', 'Привет Hi')]).catch(() => {});
    const slides = kit.plan.slides;
    kit.shots ||= new Map();
    el.slides.textContent = '';
    slides.forEach((s, i) => {
      const box = document.createElement('div');
      box.className = 'kslide';
      const c = document.createElement('canvas');
      c.width = 1080; c.height = 1350;
      const draw = () => drawSlide(c.getContext('2d'), s, i, slides.length, kit.theme, color(), swipeText(), withImg ? kit.shots.get(`${i}:${s._shotN || 0}`) || null : null, s._shiftY || 0);
      s._draw = draw;
      draw();
      const t = document.createElement('input');
      t.type = 'text'; t.value = s.title; t.title = 'Заголовок слайда';
      t.addEventListener('input', () => { s.title = t.value; draw(); });
      const x = document.createElement('textarea');
      x.rows = 2; x.value = s.text; x.title = 'Текст слайда';
      x.addEventListener('input', () => { s.text = x.value; draw(); });
      box.append(c);
      if (withImg) {
        const row = document.createElement('div');
        row.className = 'kshot';
        const other = document.createElement('button');
        other.type = 'button'; other.className = 'btn small'; other.textContent = 'Другой кадр';
        other.addEventListener('click', async () => { s._shotN = ((s._shotN || 0) + 1) % 9; s._shiftY = 0; other.disabled = true; await loadShots(); other.disabled = false; });
        const move = (label, title, step) => {
          const m = document.createElement('button');
          m.type = 'button'; m.className = 'btn small'; m.textContent = label; m.title = title;
          m.addEventListener('click', () => { s._shiftY = Math.max(-0.6, Math.min(0.6, (s._shiftY || 0) + step)); draw(); });
          return m;
        };
        // «Выше» показывает то, что в ролике выше, «Ниже» то, что ниже.
        row.append(other, move('Выше', 'Показать часть кадра повыше', -0.05), move('Ниже', 'Показать часть кадра пониже', 0.05));
        box.append(row);
      }
      box.append(t, x);
      s._canvas = c;
      el.slides.append(box);
    });
    loadShots();
  }

  el.zip.addEventListener('click', async () => {
    const files = [];
    const slides = kit.plan.slides;
    for (let i = 0; i < slides.length; i++) {
      const blob = await new Promise((res) => slides[i]._canvas.toBlob(res, 'image/png'));
      files.push({ name: `karusel-${String(i + 1).padStart(2, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    const txt = (name, text) => { if (text.trim()) files.push({ name, data: new TextEncoder().encode(text.replace(/\n/g, '\r\n')) }); };
    txt('telegram.txt', el.tg.value);
    txt('instagram.txt', el.ig.value);
    txt('threads.txt', el.th.value);
    txt('podpisi-k-narezkam.txt', kit.plan.clips.map((c, i) => `${i + 1}. ${c.title}\n${c.caption}\n`).join('\n'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(makeZip(files));
    a.download = `${app.baseName()}-nabor.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });

  return { refresh, sync, kit };
}
