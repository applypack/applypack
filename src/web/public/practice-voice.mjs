/*
 * The interviewer's voice (ADR 0072): one of the voices this computer already
 * has, so the words go nowhere. A browser also lists voices that a company's
 * server speaks; those are never used. The choice is pure and tested from
 * src/web/practice-voice.test.ts.
 */

/** macOS voices that are effects, and the old synthetic set: never an interviewer. */
const NOT_A_PERSON =
  /^(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Wobble|Fred|Good News|Jester|Junior|Kathy|Organ|Superstar|Ralph|Trinoids|Whisper|Zarvox|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/;
/** The better recordings a system offers, best first, then the plain voices that read well. */
const BETTER = [/premium|natural/i, /enhanced/i, /^(?:Samantha|Ava|Allison|Daniel|Karen|Moira)\b|^Microsoft/];

/** The best English voice spoken on this computer, or null. */
export function pickVoice(voices) {
  const rank = (voice) => {
    const better = BETTER.findIndex((pattern) => pattern.test(voice.name));
    return (better === -1 ? BETTER.length : better) + (/^en[-_]US/i.test(voice.lang) ? 0 : 0.5);
  };
  return voices.filter((v) => v.localService && /^en\b/i.test(v.lang.replace('_', '-')) && !NOT_A_PERSON.test(v.name)).sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** A long line is cut off by some browsers; a sentence is not. */
export const sentencesOf = (text) => text.match(/[^.!?]+[.!?]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];

/** A browser may never say that a sentence ended: this is longer than any voice takes over it. */
const waitFor = (sentence) => 3000 + sentence.split(/\s+/).length * 700;
const VOICES_WAIT_MS = 1000;

async function voices() {
  const now = speechSynthesis.getVoices();
  if (now.length > 0) return now;
  await new Promise((resolve) => {
    speechSynthesis.addEventListener('voiceschanged', resolve, { once: true });
    setTimeout(resolve, VOICES_WAIT_MS);
  });
  return speechSynthesis.getVoices();
}

export function createVoice() {
  /** The line being said; a new one, or a stop, ends it. */
  let line = 0;
  const stop = () => {
    line++;
    globalThis.speechSynthesis?.cancel();
  };
  return {
    stop,
    /** Says it and resolves when it is said — at once where this computer has no voice. False when it was stopped. */
    async say(text) {
      stop();
      const mine = line;
      if (!globalThis.speechSynthesis) return true;
      const voice = pickVoice(await voices());
      if (!voice) return mine === line;
      for (const sentence of sentencesOf(text)) {
        if (mine !== line) return false;
        await new Promise((resolve) => {
          const said = new SpeechSynthesisUtterance(sentence);
          said.voice = voice;
          said.lang = voice.lang;
          said.onend = said.onerror = resolve;
          setTimeout(resolve, waitFor(sentence));
          speechSynthesis.speak(said);
        });
      }
      return mine === line;
    },
  };
}
