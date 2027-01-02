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
import { initVoices } from './practice-voices.mjs';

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
  const voice = createVoice({
    url: `/practice/${round.id}/voice`,
    language: round.language,
    onFallback: () => say('browser.voice.fellBack'),
  });
  voice.use(round.voice);
  const ears = createEars();
  /** What plays a voice's sample in the list of them. */
  let sample = null;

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
  /** What was said to this question and waits in the box: not sent yet, so a change of mind loses none of it. */
  let said = { heard: '', spans: [] };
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
    if (!leaving && view !== 'over' && (view === 'listening' || view === 'busy' || box.value.trim())) event.preventDefault();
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

  /** Back to typing. */
  function typeInstead(key) {
    stopAll();
    mode = 'type';
    void answer(key);
  }

  /** What was heard goes after what the box holds already. */
  function keepInBox(pieces, spans) {
    const text = joinHeard(pieces, t('browser.speak.gap'));
    // A gap marks a place in an answer: with nothing around it there is none.
    if (!text || (!box.value.trim() && !pieces.some(Boolean))) return;
    box.value = [box.value.trim(), text].filter(Boolean).join(' ');
    // Each recording counts from its own start: the later one goes after the earlier.
    const shift = said.spans.length > 0 && spans.length > 0 ? said.spans.at(-1).to - spans[0].from : 0;
    said = {
      heard: [said.heard, joinHeard(pieces, '')].filter(Boolean).join(' '),
      spans: [...said.spans, ...spans.map((s) => ({ from: s.from + shift, to: s.to + shift }))],
    };
  }

  function stopAll() {
    run++;
    voice.stop();
    recording?.mic?.close();
    recording = null;
  }

  async function listen() {
    setPaused(false);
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
      recording = { run: mine, mic, cutter: createCutter(), pieces: [], waiting: 0, spans: null, then: 'send', forgiven: 0 };
      show('listening');
      say(box.value.trim() ? 'browser.round.kept' : null);
      part('done').focus();
      await mic.listen(onFrame, () => run === mine && finish());
    } catch (err) {
      mic?.close();
      if (run === mine) typeInstead(micProblem(err));
    }
  }

  function hear(samples) {
    if (!samples) return;
    ears.hear({ kind: 'hear', run: recording.run, n: recording.pieces.length, samples, terms: round.terms[asked.topic] ?? [], language: round.language });
    recording.pieces.push(null);
    recording.waiting++;
  }

  function onFrame(frame) {
    const cutter = recording?.cutter;
    if (!cutter || paused) return;
    hear(cutter.push(frame));
    part('level').style.width = meterWidth(cutter.level());
    part('clock').textContent = clock(cutter.seconds());
    const quiet = cutter.quietFor();
    if (quiet < recording.forgiven) recording.forgiven = 0;
    const left = countdown(quiet - recording.forgiven);
    part('countdown').textContent = left === null ? '' : t('browser.round.endingIn', { n: left });
    if (left === 0 || cutter.seconds() >= MAX_SECONDS) finish();
  }

  /** Listening ends and the last piece goes to be written down; `then` is what comes after: 'send', 'type' or 'repeat'. */
  function finish(then = 'send') {
    if (!recording?.cutter) return;
    recording.then = then;
    const last = recording.cutter.finish();
    recording.mic.close();
    recording.cutter = null;
    hear(last.piece);
    recording.spans = last.spans;
    show('busy');
    say('browser.speak.writing');
    settle();
  }

  function settle() {
    if (!recording?.spans || recording.waiting > 0) return;
    const { pieces, spans, then } = recording;
    keepInBox(pieces, spans);
    if (then === 'repeat') return void ask();
    if (then === 'type') return typeInstead(box.value.includes(t('browser.speak.gap')) ? 'browser.round.gap' : null);
    if (!box.value.trim()) return typeInstead('browser.round.nothing');
    submit();
  }

  /** What the box holds is the answer. Only the person knows what stood in a gap: nothing is sent with one in it. */
  function submit() {
    if (box.value.includes(t('browser.speak.gap'))) return typeInstead('browser.round.gap');
    void send(box.value.trim());
  }

  ears.onMessage((message) => {
    if (!recording) return;
    if (message.kind === 'failed') {
      keepInBox(recording.pieces, recording.spans ?? recording.cutter?.finish().spans ?? []);
      return typeInstead('browser.speak.failed');
    }
    if (message.kind !== 'heard' || message.run !== recording.run) return;
    recording.pieces[message.n] = message.text;
    recording.waiting--;
    settle();
  });

  /** `text` null skips the question. The same answer sent twice is stored once: it names the place it was given at. */
  async function send(text) {
    setPaused(false);
    stopAll();
    const mine = run;
    show('busy');
    say('browser.round.sending');
    try {
      const res = await fetch(`/practice/${round.id}/turns`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic: asked.topic, turn: asked.turn, text, heard: said.heard || null, speech: said.spans.length > 0 ? said.spans : null, seconds }),
      });
      if (res.status === 404) return typeInstead('browser.round.gone');
      if (!res.ok) throw new Error(String(res.status));
      const { kept, ...next } = await res.json();
      if (run !== mine) return;
      if (!kept && !next.question) return typeInstead('browser.round.gone');
      asked = next;
      if (!kept) {
        draw();
        return typeInstead('browser.round.movedOn');
      }
      box.value = '';
      said = { heard: '', spans: [] };
    } catch {
      if (run !== mine) return;
      // The words are in the box: Send tries again.
      return typeInstead('browser.round.notSent');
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

  function setPaused(next) {
    paused = next;
    part('pause').textContent = t(paused ? 'browser.round.goOn' : 'browser.round.pause');
    for (const name of ['repeat', 'skip', 'done', 'answerNow', 'typeIt']) part(name).disabled = paused;
  }

  function pause() {
    setPaused(!paused);
    // The silence from before the pause does not end the answer after it.
    if (recording?.cutter) recording.forgiven = recording.cutter.quietFor();
    say(paused ? 'browser.round.paused' : null);
    if (view !== 'asking') return;
    // A sentence is not picked up in the middle: the question is asked again.
    if (paused) stopAll();
    else void ask();
  }

  async function start(how) {
    mode = how;
    sample?.stop();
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
  part('done').addEventListener('click', () => finish());
  part('typeIt').addEventListener('click', () => finish('type'));
  part('sayIt').addEventListener('click', () => {
    mode = 'speak';
    void listen();
  });
  part('form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (box.value.trim()) submit();
  });
  // An emptied box starts a new answer: what was heard before is no part of it.
  box.addEventListener('input', () => {
    if (!box.value.trim()) said = { heard: '', spans: [] };
  });
  part('repeat').addEventListener('click', () => (view === 'listening' ? finish('repeat') : void ask()));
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
  // Nobody is read to who types.
  if (hears) sample = await initVoices(round.voice, round.language, (choice) => voice.use(choice));
  if (speech.status === 'downloading') follow();
}
