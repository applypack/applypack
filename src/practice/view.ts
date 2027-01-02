import type { PrepQuestion } from '../interview/prompts';
import { hashShortId } from '../text-utils';
import type { AnswerMarks } from './anchor';
import type { SpeechSpans } from './delivery';
import type { Level, PartKey } from './rubric';
import type { Turns } from './session';

/*
 * What the Interview tab shows of the practice answers (ADR 0070). Pure: the
 * attempts under their questions, what the latest one showed, and what
 * changed between two of them — said by code from the stored levels, never
 * asked of a model.
 */

/** One question across preparations: its words, whatever their case and spacing. */
export function questionKeyOf(question: string): string {
  return hashShortId(question.trim().toLowerCase().replace(/\s+/g, ' '));
}

export interface Attempt {
  id: number;
  questionKey: string;
  question: string;
  /** The question's kind and the interview's language as they were when it was answered. */
  kind: string;
  language: string;
  answer: string;
  /** A spoken answer: what the speech model wrote of it, and when the person was speaking. Null when it was typed. */
  heard: string | null;
  speech: SpeechSpans | null;
  /** The round it was given in, and what was said turn by turn; both null for an answer written on the job's page. */
  sessionId: number | null;
  turns: Turns | null;
  /** Null until a check has answered. */
  marks: AnswerMarks | null;
  /** What the person said an earlier check of it got wrong. */
  objection: string | null;
  createdAt: Date;
}

export interface AttemptGroups {
  /** Each prepared question's attempts, newest first. */
  byQuestion: Map<string, Attempt[]>;
  /** Attempts at questions the current preparation no longer asks, newest first. A round's own questions are read in its report. */
  earlier: Attempt[];
}

export function groupAttempts(questions: readonly PrepQuestion[], attempts: readonly Attempt[]): AttemptGroups {
  const asked = new Set(questions.map((q) => questionKeyOf(q.question)));
  const newestFirst = [...attempts].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
  const byQuestion = new Map<string, Attempt[]>();
  const earlier: Attempt[] = [];
  for (const attempt of newestFirst) {
    if (!asked.has(attempt.questionKey)) {
      if (attempt.sessionId === null) earlier.push(attempt);
    }
    else byQuestion.set(attempt.questionKey, [...(byQuestion.get(attempt.questionKey) ?? []), attempt]);
  }
  return { byQuestion, earlier };
}

/** How many of the parts an answer showed at all: a level above Missing that its own words back. */
export function partsShown(marks: AnswerMarks): { shown: number; of: number } {
  return { shown: marks.parts.filter((p) => p.level !== null && p.level > 0).length, of: marks.parts.length };
}

export interface PartChange {
  part: PartKey;
  from: Level | null;
  to: Level | null;
}

/** The parts whose level differs between an earlier check and a later one, in the later one's order. */
export function changedParts(before: AnswerMarks, after: AnswerMarks): PartChange[] {
  const was = new Map(before.parts.map((p) => [p.part, p.level]));
  return after.parts.flatMap((p) => {
    const from = was.get(p.part);
    return from === undefined || from === p.level ? [] : [{ part: p.part, from, to: p.level }];
  });
}
