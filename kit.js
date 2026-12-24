// «Набор на неделю»: нарезки, посты и карусель из одного ролика.
// Видео остаётся в браузере. На сервер уходит только текст с отметками времени.

// Адрес сервера по умолчанию. Другой адрес можно вписать в настройках на вкладке.
export const DEFAULT_SERVER = 'https://reel-week-elenal777.waw0.amvera.tech';

const LS = { url: 'kit-url', key: 'kit-key', theme: 'kit-theme', write: 'kit-write' };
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

export const THEMES = {
  dark: { label: 'Тёмная', bg: '#16141b', ink: '#ffffff', soft: '#d9d5e2', mute: '#8d879a', glow: true },
  light: { label: 'Светлая', bg: '#f4efe6', ink: '#1b1a17', soft: '#4a463e', mute: '#8c8577', glow: false },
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

/** Рисует один слайд карусели 1080x1350. */
export function drawSlide(ctx, slide, index, total, themeKey, accent, swipe = 'Листайте дальше') {
  const W = 1080, H = 1350, pad = 84, maxW = W - pad * 2;
  const th = THEMES[themeKey] || THEMES.dark;
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, W, H);
  if (th.glow) {
    const g = ctx.createRadialGradient(W + 60, -60, 0, W + 60, -60, 760);
    g.addColorStop(0, `${accent}55`); g.addColorStop(1, `${accent}00`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W, 18);
  }
  ctx.textBaseline = 'alphabetic';
  const upper = (s) => String(s || '').toUpperCase();
  const title = upper(slide.title), acc = upper(slide.accent).trim();

  // Заголовок: уменьшаем шрифт, пока не уложится в шесть строк.
  let size = index === 0 ? 98 : 88, lines;
  for (;; size -= 6) {
    ctx.font = `700 ${size}px "Unbounded"`;
    lines = wrap(ctx, title, maxW);
    const tooWide = lines.some((l) => ctx.measureText(l).width > maxW);
    if ((lines.length <= 6 && !tooWide) || size <= 44) break;
  }
  const lh = Math.round(size * 1.14);
  ctx.font = '500 46px "Onest"';
  const body = slide.text ? wrap(ctx, slide.text, maxW) : [];
  const blh = 62;
  const kick = slide.kicker ? 70 : 0;
  const total_h = kick + lines.length * lh + (body.length ? 46 + body.length * blh : 0);
  let y = Math.max(120, Math.round((H - 110 - total_h) / 2));

  if (slide.kicker) {
    ctx.font = '700 30px "Onest"';
    ctx.fillStyle = th.glow ? accent : th.mute;
    try { ctx.letterSpacing = '5px'; } catch { /* старый браузер */ }
    ctx.fillText(upper(slide.kicker), pad, y + 30);
    try { ctx.letterSpacing = '0px'; } catch { /* ничего */ }
    y += kick;
  }

  // Какие слова заголовка красить.
  const flat = lines.join(' ');
  let from = -1, to = -1;
  if (acc) { from = flat.indexOf(acc); if (from >= 0) to = from + acc.length; }
  ctx.font = `700 ${size}px "Unbounded"`;
  const space = ctx.measureText(' ').width;
  let pos = 0;
  for (const line of lines) {
    let x = pad;
    y += lh;
    for (const word of line.split(' ')) {
      const hit = pos < to && pos + word.length > from;
      ctx.fillStyle = hit ? (th.glow ? accent : darken(accent)) : th.ink;
      ctx.fillText(word, x, y - Math.round(size * 0.2));
      x += ctx.measureText(word).width + space;
      pos += word.length + 1;
    }
  }
  if (body.length) {
    y += 46;
    ctx.font = '500 46px "Onest"';
    ctx.fillStyle = th.soft;
    for (const line of body) { y += blh; ctx.fillText(line, pad, y - 16); }
  }
  ctx.font = '500 28px "Onest"';
  ctx.fillStyle = th.mute;
  if (index > 0) ctx.fillText(`${index + 1} / ${total}`, pad, H - 64);
  if (index < total - 1 && swipe) {
    ctx.textAlign = 'right';
    ctx.fillStyle = th.glow ? accent : th.ink;
    ctx.font = '700 28px "Onest"';
    ctx.fillText(swipe, W - pad, H - 64);
    ctx.textAlign = 'left';
  }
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
    settings: $('kitSettings'), lang: $('kitLang'), asr: $('kitAsr'), write: $('kitWrite'),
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
    const count = p.clips.length === 1 ? 'Ролик короткий, поэтому нарезка получилась одна. '
      : p.clips.length === 0 ? 'Ролик слишком короткий: отдельных нарезок из него не вышло. Посты и карусель ниже готовы. ' : '';
    el.note.textContent = count + (p.clips_note || '');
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

  async function renderSlides() {
    el.theme.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === kit.theme));
    await Promise.all([document.fonts.load('700 80px "Unbounded"', 'Привет Hi'), document.fonts.load('500 46px "Onest"', 'Привет Hi'), document.fonts.load('700 30px "Onest"', 'Привет Hi')]).catch(() => {});
    const slides = kit.plan.slides;
    el.slides.textContent = '';
    slides.forEach((s, i) => {
      const box = document.createElement('div');
      box.className = 'kslide';
      const c = document.createElement('canvas');
      c.width = 1080; c.height = 1350;
      const draw = () => drawSlide(c.getContext('2d'), s, i, slides.length, kit.theme, app.state.style.accent, swipeText());
      draw();
      const t = document.createElement('input');
      t.type = 'text'; t.value = s.title; t.title = 'Заголовок слайда';
      t.addEventListener('input', () => { s.title = t.value; draw(); });
      const x = document.createElement('textarea');
      x.rows = 2; x.value = s.text; x.title = 'Текст слайда';
      x.addEventListener('input', () => { s.text = x.value; draw(); });
      box.append(c, t, x);
      s._canvas = c;
      el.slides.append(box);
    });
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
