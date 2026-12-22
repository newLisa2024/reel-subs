import {
  FONTS, PRESETS, DEFAULT_STYLE, groupWords, fixTimes, setCaptionText,
  findCaption, drawCaption, toSRT, splitAtSilence, DEFAULT_COVER, coverRect, applyCover,
} from './captions.js';

const $ = (id) => document.getElementById(id);
const els = {
  drop: $('drop'), file: $('file'), pick: $('pick'), support: $('support'),
  editor: $('editor'), video: $('video'), overlay: $('overlay'), another: $('another'),
  lang: $('lang'), model: $('model'), run: $('run'), asrProgress: $('asrProgress'), asrError: $('asrError'),
  noText: $('noText'), caps: $('caps'),
  presets: $('presets'), font: $('font'), size: $('size'), y: $('y'), words: $('words'),
  color: $('color'), accent: $('accent'), upper: $('upper'), strip: $('strip'), anim: $('anim'),
  cover: $('cover'), coverOpts: $('coverOpts'), cTop: $('cTop'), cH: $('cH'), cW: $('cW'), cLevel: $('cLevel'), cLevelBox: $('cLevelBox'), cHere: $('cHere'),
  sizeV: $('sizeV'), yV: $('yV'), wordsV: $('wordsV'),
  export: $('export'), expProgress: $('expProgress'), expError: $('expError'),
  result: $('result'), download: $('download'), resultInfo: $('resultInfo'), srt: $('srt'),
};

const DEMO = [{ start: 0, end: 1e9, words: [
  { text: 'Так', start: 0, end: 0.1 }, { text: 'выглядят', start: 0, end: 1e9 }, { text: 'субтитры', start: 1e9, end: 1e9 },
] }];

const state = {
  file: null, url: null,
  words: [],          // слова после распознавания, как есть
  caps: [],           // субтитры на экране
  style: loadStyle(),
  cover: { ...DEFAULT_COVER },
  tab: 'speech',
  modelKey: 'best',
  busy: false,
  worker: null,
  dirty: true,
  outUrl: null,
};

function loadStyle() {
  try {
    const s = JSON.parse(localStorage.getItem('subs-style') || 'null');
    if (s && PRESETS[s.preset] && FONTS[s.font]) return { ...DEFAULT_STYLE, ...s };
  } catch { /* ничего */ }
  return { ...DEFAULT_STYLE };
}
function saveStyle() {
  try { localStorage.setItem('subs-style', JSON.stringify(state.style)); } catch { /* ничего */ }
}

// ---------- Проверка браузера ----------

const canExport = typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function';
if (!canExport) {
  els.support.hidden = false;
  els.support.textContent = 'Этот браузер не умеет собирать видео. Откройте страницу в свежем Chrome, Edge, Яндекс Браузере или Safari 26.';
}

// ---------- Загрузка файла ----------

els.pick.addEventListener('click', (e) => { e.stopPropagation(); els.file.click(); });
els.drop.addEventListener('click', () => els.file.click());
els.drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.file.click(); } });
els.file.addEventListener('change', () => { if (els.file.files[0]) openFile(els.file.files[0]); });
for (const ev of ['dragenter', 'dragover']) {
  document.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.add('over'); });
}
for (const ev of ['dragleave', 'drop']) {
  document.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.remove('over'); });
}
document.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (f && !state.busy) openFile(f);
});
els.another.addEventListener('click', () => { if (!state.busy) els.file.click(); });

function openFile(file) {
  if (state.url) URL.revokeObjectURL(state.url);
  clearResult();
  state.file = file;
  state.url = URL.createObjectURL(file);
  state.words = [];
  state.caps = [];
  state.cover = { ...DEFAULT_COVER };
  syncStyleUI();
  els.video.src = state.url;
  els.drop.hidden = true;
  els.editor.hidden = false;
  els.asrError.hidden = true;
  els.expError.hidden = true;
  els.asrProgress.hidden = true;
  els.expProgress.hidden = true;
  renderCaps();
  showTab('speech');
  state.dirty = true;
}

els.video.addEventListener('loadedmetadata', () => {
  const vw = els.video.videoWidth || 1080, vh = els.video.videoHeight || 1920;
  const k = Math.min(1, 1080 / Math.max(vw, vh));
  els.overlay.width = Math.round(vw * k);
  els.overlay.height = Math.round(vh * k);
  state.dirty = true;
});
for (const ev of ['seeked', 'loadeddata', 'pause', 'play']) els.video.addEventListener(ev, () => { state.dirty = true; });
els.video.addEventListener('error', () => {
  if (!state.file) return;
  els.asrError.hidden = false;
  els.asrError.textContent = 'Браузер не смог открыть этот ролик для просмотра. Распознать речь и собрать MP4 всё равно можно попробовать.';
});

// ---------- Вкладки ----------

function showTab(name) {
  state.tab = name;
  state.dirty = true;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === name));
}
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

els.model.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
  state.modelKey = b.dataset.v;
  els.model.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
}));

// ---------- Предпросмотр ----------

const octx = els.overlay.getContext('2d', { willReadFrequently: true });
let lastT = -1;
function tick() {
  const t = els.video.currentTime || 0;
  if (state.dirty || t !== lastT) {
    lastT = t;
    state.dirty = false;
    const W = els.overlay.width, H = els.overlay.height;
    octx.clearRect(0, 0, W, H);
    drawCoverPreview(W, H);
    if (state.caps.length) drawCaption(octx, W, H, t, state.caps, state.style);
    else drawCaption(octx, W, H, 1, DEMO, { ...state.style, anim: false });
    markCurrent(t);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

/** Показывает на предпросмотре, как будет убран старый текст, и рамку области. */
function drawCoverPreview(W, H) {
  const c = state.cover;
  if (c.mode === 'off') return;
  const { x, y, w, h } = coverRect(W, H, c);
  if (c.mode !== 'box' && els.video.readyState >= 2 && els.video.videoWidth) {
    const kx = els.video.videoWidth / W, ky = els.video.videoHeight / H;
    try { octx.drawImage(els.video, x * kx, y * ky, w * kx, h * ky, x, y, w, h); } catch { return; }
  }
  applyCover(octx, W, H, c);
  if (state.tab === 'style' && els.video.paused) {
    octx.save();
    octx.strokeStyle = '#c8ff4d';
    octx.lineWidth = Math.max(2, W / 300);
    octx.setLineDash([W / 60, W / 90]);
    octx.strokeRect(x, y, w, h);
    octx.restore();
  }
}

let nowEl = null;
function markCurrent(t) {
  if (!state.caps.length) return;
  const cap = findCaption(state.caps, t);
  const el = cap ? els.caps.children[state.caps.indexOf(cap)] : null;
  if (el === nowEl) return;
  nowEl?.classList.remove('now');
  nowEl = el;
  el?.classList.add('now');
  if (el && !els.video.paused && document.activeElement?.tagName !== 'INPUT') {
    el.scrollIntoView({ block: 'nearest' });
  }
}

// ---------- Звук из ролика ----------

async function mixToMono16k(ab) {
  let buf = ab;
  if (ab.sampleRate !== 16000) {
    const len = Math.ceil(ab.duration * 16000);
    const off = new OfflineAudioContext(1, len, 16000);
    const src = off.createBufferSource();
    src.buffer = ab;
    src.connect(off.destination);
    src.start();
    buf = await off.startRendering();
  }
  if (buf.numberOfChannels === 1) return buf.getChannelData(0).slice();
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= buf.numberOfChannels;
  return out;
}

async function extractAudio(file) {
  const AC = window.AudioContext || window.webkitAudioContext;
  try {
    const ac = new AC({ sampleRate: 16000 });
    try {
      const ab = await ac.decodeAudioData(await file.arrayBuffer());
      return await mixToMono16k(ab);
    } finally { ac.close(); }
  } catch (first) {
    // Запасной путь: разбираем файл сами.
    const mb = await import('./vendor/mediabunny.min.mjs');
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('В ролике нет звуковой дорожки.');
    const sink = new mb.AudioBufferSink(track);
    const parts = [];
    let rate = 48000, total = 0;
    for await (const { buffer } of sink.buffers()) {
      rate = buffer.sampleRate;
      const mono = new Float32Array(buffer.length);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < d.length; i++) mono[i] += d[i] / buffer.numberOfChannels;
      }
      parts.push(mono);
      total += mono.length;
    }
    if (!total) throw first;
    const ac = new AC();
    const ab = ac.createBuffer(1, total, rate);
    const ch = ab.getChannelData(0);
    let p = 0;
    for (const part of parts) { ch.set(part, p); p += part.length; }
    ac.close();
    return await mixToMono16k(ab);
  }
}

// ---------- Распознавание ----------

function setProgress(box, frac, text) {
  box.hidden = false;
  box.querySelector('i').style.width = `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
  box.querySelector('p').textContent = text;
}
const mb = (n) => `${Math.round(n / 1048576)} МБ`;

function setBusy(v) {
  state.busy = v;
  els.run.disabled = v;
  els.export.disabled = v;
  els.another.disabled = v;
}

els.run.addEventListener('click', async () => {
  if (state.busy || !state.file) return;
  setBusy(true);
  els.asrError.hidden = true;
  try {
    setProgress(els.asrProgress, 0.02, 'Достаю звук из ролика…');
    const audio = await extractAudio(state.file);
    if (audio.length < 1600) throw new Error('В ролике не нашлось звука.');
    const segments = splitAtSilence(audio);
    const words = await recognize(audio, segments);
    if (!words.length) throw new Error('Речь не нашлась. Проверьте язык и попробуйте качество «Точно».');
    state.words = words;
    regroup();
    setProgress(els.asrProgress, 1, `Готово: ${words.length} слов. Проверьте текст на второй вкладке.`);
    showTab('text');
    clearResult();
  } catch (err) {
    els.asrProgress.hidden = true;
    els.asrError.hidden = false;
    els.asrError.textContent = humanError(err);
  } finally {
    setBusy(false);
  }
});

function humanError(err) {
  const m = String(err?.message || err);
  if (/fetch|network|Failed to load|NetworkError/i.test(m)) return 'Не получилось скачать модель распознавания. Проверьте интернет и попробуйте ещё раз.';
  if (/memory|allocation|out of/i.test(m)) return 'Устройству не хватило памяти. Попробуйте качество «Быстро» или закройте лишние вкладки.';
  if (/decode|Unable to decode|EncodingError/i.test(m)) return 'Не получилось прочитать звук из этого файла. Попробуйте MP4.';
  return `Что-то пошло не так: ${m}`;
}

function recognize(audio, segments) {
  return new Promise((resolve, reject) => {
    if (!state.worker) state.worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
    const w = state.worker;
    let device = '';
    w.onerror = (e) => reject(new Error(e.message || 'Не удалось запустить распознавание.'));
    w.onmessage = ({ data }) => {
      if (data.type === 'download') {
        setProgress(els.asrProgress, 0.05 + 0.4 * (data.loaded / data.total), `Скачиваю модель: ${mb(data.loaded)} из ${mb(data.total)}. Это один раз.`);
      } else if (data.type === 'status') {
        if (data.device) device = data.device;
        if (data.stage === 'loading') setProgress(els.asrProgress, 0.05, 'Готовлю модель распознавания…');
        if (data.stage === 'running') setProgress(els.asrProgress, 0.47, device === 'webgpu' ? 'Слушаю ролик…' : 'Слушаю ролик. На этом устройстве это небыстро, подождите…');
        if (data.stage === 'fallback') setProgress(els.asrProgress, 0.05, 'Видеокарта не справилась, пробую по-другому…');
      } else if (data.type === 'progress') {
        setProgress(els.asrProgress, 0.47 + 0.53 * (data.done / data.total), `Слушаю ролик: ${Math.round(100 * data.done / data.total)}%, слов уже ${data.words}`);
      } else if (data.type === 'result') {
        resolve(data.words);
      } else if (data.type === 'error') {
        reject(new Error(data.message));
      }
    };
    w.postMessage({ type: 'transcribe', audio, segments, language: els.lang.value, model: state.modelKey });
  });
}

function regroup() {
  const src = state.caps.length ? state.caps.flatMap((c) => c.words) : state.words;
  const maxWords = state.style.maxWords;
  state.caps = groupWords(src, { maxWords, maxChars: 10 + maxWords * 7 });
  renderCaps();
  state.dirty = true;
}

// ---------- Правка текста ----------

function fmt(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function renderCaps() {
  nowEl = null;
  els.caps.textContent = '';
  els.noText.hidden = state.caps.length > 0;
  const frag = document.createDocumentFragment();
  state.caps.forEach((cap) => {
    const row = document.createElement('div');
    row.className = 'cap';
    const time = document.createElement('button');
    time.type = 'button';
    time.textContent = fmt(cap.start);
    time.title = 'Перейти к этому месту';
    time.addEventListener('click', () => { els.video.currentTime = cap.start + 0.01; });
    const input = document.createElement('input');
    input.type = 'text';
    input.value = cap.words.map((w) => w.text).join(' ');
    input.addEventListener('focus', () => { els.video.pause(); els.video.currentTime = cap.start + 0.01; });
    input.addEventListener('input', () => {
      setCaptionText(cap, input.value);
      state.dirty = true;
      clearResult();
    });
    row.append(time, input);
    frag.append(row);
  });
  els.caps.append(frag);
}

// ---------- Стиль ----------

function drawPresetThumb(canvas, key) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#4a4f63'); g.addColorStop(1, '#2b2e3a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const demo = [{ start: 0, end: 9, words: [{ text: 'Привет', start: 0, end: 9 }, { text: 'мир', start: 9, end: 9 }] }];
  drawCaption(ctx, W, H, 1, demo, { ...DEFAULT_STYLE, ...PRESETS[key], size: 0.3, y: 0.5, anim: false });
}

function buildStyleUI() {
  for (const [key, p] of Object.entries(PRESETS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.key = key;
    const c = document.createElement('canvas');
    c.width = 260; c.height = 120;
    const s = document.createElement('span');
    s.textContent = p.label;
    b.append(c, s);
    b.addEventListener('click', () => {
      Object.assign(state.style, PRESETS[key], { preset: key });
      syncStyleUI(); styleChanged();
    });
    els.presets.append(b);
  }
  for (const [key, f] of Object.entries(FONTS)) {
    const o = document.createElement('option');
    o.value = key; o.textContent = f.label;
    els.font.append(o);
  }
  els.font.addEventListener('change', () => { state.style.font = els.font.value; styleChanged(); });
  els.size.addEventListener('input', () => { state.style.size = els.size.value / 1000; syncStyleUI(); styleChanged(); });
  els.y.addEventListener('input', () => { state.style.y = els.y.value / 100; syncStyleUI(); styleChanged(); });
  els.words.addEventListener('input', () => {
    state.style.maxWords = Number(els.words.value);
    syncStyleUI(); styleChanged();
    if (state.caps.length) regroup();
  });
  els.color.addEventListener('input', () => { state.style.color = els.color.value; styleChanged(); });
  els.accent.addEventListener('input', () => { state.style.accent = els.accent.value; styleChanged(); });
  els.upper.addEventListener('change', () => { state.style.upper = els.upper.checked; styleChanged(); });
  els.strip.addEventListener('change', () => { state.style.stripPunct = els.strip.checked; styleChanged(); });
  els.anim.addEventListener('change', () => { state.style.anim = els.anim.checked; styleChanged(); });
  els.cover.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    const was = state.cover.mode;
    state.cover.mode = b.dataset.v;
    if (was === 'off' && state.cover.mode !== 'off') els.video.pause();
    syncStyleUI(); coverChanged();
  }));
  els.cTop.addEventListener('input', () => { state.cover.top = els.cTop.value / 100; coverChanged(); });
  els.cH.addEventListener('input', () => { state.cover.h = els.cH.value / 100; coverChanged(); });
  els.cW.addEventListener('input', () => { state.cover.w = els.cW.value / 100; coverChanged(); });
  els.cLevel.addEventListener('input', () => { state.cover.level = els.cLevel.value / 100; coverChanged(); });
  els.cHere.addEventListener('click', () => {
    state.style.y = Math.min(0.92, Math.max(0.08, state.cover.top + state.cover.h / 2));
    syncStyleUI(); styleChanged();
  });
  syncStyleUI();
}

function coverChanged() {
  state.dirty = true;
  clearResult();
}

function syncStyleUI() {
  const c = state.cover;
  els.cover.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === c.mode));
  els.coverOpts.hidden = c.mode === 'off';
  els.cLevelBox.hidden = c.mode !== 'erase';
  els.cTop.value = Math.round(c.top * 100);
  els.cH.value = Math.round(c.h * 100);
  els.cW.value = Math.round(c.w * 100);
  els.cLevel.value = Math.round(c.level * 100);
  const s = state.style;
  els.presets.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.key === s.preset));
  els.font.value = s.font;
  els.size.value = Math.round(s.size * 1000);
  els.y.value = Math.round(s.y * 100);
  els.words.value = s.maxWords;
  els.color.value = s.color;
  els.accent.value = s.accent;
  els.upper.checked = s.upper;
  els.strip.checked = s.stripPunct;
  els.anim.checked = s.anim;
  els.sizeV.textContent = String(Math.round(s.size * 1000));
  els.yV.textContent = s.y < 0.4 ? 'сверху' : s.y > 0.6 ? 'снизу' : 'по центру';
  els.wordsV.textContent = String(s.maxWords);
}

function styleChanged() {
  state.dirty = true;
  saveStyle();
  clearResult();
}

async function loadFonts() {
  const list = Object.values(FONTS).map((f) => f.css.replace('{px}', '40'));
  await Promise.all(list.flatMap((f) => [document.fonts.load(f, 'Привет'), document.fonts.load(f, 'Hello')])).catch(() => {});
  els.presets.querySelectorAll('button').forEach((b) => drawPresetThumb(b.querySelector('canvas'), b.dataset.key));
  state.dirty = true;
}

buildStyleUI();
loadFonts();

// ---------- Сборка ролика ----------

function clearResult() {
  if (state.outUrl) { URL.revokeObjectURL(state.outUrl); state.outUrl = null; }
  els.result.hidden = true;
}

function baseName() {
  return (state.file?.name || 'video').replace(/\.[^.]+$/, '');
}

els.srt.addEventListener('click', () => {
  if (!state.caps.length) { showTab('speech'); return; }
  const blob = new Blob([toSRT(fixTimes(state.caps))], { type: 'application/x-subrip' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${baseName()}.srt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

els.export.addEventListener('click', async () => {
  if (state.busy || !state.file) return;
  if (!state.caps.length) { showTab('speech'); return; }
  setBusy(true);
  clearResult();
  els.expError.hidden = true;
  els.video.pause();
  try {
    const blob = await renderVideo((p) => setProgress(els.expProgress, p, `Собираю ролик: ${Math.round(p * 100)}%`));
    state.outUrl = URL.createObjectURL(blob);
    els.download.href = state.outUrl;
    els.download.download = `${baseName()}-subs.mp4`;
    els.resultInfo.textContent = `Готово, ${(blob.size / 1048576).toFixed(1)} МБ. Если поменяете текст или стиль, соберите ролик заново.`;
    els.result.hidden = false;
    setProgress(els.expProgress, 1, 'Ролик собран.');
  } catch (err) {
    els.expProgress.hidden = true;
    els.expError.hidden = false;
    els.expError.textContent = /codec|encode|support|valid/i.test(String(err?.message))
      ? 'Этот браузер не смог перекодировать ролик. Попробуйте свежий Chrome или Edge на компьютере.'
      : `Не получилось собрать ролик: ${err?.message || err}`;
  } finally {
    setBusy(false);
  }
});

export async function renderVideo(onProgress, caps = state.caps, style = state.style, file = state.file, cover = state.cover) {
  const mbn = await import('./vendor/mediabunny.min.mjs');
  await loadFonts();
  fixTimes(caps);
  const input = new mbn.Input({ source: new mbn.BlobSource(file), formats: mbn.ALL_FORMATS });
  const vtrack = await input.getPrimaryVideoTrack();
  if (!vtrack) throw new Error('В файле нет видео.');
  let W = vtrack.displayWidth, H = vtrack.displayHeight;
  const k = Math.min(1, 1920 / Math.max(W, H));
  W = Math.round(W * k / 2) * 2;
  H = Math.round(H * k / 2) * 2;

  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: cover.mode === 'erase' });

  const output = new mbn.Output({
    format: new mbn.Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new mbn.BufferTarget(),
  });
  const conversion = await mbn.Conversion.init({
    input, output,
    video: {
      width: W, height: H, fit: 'fill',
      forceTranscode: true,
      allowTransformationMetadata: false,
      quality: mbn.QUALITY_HIGH,
      processedWidth: W, processedHeight: H,
      process: (sample) => {
        sample.draw(ctx, 0, 0, W, H);
        applyCover(ctx, W, H, cover);
        drawCaption(ctx, W, H, sample.timestamp, caps, style);
        return canvas;
      },
    },
  });
  if (!conversion.isValid) {
    const why = conversion.discardedTracks.map((d) => d.reason).join(', ');
    throw new Error(`codec not supported (${why})`);
  }
  conversion.onProgress = (p) => onProgress(p);
  await conversion.execute();
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}

// Для автоматической проверки страницы.
window.__subs = { state, renderVideo, regroup, showTab, extractAudio };
