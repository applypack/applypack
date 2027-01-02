import type { QuestionKind } from '../interview/prompts';

/*
 * What an interviewer asks next (ADR 0072). Pure, English only. Chosen from
 * what can be counted in an answer's text, so it comes at once, costs
 * nothing and is the same for the same words. On the ten answers the rules
 * were written against they chose as well as the engines did; a real answer
 * they misread costs one question too many, never a mark.
 */

/** Under this an answer is a headline, whatever it says. */
const SHORT_WORDS = 30;
/** "I <did something>" this many times is a part of one's own. */
const OWN_ACTIONS = 2;
/** An interviewer moves on after this many: a third reads as an interrogation. */
const MAX_FOLLOWUPS = 2;

export const FOLLOWUPS = ['short', 'occasion', 'own_part', 'result', 'tradeoff', 'own_work'] as const;
export type Followup = (typeof FOLLOWUPS)[number];

const SAID: Record<Followup, string> = {
  short: 'Could you tell me a bit more about that?',
  occasion: 'Can you take one specific time that happened, and walk me through it?',
  own_part: 'What was your own part in that, rather than the team’s?',
  result: 'How did it end? What was different afterwards?',
  tradeoff: 'What does that approach cost you, and when would you not use it?',
  own_work: 'Where have you used that yourself?',
};

export function followupLine(key: Followup): string {
  return SAID[key];
}

/** "I" followed by what somebody thinks or saw happen is not something they did. */
const STANCE = new Set('think guess mean believe suppose feel know would could can always usually try was am had have followed watched remember like want'.split(' '));
const NUMBER = '(?:\\d|zero|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand|percent|normal|half)';
const RESULT = [
  new RegExp(`\\b(?:went|dropped|fell|rose|came|cut|reduced|down|back)\\b[^.]{0,40}\\b(?:to|from|under|below|by)\\b[^.]{0,25}\\b${NUMBER}`),
  /\b(?:since then|after that|from then on|as a result|which meant|so now)\b[^.]{0,80}(?:\d|\b(?:zero|no more|not see|never|percent|normal|all of them|every)\b)/,
  /\b(?:zero|no more|no further|did not see it again|never happened again)\b/,
  /\b(?:refunded|recovered|restored)\b[^.]{0,30}\b(?:all|every|\d)/,
];
const OCCASION = /\b(?:last (?:year|spring|summer|autumn|fall|winter|month|week)|years? ago|months? ago|on a (?:mon|tues|wednes|thurs|fri)day|at my last|in my last|in \d{4}|there was (?:an?|this) |once )\b|\b(?:i|we) (?:shipped|released|deployed|pushed|had an?)\b/;
const TRADEOFF = /\b(?:trade-?offs?|downsides?|drawbacks?|instead of|rather than|alternatives?|at the cost|costs? (?:us|you|more)|compared (?:to|with)|the price|not worth|would not use|wouldn't use|depends on)\b/;

function counted(text: string): { words: number; own: number; figures: number; result: boolean; occasion: boolean; tradeoff: boolean } {
  const lower = text.toLowerCase().replace(/’/g, "'");
  const words = lower.match(/[\p{L}\p{N}']+/gu) ?? [];
  return {
    words: words.length,
    own: words.filter((word, i) => word === 'i' && words[i + 1] !== undefined && !STANCE.has(words[i + 1]!)).length,
    figures: words.filter((word) => /\d/.test(word)).length,
    result: RESULT.some((pattern) => pattern.test(lower)),
    occasion: OCCASION.test(lower),
    tradeoff: TRADEOFF.test(lower),
  };
}

/** The follow-up an answer calls for, or null when the interviewer moves on. `asked` holds the ones this question already had. */
export function nextFollowup(kind: QuestionKind, answer: string, asked: readonly Followup[]): Followup | null {
  if (asked.length >= MAX_FOLLOWUPS) return null;
  const c = counted(answer);
  const wanted: readonly (readonly [Followup, boolean])[] =
    kind === 'behavioral'
      ? [
          ['short', c.words < SHORT_WORDS],
          ['occasion', !c.occasion && c.figures === 0],
          ['own_part', c.own < OWN_ACTIONS],
          ['result', !c.result],
        ]
      : kind === 'technical'
        ? [
            ['short', c.words < SHORT_WORDS],
            ['own_work', c.own === 0 && !c.occasion],
            ['tradeoff', !c.tradeoff],
          ]
        : [
            ['short', c.words < SHORT_WORDS],
            ['own_work', c.own < OWN_ACTIONS && c.figures === 0 && kind === 'about_you'],
          ];
  return wanted.find(([key, missing]) => missing && !asked.includes(key))?.[0] ?? null;
}
