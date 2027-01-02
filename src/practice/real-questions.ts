import type { PrepQuestion, QuestionKind } from '../interview/prompts';
import { clipText } from '../text-utils';
import { bareQuestion, type Interview } from './rounds';
import { questionKeyOf } from './view';

/*
 * What was asked in a real interview, as the person wrote it down (ADR
 * 0077). Pure: the lines they typed → questions, and where those stand
 * among the ones a round asks.
 */

export const MAX_REAL_CHARS = 4_000;
const MAX_QUESTIONS = 30;
const MAX_QUESTION_CHARS = 300;

/** One question a line, without the number or bullet in front of it, each once. */
export function readQuestionLines(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split('\n')
    .map((line) => clipText(line.replace(/^\s*(?:[-–—•*]|\d{1,2}[.)](?!\d))\s*/, '').trim(), MAX_QUESTION_CHARS))
    .filter((line) => {
      const key = questionKeyOf(line);
      return /\p{L}/u.test(line) && !seen.has(key) && seen.add(key);
    })
    .slice(0, MAX_QUESTIONS);
}

/** What a question is marked as. Of a recruiter's the person is not asked which are about the company: both are marked on the same parts. */
export const kindAsked = (round: Interview): QuestionKind => (round === 'recruiter' ? 'about_you' : round);

export interface RealQuestion {
  question: string;
  kind: string;
}

/**
 * A round's own questions in the order they are tried: asked for this job,
 * then the prepared ones, then asked for another job. A recruiter's stay
 * with their job: most name the company. One that was prepared as well keeps
 * its prepared points.
 */
export function ownQuestions(here: readonly RealQuestion[], prepared: readonly PrepQuestion[], elsewhere: readonly RealQuestion[]): PrepQuestion[] {
  const points = new Map(prepared.map((q) => [questionKeyOf(q.question), q]));
  const real = (q: RealQuestion) => points.get(questionKeyOf(q.question)) ?? bareQuestion(q);
  return [...here.map(real), ...prepared, ...elsewhere.filter((q) => q.kind === 'behavioral' || q.kind === 'technical').map(real)];
}
