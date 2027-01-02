/*
 * What a page needs before it can hear (ADR 0071): whether this browser can,
 * the worker that holds the model, its download, and why a microphone did not
 * open. The answer box of a job page and a practice round both use it.
 */

const POLL_MS = 1000;
/** A speaking voice reaches about this level: a meter's full width. */
const LOUD = 0.15;

/** 75 → "1:15". */
export function clock(seconds) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** A sound level as the width of a meter. */
export const meterWidth = (level) => `${Math.min(100, (level / LOUD) * 100)}%`;

/** Why the last download ended without the model (practice/speech-store.ts:SpeechProblem). */
export const DOWNLOAD_PROBLEM = {
  space: 'browser.speak.problem.space',
  network: 'browser.speak.problem.network',
  changed: 'browser.speak.problem.changed',
  disk: 'browser.speak.problem.disk',
};

/** What the page says when the microphone did not open. */
export function micProblem(err) {
  if (err?.name === 'NotAllowedError') return 'browser.speak.micBlocked';
  if (err?.name === 'NotFoundError') return 'browser.speak.micMissing';
  return 'browser.speak.micFailed';
}

/** Whether this browser can run the model: a microphone, and a graphics card with 16-bit numbers that is not a software stand-in. */
export async function canHear() {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') return false;
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  return Boolean(adapter?.features.has('shader-f16')) && !adapter.info?.isFallbackAdapter;
}

/** The worker, started on the first press and kept for the visit. */
export function createEars() {
  let worker = null;
  let ready = null;
  let listener = null;
  const stop = () => {
    worker?.terminate();
    worker = ready = null;
  };
  return {
    /** 'ready', 'slow' or 'failed' — the last is told to `onMessage` as well. */
    load() {
      ready ??= new Promise((resolve) => {
        worker = new Worker('/static/practice-ears-worker.mjs', { type: 'module' });
        worker.onerror = () => worker.onmessage({ data: { kind: 'failed', why: 'the worker did not start' } });
        worker.onmessage = ({ data }) => {
          if (data.kind === 'failed') console.warn('speech model:', data.why);
          // The next press starts a new one; this one gives the graphics card back.
          if (data.kind === 'failed' || data.kind === 'slow') stop();
          resolve(data.kind);
          listener?.(data);
        };
        worker.postMessage({ kind: 'load' });
      });
      return ready;
    },
    onMessage(fn) {
      listener = fn;
    },
    /** `message.language` is one of practice/spoken.ts. */
    hear(message) {
      worker?.postMessage(message, [message.samples.buffer]);
    },
  };
}

const post = async (action) => (await fetch(`/practice/speech/${action}`, { method: 'POST' })).json();
export const startDownload = () => post('install');
export const cancelDownload = () => post('cancel');

/** Asks for the model's state every second and hands it on until it is no longer being downloaded. */
export async function watchDownload(onState) {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    try {
      const state = await (await fetch('/practice/speech/state')).json();
      onState(state);
      if (state.status !== 'downloading') return;
    } catch {
      // The dashboard is restarting: ask again.
    }
  }
}
