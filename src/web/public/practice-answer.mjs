/*
 * "Answer out loud" under the prepared interview questions (ADR 0071). Each
 * answer form holds an empty place for it; this fills the places from the
 * page's one <template>, where the browser can hear at all. The words land in
 * the form's own answer box as they are said, and from there on a spoken
 * answer is a typed one: the person mends it and sends it.
 */
import { t } from './i18n.mjs';
import { canHear, cancelDownload, clock, createEars, DOWNLOAD_PROBLEM, meterWidth, micProblem, startDownload, watchDownload } from './practice-ears.mjs';
import { joinHeard } from './practice-heard.mjs';
import { openMic } from './practice-mic.mjs';
import { createCutter } from './practice-pieces.mjs';

/** An interview answer runs one to three minutes; at four the recorder stops by itself. */
const MAX_SECONDS = 240;

/** Fills every place on the page. `speech` is the model's state as the server drew it, `language` the interview's. */
export async function init(speech, language) {
  const template = document.getElementById('speak-template');
  const places = [...document.querySelectorAll('[data-speak]')];
  if (!template || places.length === 0) return;
  if (!(await canHear())) {
    for (const place of places) place.textContent = t('browser.speak.noGpu');
    return;
  }

  const ears = createEars();
  const speakers = [];
  /** The place that is recording or writing the last words down: one at a time. */
  let active = null;
  let runs = 0;
  /** The place whose form is being sent: the one answer that is not about to be lost. */
  let sending = null;

  function setSpeech(next) {
    const was = speech.status;
    speech = next;
    for (const speaker of speakers) speaker.drawModel(was);
  }

  // A minute of talking is not thrown away by a stray click on a link.
  window.addEventListener('beforeunload', (event) => {
    if (speakers.some((s) => s !== sending && (s === active || s.unsent()))) event.preventDefault();
    sending = null;
  });

  for (const place of places) {
    place.append(template.content.cloneNode(true));
    speakers.push(createSpeaker(place));
  }
  if (speech.status === 'downloading') void watchDownload(setSpeech);

  function createSpeaker(place) {
    const form = place.closest('form');
    const box = form.elements.answer;
    const send = form.querySelector('button:not([type="button"])');
    const part = (name) => place.querySelector(`[data-part="${name}"]`);
    const line = part('line');
    const terms = JSON.parse(place.dataset.speak);
    /** What the form held before the person spoke: Cancel gives it back. */
    let kept = null;
    /** Spoken here and not sent yet. */
    let unsent = false;
    let mic = null;
    let cutter = null;
    let run = 0;
    /** What was heard, in order: null for a piece nobody could make out. */
    let pieces = [];
    let waiting = 0;
    let spans = null;
    /** Download was pressed here: say so here when it is done. */
    let wanted = false;

    const show = (view) => {
      for (const el of place.querySelectorAll('[data-view]')) el.hidden = el.dataset.view !== view;
    };
    const say = (key, params) => {
      line.textContent = key ? t(key, params) : '';
    };

    function drawModel(was) {
      if (active === speaker) return;
      if (speech.status === 'downloading') {
        part('bar').max = speech.total;
        part('bar').value = speech.done;
        part('progress').textContent = t('browser.speak.downloading', { done: Math.round(speech.done / 1e6), total: Math.round(speech.total / 1e6) });
        show('downloading');
        return;
      }
      if (was === 'downloading') {
        show(wanted && speech.status !== 'installed' && speech.problem ? 'get' : 'offer');
        if (wanted) say(speech.status === 'installed' ? 'browser.speak.installed' : DOWNLOAD_PROBLEM[speech.problem]);
        if (wanted && speech.status === 'installed') part('speak').focus();
        wanted = false;
      }
    }

    function write() {
      box.value = joinHeard(pieces, t('browser.speak.gap'));
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.scrollTop = box.scrollHeight;
    }

    const held = () => ({ answer: box.value, heard: form.elements.heard.value, speech: form.elements.speech.value });
    const fill = (values) => {
      for (const [name, value] of Object.entries(values)) form.elements[name].value = value;
    };

    /** Back to the answer box; `restore` puts what was typed before into it. */
    function leave(key, { restore = false } = {}) {
      mic?.close();
      mic = cutter = null;
      run = 0;
      active = null;
      if (restore) fill(kept);
      box.readOnly = false;
      send.disabled = false;
      show('offer');
      say(key);
      // The button just pressed is hidden now: the keyboard stays here.
      part('speak').focus();
    }

    function hear(samples) {
      if (!samples) return;
      ears.hear({ kind: 'hear', run, n: pieces.length, samples, terms, language });
      pieces.push('');
      waiting++;
    }

    /** Every piece asked for has come back after the person was done. */
    function settle() {
      if (spans === null || waiting > 0) return;
      const text = joinHeard(pieces, t('browser.speak.gap'));
      if (!text) return leave('browser.speak.nothing', { restore: true });
      fill({ heard: text, speech: JSON.stringify(spans) });
      unsent = true;
      leave('browser.speak.check');
      box.focus();
    }

    function onEars(message) {
      if (message.kind === 'failed') {
        // What was heard stays; what was typed before comes back only when nothing was.
        const heard = pieces.some(Boolean);
        return leave('browser.speak.failed', { restore: !heard });
      }
      if (message.kind !== 'heard' || message.run !== run) return;
      pieces[message.n] = message.text;
      waiting--;
      write();
      settle();
    }

    function stop(key) {
      if (!cutter) return;
      const last = cutter.finish();
      mic.close();
      mic = cutter = null;
      hear(last.piece);
      spans = last.spans;
      show('busy');
      say(key ?? 'browser.speak.writing');
      settle();
    }

    async function record() {
      pieces = [];
      waiting = 0;
      spans = null;
      fill({ answer: '', heard: '', speech: '' });
      cutter = createCutter();
      const mine = run;
      show('listening');
      say(null);
      part('clock').textContent = clock(0);
      part('done').focus();
      await mic.listen(
        (frame) => {
          if (run !== mine || !cutter) return;
          hear(cutter.push(frame));
          part('level').style.width = meterWidth(cutter.level());
          part('clock').textContent = clock(cutter.seconds());
          if (cutter.seconds() >= MAX_SECONDS) stop('browser.speak.limit');
        },
        () => stop('browser.speak.micLost'),
      );
    }

    /** The microphone, unless the person cancelled while the browser was asking them for it. */
    async function takeMic() {
      const mine = (run = ++runs);
      const opened = await openMic();
      if (run !== mine) opened.close();
      else mic = opened;
      return run === mine;
    }

    async function speak() {
      if (speech.status !== 'installed') {
        show('get');
        say(null);
        part('download').focus();
        return;
      }
      if (active) return say('browser.speak.oneAtATime');
      active = speaker;
      kept = held();
      box.readOnly = true;
      send.disabled = true;
      show('starting');
      say('browser.speak.starting');
      part('cancelStart').focus();
      ears.onMessage(onEars);
      const mine = runs + 1;
      try {
        if (!(await takeMic())) return;
        const state = await ears.load();
        // Cancelled, or failed, while the model was being read.
        if (run !== mine) return;
        if (state === 'slow') return leave('browser.speak.slow', { restore: true });
        await record();
      } catch (err) {
        if (run === mine) leave(micProblem(err), { restore: true });
      }
    }

    async function again() {
      mic.close();
      mic = cutter = null;
      const mine = runs + 1;
      try {
        if (await takeMic()) await record();
      } catch (err) {
        if (run === mine) leave(micProblem(err), { restore: true });
      }
    }

    part('speak').addEventListener('click', () => void speak());
    part('later').addEventListener('click', () => {
      show('offer');
      say(null);
      box.focus();
    });
    part('download').addEventListener('click', async () => {
      wanted = true;
      say(null);
      try {
        setSpeech(await startDownload());
        void watchDownload(setSpeech);
      } catch {
        say(DOWNLOAD_PROBLEM.network);
      }
    });
    part('cancelDownload').addEventListener('click', async () => {
      wanted = false;
      setSpeech(await cancelDownload().catch(() => speech));
    });
    part('done').addEventListener('click', () => stop());
    part('again').addEventListener('click', () => void again());
    for (const name of ['cancel', 'cancelStart']) {
      part(name).addEventListener('click', () => leave(null, { restore: true }));
    }
    form.addEventListener('submit', () => {
      sending = speaker;
    });

    const speaker = { drawModel, unsent: () => unsent };
    drawModel(speech.status);
    return speaker;
  }
}
