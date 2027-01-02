import type { PrepQuestion, QuestionKind } from '../interview/prompts';
import { questionKeyOf } from './view';

/*
 * What a practice round asks (ADR 0072). Pure. The job's own prepared
 * questions come first, the ones nobody has practised before the rest; the
 * list below fills a round when there are too few, so a round can start on
 * a job nothing was prepared for. The interviewer's words are in the
 * language of the interview and are not translated.
 */

export const ROUNDS = ['recruiter', 'behavioral', 'technical'] as const;
export type Round = (typeof ROUNDS)[number];

export const ROUND_MINUTES = [5, 10, 20] as const;
export type RoundMinutes = (typeof ROUND_MINUTES)[number];
export const DEFAULT_MINUTES: RoundMinutes = 10;

/** A question with its follow-ups takes about this long. */
const MINUTES_A_QUESTION = 2.5;

const KINDS: Record<Round, readonly QuestionKind[]> = {
  recruiter: ['about_you', 'company'],
  behavioral: ['behavioral'],
  technical: ['technical'],
};

const STOCK: Record<Round, readonly (readonly [QuestionKind, string])[]> = {
  recruiter: [
    ['about_you', 'Tell me about yourself and what you are doing now.'],
    ['company', 'What made you interested in this role?'],
    ['about_you', 'Why are you looking for a change now?'],
    ['about_you', 'Which of your recent projects is closest to this job?'],
    ['company', 'What do you know about us, and what would you like to know?'],
    ['about_you', 'What are you best at, and how would your team know it?'],
    ['about_you', 'What kind of work do you want less of?'],
    ['company', 'What would you want to have done here in your first three months?'],
  ],
  behavioral: [
    ['behavioral', 'Tell me about a time something you shipped went wrong. What did you do?'],
    ['behavioral', 'Tell me about a disagreement with a colleague about how to do the work.'],
    ['behavioral', 'Describe a time you had too much to do and not enough time.'],
    ['behavioral', 'Tell me about something you improved that nobody asked you to improve.'],
    ['behavioral', 'Tell me about a decision you would make differently today.'],
    ['behavioral', 'Describe a time you had to learn something quickly to finish a task.'],
    ['behavioral', 'Tell me about a time you had to change somebody’s mind.'],
    ['behavioral', 'Tell me about feedback that was hard to hear. What happened next?'],
  ],
  technical: [
    ['technical', 'Take a system you know well. How does it work, from the request coming in to the answer going out?'],
    ['technical', 'Tell me about a technical choice you made recently. What else did you consider?'],
    ['technical', 'How do you find out why something is slow?'],
    ['technical', 'How do you decide what to test and what not to test?'],
    ['technical', 'How do you release a change that could break something for users?'],
    ['technical', 'Tell me about the hardest bug you have found. How did you find it?'],
    ['technical', 'How do you keep data correct when two things change it at once?'],
    ['technical', 'What would you look at first in a code base you have never seen?'],
  ],
};

export function isRound(v: unknown): v is Round {
  return ROUNDS.some((round) => round === v);
}

export function roundMinutes(v: unknown): RoundMinutes {
  return ROUND_MINUTES.find((minutes) => String(minutes) === v) ?? DEFAULT_MINUTES;
}

/** The round to offer: the one the job's stage calls for, else the one practised least. */
export function suggestRound(stage: string | null, held: readonly Round[]): Round {
  if (stage === 'screen') return 'recruiter';
  if (stage === 'tech') return 'technical';
  const times = (round: Round) => held.filter((r) => r === round).length;
  return [...ROUNDS].sort((a, b) => times(a) - times(b))[0]!;
}

function stockQuestion([kind, question]: readonly [QuestionKind, string]): PrepQuestion {
  return { kind, question, why: '', answer: [], based_on: [], missing: null, unbacked: [], posted: [] };
}

/** The questions of one round, as they will be asked. `practised` holds the keys of questions already answered for this job. */
export function planRound(round: Round, minutes: RoundMinutes, prepared: readonly PrepQuestion[], practised: ReadonlySet<string>): PrepQuestion[] {
  const own = prepared.filter((q) => KINDS[round].includes(q.kind));
  const pool = [...own, ...STOCK[round].map(stockQuestion)];
  const isNew = (q: PrepQuestion) => !practised.has(questionKeyOf(q.question));
  const ranked = [
    ...own.filter(isNew),
    ...pool.slice(own.length).filter(isNew),
    ...pool.filter((q) => !isNew(q)),
  ];
  const seen = new Set<string>();
  const once = ranked.filter((q) => {
    const key = questionKeyOf(q.question);
    return !seen.has(key) && seen.add(key);
  });
  return once.slice(0, Math.ceil(minutes / MINUTES_A_QUESTION));
}
