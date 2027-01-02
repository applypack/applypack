/*
 * A practice round as it runs (ADR 0072). The server says what is asked and
 * keeps every answer as it comes; this reads the question out, listens or
 * takes what is typed, and sends it. Nothing is lost by a reload: the page
 * comes back at the question it left.
 */
import { t } from './i18n.mjs';
import { canHear, clock, createEars, DOWNLOAD_PROBLEM, meterWidth, micProblem, startDownload, watchDownload } from './practice-ears.mjs';
import { joinHeard } from './practice-heard.mjs';
import { openMic } from './practice-mic.mjs';
import { createCutter } from './practice-pieces.mjs';
import { createVoice } from './practice-voice.mjs';

/** Silence this long ends an answer; people stop for three seconds to think. */
const SILENCE_SECONDS = 4;
const COUNTED_DOWN = 3;
/** As long as one answer is listened to. */
const MAX_SECONDS = 240;

/** What the silence after the person's last word means: null while they are speaking, 3-2-1 before the answer ends, 0 when it has. */
export function countdown(quietFor) {
  const left = Math.ceil(SILENCE_SECONDS - quietFor);
  return left > COUNTED_DOWN ? null : Math.max(0, left);
}

/** `round` is what pages/practice-call.tsx embeds. */
export async function init(round) {
  const part = (name) => document.querySelector(`[data-part="${name}"]`);
  const box = part('box');
  const line = part('line');
  const voice = createVoice();
  const ears = createEars();

  let asked = round.asked;
  let speech = round.speech;
  let hears = false;
  /** 'speak' or 'type': how this person answers now. */
  let mode = 'type';
  let view = 'start';
  let paused = false;
  /** Everything said or sent belongs to one of these; a later one makes the earlier ones stale. */
  let run = 0;
  let recording = null;
  let seconds = round.seconds;
  let leaving = false;

  const say = (key, params) => {
    line.textContent = key ? t(key, params) : '';
  };
  function show(next) {
    view = next;
    for (const el of document.querySelectorAll('[data-view]')) el.hidden = !el.dataset.view.split(' ').includes(next);
    part('controls').hidden = next === 'start' || next === 'over';
    for (const name of ['repeat', 'skip', 'pause']) part(name).disabled = next === 'busy';
  }

  function draw() {
    part('question').textContent = asked.question ?? '';
    part('place').textContent = t('browser.round.place', { n: Math.min(asked.topic + 1, round.total), total: round.total });
  }

  setInterval(() => {
    if (view === 'start' || view === 'over' || paused) return;
    seconds++;
    part('time').textContent = t('browser.round.time', { at: clock(seconds), minutes: round.minutes });
  }, 1000);

  window.addEventListener('beforeunload', (event) => {
    if (!leaving && (view === 'listening' || view === 'busy' || (view === 'typing' && box.value.trim()))) event.preventDefault();
  });

  /** The question as it stands now: read out when the person answers aloud, then theirs to answer. */
  async function ask() {
    stopAll();
    const mine = run;
    draw();
    say(null);
    if (mode === 'speak') {
      show('asking');
      part('answerNow').focus();
      await voice.say(asked.say);
      if (run !== mine) return;
    }
    await answer();
  }

  async function answer(key) {
    if (mode === 'speak') return listen();
    show('typing');
    say(key);
    part('sayIt').hidden = !hears || speech.status !== 'installed';
    box.focus();
  }

  /** Back to typing, with what was heard so far in the box. */
  function typeInstead(key, text = '') {
    stopAll();
    mode = 'type';
    if (text) box.value = text;
    void answer(key);
  }

  function stopAll() {
    run++;
    voice.stop();
    recording?.mic?.close();
    recording = null;
  }

  async function listen() {
    stopAll();
    const mine = run;
    show('busy');
    say('browser.speak.starting');
    let mic;
    try {
      mic = await openMic();
      const state = run === mine ? await ears.load() : null;
      if (run !== mine) return mic.close();
      if (state !== 'ready') {
        mic.close();
        return typeInstead(state === 'slow' ? 'browser.speak.slow' : 'browser.speak.failed');
      }
      recording = { run: mine, mic, cutter: createCutter(), pieces: [], waiting: 0, spans: null };
      show('listening');
      say(null);
      part('done').focus();
      await mic.listen(onFrame, () => run === mine && finish());
    } catch (err) {
      mic?.close();
      if (run === mine) typeInstead(micProblem(err));
    }
  }

  function hear(samples) {
    if (!samples) return;
    ears.hear({ kind: 'hear', run: recording.run, n: recording.pieces.length, samples, terms: round.terms[asked.topic] ?? [] });
    recording.pieces.push('');
    recording.waiting++;
  }

  function onFrame(frame) {
    const cutter = recording?.cutter;
    if (!cutter || paused) return;
    hear(cutter.push(frame));
    part('level').style.width = meterWidth(cutter.level());
    part('clock').textContent = clock(cutter.seconds());
    const left = countdown(cutter.quietFor());
    part('countdown').textContent = left === null ? '' : t('browser.round.endingIn', { n: left });
    if (left === 0 || cutter.seconds() >= MAX_SECONDS) finish();
  }

  /** The person is done: the last piece goes to be written down. */
  function finish() {
    if (!recording?.cutter) return;
    const last = recording.cutter.finish();
    recording.mic.close();
    recording.cutter = null;
    hear(last.piece);
    recording.spans = last.spans;
    show('busy');
    say('browser.speak.writing');
    settle();
  }

  const heardText = () => joinHeard(recording.pieces, t('browser.speak.gap'));

  function settle() {
    if (!recording?.spans || recording.waiting > 0) return;
    const text = heardText();
    if (!text) return typeInstead('browser.round.nothing');
    void send(text, recording.spans);
  }

  ears.onMessage((message) => {
    if (!recording) return;
    if (message.kind === 'failed') return typeInstead('browser.speak.failed', heardText());
    if (message.kind !== 'heard' || message.run !== recording.run) return;
    recording.pieces[message.n] = message.text;
    recording.waiting--;
    settle();
  });

  /** `text` null skips the question. The same answer sent twice is stored once: it names the place it was given at. */
  async function send(text, spans = null) {
    stopAll();
    const mine = run;
    show('busy');
    say('browser.round.sending');
    try {
      const res = await fetch(`/practice/${round.id}/turns`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic: asked.topic, turn: asked.turn, text, speech: spans, seconds }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const next = await res.json();
      if (run !== mine) return;
      asked = next;
      box.value = '';
    } catch {
      if (run !== mine) return;
      // The words stay in the box: Send tries again.
      mode = 'type';
      if (text) box.value = text;
      return void answer('browser.round.notSent');
    }
    if (asked.question) return void ask();
    await over();
  }

  async function over() {
    show('over');
    part('question').textContent = asked.say;
    say(null);
    if (mode === 'speak') await voice.say(asked.say);
    leaving = true;
    location.assign(`/practice/${round.id}`);
  }

  function pause() {
    paused = !paused;
    part('pause').textContent = t(paused ? 'browser.round.goOn' : 'browser.round.pause');
    for (const name of ['repeat', 'skip', 'done', 'answerNow', 'typeIt']) part(name).disabled = paused;
    say(paused ? 'browser.round.paused' : null);
    if (view !== 'asking') return;
    // A sentence is not picked up in the middle: the question is asked again.
    if (paused) stopAll();
    else void ask();
  }

  async function start(how) {
    mode = how;
    // Read while the greeting is said, so the first answer does not wait for it.
    if (mode === 'speak') void ears.load();
    await ask();
  }

  /* ---------- how to answer, before the round starts ---------- */

  function drawModel() {
    const can = hears && speech.status !== 'nowhere';
    part('startAloud').hidden = !can || speech.status !== 'installed';
    part('getModel').hidden = !can || speech.status !== 'absent';
    part('downloading').hidden = speech.status !== 'downloading';
    if (speech.status === 'downloading') {
      part('bar').max = speech.total;
      part('bar').value = speech.done;
      part('progress').textContent = t('browser.speak.downloading', { done: Math.round(speech.done / 1e6), total: Math.round(speech.total / 1e6) });
    }
    say(!hears ? 'browser.speak.noGpu' : speech.problem ? DOWNLOAD_PROBLEM[speech.problem] : null);
  }
  const follow = () =>
    void watchDownload((state) => {
      speech = state;
      if (view === 'start') drawModel();
    });

  part('startAloud').addEventListener('click', () => void start('speak'));
  part('startTyping').addEventListener('click', () => void start('type'));
  part('download').addEventListener('click', async () => {
    try {
      speech = await startDownload();
      drawModel();
      follow();
    } catch {
      say(DOWNLOAD_PROBLEM.network);
    }
  });

  /* ---------- while it runs ---------- */

  part('answerNow').addEventListener('click', () => void listen());
  part('done').addEventListener('click', finish);
  part('typeIt').addEventListener('click', () => typeInstead(null));
  part('sayIt').addEventListener('click', () => {
    // What was typed stays in the box until an answer is sent.
    mode = 'speak';
    void listen();
  });
  part('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = box.value.trim();
    if (text) void send(text);
  });
  part('repeat').addEventListener('click', () => void ask());
  part('skip').addEventListener('click', () => void send(null));
  part('pause').addEventListener('click', pause);
  for (const form of document.querySelectorAll('form[action]')) form.addEventListener('submit', () => (leaving = true));

  // Space is Done wherever the keyboard is, unless it is on something that takes a space itself.
  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || view !== 'listening' || paused || event.target.closest('button, a, input, textarea, select, summary')) return;
    event.preventDefault();
    finish();
  });

  draw();
  show('start');
  hears = await canHear();
  drawModel();
  if (speech.status === 'downloading') follow();
}
