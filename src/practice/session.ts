import { z } from 'zod';
import type { PrepQuestion } from '../interview/prompts';
import type { SpeechSpans } from './delivery';
import { FOLLOWUPS, followupLine, nextFollowup, type Followup } from './followups';
import type { Round } from './rounds';

/*
 * A round as it goes (ADR 0072). Pure. What is asked now is worked out from
 * what is stored — the question's number and what was said to it — so a page
 * loaded again, or an answer sent twice, meets the same question.
 */

const TurnsSchema = z.array(z.object({ asked: z.enum(FOLLOWUPS).nullable(), text: z.string() })).min(1);

/** What the person said to one question: first to the question itself (`asked` null), then to each follow-up. */
export type Turns = z.infer<typeof TurnsSchema>;

/** The stored column; null for an answer written outside a round. */
export function readTurns(stored: unknown): Turns | null {
  const parsed = TurnsSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** The person's own words to one question, and nothing of the interviewer's. */
export function wordsSaid(turns: Turns): string {
  return turns.map((turn) => turn.text).join('\n\n');
}

/** A later turn's speech put after what is already there: each recording counts from its own start. */
export function joinSpans(before: SpeechSpans | null, next: SpeechSpans | null): SpeechSpans | null {
  if (!before || !next) return before ?? next;
  const shift = before[before.length - 1]!.to - next[0]!.from;
  return [...before, ...next.map((s) => ({ from: s.from + shift, to: s.to + shift }))];
}

export interface RoundState {
  round: Round;
  questions: readonly PrepQuestion[];
  /** The question being asked; past the last one the round is over. */
  topic: number;
  /** What was said to it so far. */
  turns: Turns | null;
}

const GREETING: Record<Round, string> = {
  recruiter: 'Hello, and thanks for making the time. I will ask a few questions about you and this role.',
  behavioral: 'Hello, and thanks for making the time. I would like to hear about your past work, one situation at a time.',
  technical: 'Hello, and thanks for making the time. I will ask how you work and why you do it that way.',
  warmup: 'Hello. Let us warm up with three questions.',
};
const BRIDGES = ['Thank you.', 'All right. Next question.', 'Okay, thank you.'];
const CLOSING = 'That is all from my side. Thank you for your time.';

export interface Asked {
  /** What the interviewer says. */
  say: string;
  /** What stays to be answered, without the greeting; null once the round is over. */
  question: string | null;
  topic: number;
  /** How many times this question was answered already: an answer names it, so the same one sent twice is stored once. */
  turn: number;
}

export function askedNow({ round, questions, topic, turns }: RoundState): Asked {
  const question = questions[topic];
  if (!question) return { say: CLOSING, question: null, topic, turn: 0 };
  const followup = turns && pendingFollowup(question, turns);
  if (turns && followup) return { say: followupLine(followup), question: followupLine(followup), topic, turn: turns.length };
  const lead = topic === 0 ? GREETING[round] : BRIDGES[(topic - 1) % BRIDGES.length]!;
  return { say: `${lead} ${question.question}`, question: question.question, topic, turn: 0 };
}

/** The follow-up the question waits on after what was said, or null when it is done with. */
export function pendingFollowup(question: PrepQuestion, turns: Turns): Followup | null {
  const asked = turns.flatMap((turn) => (turn.asked ? [turn.asked] : []));
  return nextFollowup(question.kind, wordsSaid(turns), asked);
}

/** Whether the words a mark rests on came only once the interviewer asked for more. */
export function cameLater(quote: string | null, turns: Turns | null): boolean {
  if (!quote || !turns || turns.length < 2) return false;
  const fold = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return !` ${fold(turns[0]!.text)} `.includes(` ${fold(quote)} `);
}
