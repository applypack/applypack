/*
 * The list of the interviewer's voices at work (ADR 0073): hear one, pick
 * one, fetch or remove the natural one. What is here and what is chosen is
 * the server's to say; which voices the browser has, only the browser knows.
 */
import { t } from './i18n.mjs';
import { companyOf, createVoice, findVoice } from './practice-voice.mjs';

const POLL_MS = 1000;
const MB = 1e6;
/** The same words from every card, so two can be compared. */
const SAMPLE = {
  en: 'Hello, and thanks for making the time. What did you work on last?',
  uk: 'Вітаю, і дякую, що знайшли час. Над чим ви працювали останнім часом?',
};

const post = async (path, body) =>
  (await fetch(`/practice/voice${path}`, { method: 'POST', ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })).json();

/** `state` is routes/practice-voice.ts:loadVoice; `onUse` hears about every change of what speaks. Gives back what plays the samples. */
export async function initVoices(state, language, onUse) {
  const root = document.querySelector('[data-voices]');
  const one = (selector) => root.querySelector(selector);
  // The natural voice's sample is a recording, so it is heard before it is fetched.
  const sample = createVoice({ url: '/static/practice-voice-sample.mp3', language });

  function draw(next) {
    // The natural voice speaks English alone.
    state = language !== 'en' && next.use === 'natural' ? { ...next, use: 'computer' } : next;
    const held = root.contains(document.activeElement) ? document.activeElement : null;
    const { natural } = state;
    onUse(state);
    for (const input of root.querySelectorAll('[name="voice"]')) {
      input.checked = input.value === state.use;
      if (input.value === 'natural') input.disabled = natural.status !== 'installed';
    }
    if (!one('[data-voice="natural"]')) return;
    const going = natural.status === 'downloading';
    one('[data-voice-do="install"]').hidden = natural.status !== 'absent';
    one('[data-voice-do="cancel"]').hidden = !going;
    one('[data-voice-do="remove"]').hidden = natural.status !== 'installed' || !state.fetched;
    const bar = one('[data-voice-bar]');
    bar.hidden = !going;
    if (going && natural.total > 0) {
      bar.max = natural.total;
      bar.value = natural.done;
    } else bar.removeAttribute('value');
    one('[data-voice-line]').textContent = going && natural.total > 0
      ? t('browser.speak.downloading', { done: Math.round(natural.done / MB), total: Math.round(natural.total / MB) })
      : '';
    one('[data-voice-failed]').textContent = natural.failed ? t('browser.voice.failed') : '';
    // The button pressed may be gone: the keyboard goes on from the one that took its place.
    if (held?.hidden) (one('[data-voice-do]:not([hidden])') ?? one('[data-voice-listen="natural"]')).focus();
  }

  /** How many changes were asked for, and the one at work. */
  let asked = 0;
  let posting = Promise.resolve();
  let following = false;

  async function follow() {
    if (following) return;
    following = true;
    while (state.natural.status === 'downloading') {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      const before = asked;
      try {
        const next = await (await fetch('/practice/voice/state')).json();
        if (before === asked) draw(next);
      } catch {
        // The dashboard is restarting: ask again.
      }
    }
    following = false;
  }

  /** Changes go one after another, and only the answer to the last one is drawn. One the server did not take leaves the list as it was. */
  function change(path, body) {
    const mine = ++asked;
    const before = state;
    posting = posting.then(async () => {
      const next = await post(path, body).catch(() => before);
      if (mine !== asked) return;
      draw(next);
      void follow();
    });
  }

  root.addEventListener('change', (event) => {
    const { name, value } = event.target;
    if (name === 'voice' || name === 'speed') change('', { [name]: value });
    // Who hears the next line does not wait for the server.
    if (name === 'voice') onUse({ ...state, use: value });
  });
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (button?.dataset.voiceDo) change(`/${button.dataset.voiceDo}`);
    if (button?.dataset.voiceListen) {
      sample.use({ use: button.dataset.voiceListen, rate: state.rate });
      void sample.say(SAMPLE[language]);
    }
  });

  const facts = one('[data-voice-facts="computer"]');
  const ready = facts.textContent;
  async function drawOwn() {
    const [computer, online] = [await findVoice(language, false), await findVoice(language, true)];
    facts.textContent = computer ? ready : t('browser.voice.none');
    one('[data-voice-listen="computer"]').hidden = !computer;
    one('[data-voice="online"]').hidden = !online;
    if (online) one('[data-voice-facts="online"]').textContent = t('browser.voice.online', { company: companyOf(online) ?? t('browser.voice.maker') });
  }
  await drawOwn();
  // A browser just opened names its voices a few at a time.
  globalThis.speechSynthesis?.addEventListener('voiceschanged', () => void drawOwn());
  draw(state);
  root.hidden = false;
  void follow();
  return sample;
}
