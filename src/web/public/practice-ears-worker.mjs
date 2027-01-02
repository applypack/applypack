/*
 * The speech model at work (ADR 0071): Whisper large-v3-turbo on WebGPU, in a
 * worker of its own so the meter and the timer keep moving, and because a
 * worker carries its own policy — this file may compile WebAssembly, the
 * page may not. It reads the model from this dashboard and nowhere else, and
 * sends the sound nowhere.
 *
 *   in   { kind: 'load' }
 *        { kind: 'hear', run, n, samples, terms }
 *   out  { kind: 'ready' } · { kind: 'slow' } · { kind: 'failed', why }
 *        { kind: 'heard', run, n, text }   text is null for a piece it could not make out
 */
import { promptText, unlikely } from './practice-heard.mjs';
import { RATE } from './practice-pieces.mjs';

/** whisper-large-v3-turbo's own markers: the library's ready-made pipeline takes no prompt, so the start is built by hand. */
const TOKEN = { prev: 50362, start: 50258, en: 50259, transcribe: 50360, notimestamps: 50364 };
const MAX_NEW_TOKENS = 200;
/** A second of silence costs what a piece costs to read. Over this a machine falls behind the person. */
const TOO_SLOW_MS = 3000;

let hear = null;
/** The recording the words below belong to, and what was heard of it so far. */
let run = null;
let before = '';

async function load() {
  const { env, AutoProcessor, AutoTokenizer, WhisperForConditionalGeneration } = await import('./vendor/transformers.js');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = '/practice/speech/';
  env.useBrowserCache = false;
  // Otherwise the library loads its runtime from a blob: address, which the policy refuses.
  env.useWasmCache = false;
  env.backends.onnx.wasm.wasmPaths = {
    mjs: '/static/vendor/ort-wasm-simd-threaded.asyncify.mjs',
    wasm: '/practice/speech/files/ort-wasm-simd-threaded.asyncify.wasm',
  };
  const processor = await AutoProcessor.from_pretrained('files');
  const tokenizer = await AutoTokenizer.from_pretrained('files');
  const model = await WhisperForConditionalGeneration.from_pretrained('files', {
    dtype: { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' },
    device: 'webgpu',
  });
  return async (samples, prompt) => {
    const told = prompt ? [TOKEN.prev, ...tokenizer.encode(` ${prompt}`, { add_special_tokens: false })] : [];
    const init = [...told, TOKEN.start, TOKEN.en, TOKEN.transcribe, TOKEN.notimestamps];
    const out = await model.generate({ ...(await processor(samples)), decoder_input_ids: init, max_new_tokens: MAX_NEW_TOKENS });
    return tokenizer.decode(Array.from(out.tolist()[0], Number).slice(init.length), { skip_special_tokens: true }).trim();
  };
}

/** The first call also prepares the graphics card; only a second slow one says the machine is slow. */
async function fastEnough() {
  for (let attempt = 0; attempt < 2; attempt++) {
    const started = performance.now();
    await hear(new Float32Array(RATE), '');
    if (performance.now() - started <= TOO_SLOW_MS) return true;
  }
  return false;
}

async function hearPiece({ samples, terms }) {
  const seconds = samples.length / RATE;
  // Heard badly once, it is heard again without the words before it: they are what a loop feeds on.
  for (const words of [before, '']) {
    const text = await hear(samples, promptText(terms, words));
    if (!unlikely(text, seconds)) return text;
  }
  return null;
}

async function answer(message) {
  if (message.kind === 'load') {
    hear ??= await load();
    return self.postMessage({ kind: (await fastEnough()) ? 'ready' : 'slow' });
  }
  if (message.run !== run) {
    run = message.run;
    before = '';
  }
  const text = await hearPiece(message);
  if (text) before = `${before} ${text}`;
  return self.postMessage({ kind: 'heard', run: message.run, n: message.n, text });
}

/** One thing at a time, in the order asked. */
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(() => answer(data)).catch((err) => self.postMessage({ kind: 'failed', why: String(err?.message ?? err) }));
};
