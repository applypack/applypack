/*
 * The interviewer's voice (ADR 0072, 0073): one this computer already has,
 * so the words go nowhere; the natural one the person's own Ollama speaks,
 * which comes as sound from the dashboard; or, when the person picked it,
 * one the browser has a company's server speak. The choice of a voice is
 * pure and tested from src/web/practice-call.test.ts.
 */

/** macOS voices that are effects, and the old synthetic set: never an interviewer. */
const NOT_A_PERSON =
  /^(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Wobble|Fred|Good News|Jester|Junior|Kathy|Organ|Superstar|Ralph|Trinoids|Whisper|Zarvox|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/;
/** The better recordings a system offers, best first, then the plain voices that read well. */
const BETTER = [/premium|natural/i, /enhanced/i, /^(?:Samantha|Ava|Allison|Daniel|Karen|Moira)\b|^Microsoft/];

/** The best voice of this computer for a language, or with `online` of a company's server; null when there is none. */
export function pickVoice(voices, language, online = false) {
  const speaks = (voice) => voice.lang.replace('_', '-').toLowerCase().split('-')[0] === language;
  const rank = (voice) => {
    const better = BETTER.findIndex((pattern) => pattern.test(voice.name));
    return (better === -1 ? BETTER.length : better) + (language !== 'en' || /^en[-_]US/i.test(voice.lang) ? 0 : 0.5);
  };
  return voices.filter((v) => v.localService !== online && speaks(v) && !NOT_A_PERSON.test(v.name)).sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** Whose server speaks an online voice, when its name says. */
export const companyOf = (voice) => /^(?:Google|Microsoft)\b/.exec(voice.name)?.[0] ?? null;

/** A long line is cut off by some browsers; a sentence is not. */
export const sentencesOf = (text) => text.match(/[^.!?]+[.!?]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];

/** A browser may never say that a sentence ended: this is longer than any voice takes over it. */
const waitFor = (sentence) => 3000 + sentence.split(/\s+/).length * 700;
const VOICES_WAIT_MS = 1000;
/** How far past its own length a recording may run. */
const STUCK_MS = 3000;

async function voices() {
  if (!globalThis.speechSynthesis) return [];
  const now = speechSynthesis.getVoices();
  if (now.length > 0) return now;
  await new Promise((resolve) => {
    speechSynthesis.addEventListener('voiceschanged', resolve, { once: true });
    setTimeout(resolve, VOICES_WAIT_MS);
  });
  return speechSynthesis.getVoices();
}

export const findVoice = async (language, online) => pickVoice(await voices(), language, online);

/** `url` answers with the line in the natural voice; `onFallback` is told when it did not. */
export function createVoice({ url, language, onFallback = () => {} }) {
  /** The line being said; a new one, or a stop, ends it. */
  let line = 0;
  let choice = { use: 'computer', rate: 1 };
  let sound = null;
  const stop = () => {
    line++;
    globalThis.speechSynthesis?.cancel();
    sound?.end(false);
  };

  /** False when the line did not come as sound. */
  const play = () =>
    new Promise((resolve) => {
      const audio = new Audio(url);
      audio.playbackRate = audio.defaultPlaybackRate = choice.rate;
      let limit;
      const end = (said) => {
        clearTimeout(limit);
        audio.onended = audio.onerror = audio.onpause = audio.onloadedmetadata = null;
        audio.pause();
        sound = null;
        resolve(said);
      };
      sound = { end };
      // Paused from outside the page (a media key), or stuck: the line is over, or the round would wait for it for ever.
      audio.onended = audio.onpause = () => end(true);
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration)) limit = setTimeout(() => end(true), (audio.duration / choice.rate) * 1000 + STUCK_MS);
      };
      audio.onerror = () => end(false);
      audio.play().catch(() => sound?.end === end && end(false));
    });

  async function speak(text, online, mine) {
    const voice = (await findVoice(language, online)) ?? (await findVoice(language, false));
    if (!voice) return;
    for (const sentence of sentencesOf(text)) {
      if (mine !== line) return;
      await new Promise((resolve) => {
        const said = new SpeechSynthesisUtterance(sentence);
        said.voice = voice;
        said.lang = voice.lang;
        said.rate = choice.rate;
        said.onend = said.onerror = resolve;
        setTimeout(resolve, waitFor(sentence));
        speechSynthesis.speak(said);
      });
    }
  }

  return {
    stop,
    /** What speaks from the next line on: `use` and `rate` of routes/practice-voice.ts:loadVoice. */
    use(next) {
      choice = next;
    },
    /** Says it and resolves when it is said — at once where there is no voice to say it. False when it was stopped. */
    async say(text) {
      stop();
      const mine = line;
      if (choice.use === 'natural') {
        if (await play()) return mine === line;
        if (mine !== line) return false;
        onFallback();
      }
      await speak(text, choice.use === 'online', mine);
      return mine === line;
    },
  };
}
