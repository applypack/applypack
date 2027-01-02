import type { Spoken } from './spoken';

/*
 * The words a speech model is told to expect (ADR 0071). Pure. Without them
 * it wrote "Microsoft devices" for "microservices"; they come from the
 * question, its prepared points, the comparison's keywords and the resume's
 * skills — never from the answer, which has not been said yet.
 */

/** The model's prompt holds 224 tokens and the words heard before need their share. */
const MAX_TERMS = 60;
const MAX_CHARS = 500;
/** A plain word this long is likely a subject's own ("microservices"), and naming it is what made the model write it. */
const MIN_LONG_WORD = 8;
/** Longer than this it is a phrase, and a phrase teaches the model nothing a word does not. */
const MAX_TERM_CHARS = 40;

/**
 * A word written as a name or a technical term: a capital past its first
 * letter, a digit or a sign inside it, or a capital where no sentence opens.
 */
function nameLike(word: string, opensSentence: boolean): boolean {
  if (word.length < 2 || !/\p{L}/u.test(word) || /^(?:I['’]\p{L}+|e\.g|i\.e)$/u.test(word)) return false;
  return /[\p{N}/+#]|.\p{Lu}|\.\p{L}/u.test(word) || (!opensSentence && /^\p{Lu}/u.test(word));
}

function wordsIn(text: string): { names: string[]; long: string[] } {
  const names: string[] = [];
  const long: string[] = [];
  for (const sentence of text.split(/(?<=[.!?:])\s+|\n+/)) {
    sentence.split(/[\s,;()"“”«»]+/).forEach((raw, i) => {
      const word = raw.replace(/^['’]+|[.!?:'’]+$/g, '');
      if (nameLike(word, i === 0)) names.push(word);
      else if (word.length >= MIN_LONG_WORD) long.push(word.toLowerCase());
    });
  }
  return { names, long };
}

const MAX_LEARNED = 20;
/** Measured: a question's long words help an English answer, and make more of a Ukrainian one wrong. */
const LONG_WORDS_HELP: Record<Spoken, boolean> = { en: true, uk: false };

/** Names the person wrote into an answer that the speech model had heard as something else, the latest answer's first. */
export function learnedTerms(answers: readonly { heard: string; answer: string }[]): string[] {
  const learned = answers.flatMap(({ heard, answer }) => {
    const had = heard.toLowerCase();
    return wordsIn(answer).names.filter((name) => !had.includes(name.toLowerCase()));
  });
  return [...new Set(learned)].slice(0, MAX_LEARNED);
}

export function speechTerms(sources: { question: string; points: readonly string[]; learned: readonly string[]; keywords: readonly string[]; skills: readonly string[]; language: Spoken }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let chars = 0;
  const near = [sources.question, ...sources.points].map(wordsIn);
  for (const raw of [...near.flatMap((w) => w.names), ...sources.learned, ...(LONG_WORDS_HELP[sources.language] ? near.flatMap((w) => w.long) : []), ...sources.keywords, ...sources.skills]) {
    const term = raw.trim();
    const key = term.toLowerCase();
    if (!term || term.length > MAX_TERM_CHARS || seen.has(key)) continue;
    if (out.length === MAX_TERMS || chars + term.length + 2 > MAX_CHARS) break;
    seen.add(key);
    out.push(term);
    chars += term.length + 2;
  }
  return out;
}
