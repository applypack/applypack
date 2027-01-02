/*
 * What a speech model wrote, before anybody reads it (ADR 0071). Pure; the
 * worker imports it, src/web/practice-ears.test.ts tests it.
 */

/** Nobody says more words a second than this; a model that lost the thread writes them. */
const MAX_WORDS_A_SECOND = 5.5;
/**
 * Fewer words a second than this and some may be missing: a model told what
 * to expect at times skips whole sentences (measured: 3 pieces of 19).
 */
const FEW_WORDS_A_SECOND = 1.5;
/** One reading holds this much more than the other when the other skipped something, and not when they only word it differently. */
const MUCH_MORE = 1.25;
/** The same phrase this many times running is the model's loop, not a person. */
const LOOPS = 4;
const MAX_PHRASE = 8;
/** The words just heard, handed to the next piece so a sentence goes on across the cut. */
const CARRIED_WORDS = 25;

const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function loops(words) {
  for (let size = 1; size <= MAX_PHRASE; size++) {
    let run = 0;
    for (let i = size; i < words.length; i++) {
      run = words[i] === words[i - size] ? run + 1 : 0;
      if (run >= size * (LOOPS - 1)) return true;
    }
  }
  return false;
}

/** Whether `text` cannot be what was said in `seconds` of sound. */
export function unlikely(text, seconds) {
  const words = wordsOf(text);
  return words.length > Math.max(3, seconds * MAX_WORDS_A_SECOND) || loops(words);
}

/** Whether a reading made with a prompt is to be made again without one. */
export function doubtful(text, seconds) {
  return unlikely(text, seconds) || wordsOf(text).length < seconds * FEW_WORDS_A_SECOND;
}

/** Of a piece read with a prompt and without, the one to believe; null when neither can be. */
export function chosen(prompted, plain, seconds) {
  if (unlikely(plain, seconds)) return unlikely(prompted, seconds) ? null : prompted;
  return unlikely(prompted, seconds) || wordsOf(plain).length > wordsOf(prompted).length * MUCH_MORE ? plain : prompted;
}

/** What the model is told before a piece: the terms to expect, then the words that came before. */
export function promptText(terms, before) {
  const carried = before.split(/\s+/).filter(Boolean).slice(-CARRIED_WORDS).join(' ');
  return [terms.length > 0 ? `Terms: ${terms.join(', ')}.` : '', carried].filter(Boolean).join(' ');
}

/** The pieces as one answer, in the order they were said; `gap` stands where one could not be heard. */
export function joinHeard(pieces, gap) {
  return pieces.map((text) => text ?? gap).filter(Boolean).join(' ');
}
