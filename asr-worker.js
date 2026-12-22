// Распознавание речи в отдельном потоке. Звук не покидает устройство:
// модель скачивается один раз и дальше работает из кеша браузера.
import { pipeline, env } from './vendor/transformers.min.js';

env.allowLocalModels = false;

const ortBase = new URL('./vendor/ort/', import.meta.url).href;
const ua = self.navigator.userAgent;
const oldSafari = /^((?!chrome|android).)*safari/i.test(ua) && !('gpu' in self.navigator);
const suffix = oldSafari ? '' : '.asyncify';
env.backends.onnx.wasm.wasmPaths = {
  mjs: `${ortBase}ort-wasm-simd-threaded${suffix}.mjs`,
  wasm: `${ortBase}ort-wasm-simd-threaded${suffix}.wasm`,
};

const MODELS = {
  turbo: 'onnx-community/whisper-large-v3-turbo_timestamped',
  small: 'onnx-community/whisper-small_timestamped',
  base: 'onnx-community/whisper-base_timestamped',
};

let current = null; // { key, pipe, device }

async function gpuInfo() {
  try {
    if (!self.navigator.gpu) return { ok: false };
    const adapter = await self.navigator.gpu.requestAdapter();
    return { ok: !!adapter, f16: !!adapter?.features?.has('shader-f16') };
  } catch { return { ok: false }; }
}

/** Какую модель и в каком виде брать на этом устройстве. */
function choose(quality, gpu) {
  if (gpu.ok) {
    if (quality === 'best' && gpu.f16) return { model: 'turbo', device: 'webgpu', dtype: { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' } };
    return { model: quality === 'best' ? 'small' : 'base', device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } };
  }
  return { model: quality === 'best' ? 'small' : 'base', device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } };
}

async function load(quality, forceWasm) {
  const gpu = forceWasm ? { ok: false } : await gpuInfo();
  const { model, device, dtype } = choose(quality, gpu);
  const key = `${model}:${device}`;
  if (current && current.key === key) return current;
  if (current) { try { await current.pipe.dispose(); } catch { /* ничего */ } current = null; }

  const files = new Map();
  const progress_callback = (e) => {
    if (e.status === 'progress' && e.total) {
      files.set(e.file, [e.loaded, e.total]);
      let loaded = 0, total = 0;
      for (const [l, t] of files.values()) { loaded += l; total += t; }
      self.postMessage({ type: 'download', loaded, total });
    }
  };
  self.postMessage({ type: 'status', stage: 'loading', device });
  const pipe = await pipeline('automatic-speech-recognition', MODELS[model], { device, dtype, progress_callback });
  current = { key, pipe, device };
  return current;
}

async function transcribe({ audio, segments, language, model }) {
  let forceWasm = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { pipe, device } = await load(model, forceWasm);
      self.postMessage({ type: 'status', stage: 'running', device });
      const words = [];
      for (let i = 0; i < segments.length; i++) {
        const [a, b] = segments[i];
        const offset = a / 16000;
        const segEnd = b / 16000;
        const out = await pipe(audio.subarray(a, b), {
          language, task: 'transcribe', return_timestamps: 'word',
          no_repeat_ngram_size: 3, // без этого модель иногда зацикливается на одной фразе
        });
        for (const ch of out.chunks || []) {
          const raw = ch.text || '';
          const text = raw.trim();
          if (!text) continue;
          // Кусок без пробела в начале продолжает предыдущее слово («3» + «.0»).
          const prev = words[words.length - 1];
          if (prev && !/^\s/.test(raw) && prev.start >= offset && /^[\p{P}\p{N}]/u.test(text)) {
            prev.text += text;
            if (ch.timestamp?.[1] != null) prev.end = Math.max(prev.end, Math.min(offset + ch.timestamp[1], segEnd + 0.3));
            continue;
          }
          let s = offset + (ch.timestamp?.[0] ?? 0);
          let e = ch.timestamp?.[1] == null ? s + 0.3 : offset + ch.timestamp[1];
          s = Math.min(s, segEnd);
          e = Math.min(Math.max(e, s + 0.05), segEnd + 0.3);
          words.push({ text, start: s, end: e });
        }
        self.postMessage({ type: 'progress', done: i + 1, total: segments.length, words: words.length });
      }
      self.postMessage({ type: 'result', words, device });
      return;
    } catch (err) {
      if (!forceWasm && current?.device !== 'wasm' && attempt === 0) {
        // Видеокарта не справилась: пробуем ещё раз на процессоре.
        forceWasm = true;
        self.postMessage({ type: 'status', stage: 'fallback' });
        continue;
      }
      self.postMessage({ type: 'error', message: String(err?.message || err) });
      return;
    }
  }
}

self.onmessage = (ev) => {
  if (ev.data?.type === 'transcribe') transcribe(ev.data);
};
