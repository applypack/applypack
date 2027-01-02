import type { AnswerMarks } from './anchor';

/*
 * What a round's report leads with (ADR 0072). Pure: read off the marks the
 * answers already have, so the end of a round costs no call of its own.
 */

/** More than this is a list nobody works through. */
const MAX_CHANGES = 3;

export interface ReportAnswer {
  /** The question's place in the round. */
  topic: number;
  marks: AnswerMarks | null;
}

/** How much of what was asked for an answer showed, 0 to 1. */
function shown(marks: AnswerMarks): number {
  const levels = marks.parts.map((part) => part.level ?? 0);
  return levels.reduce<number>((sum, level) => sum + level, 0) / (3 * Math.max(1, levels.length));
}

/** What to work on, the weakest answer first, and the one thing that worked best. */
export function reportLead(answers: readonly ReportAnswer[]): { changes: { topic: number; text: string }[]; worked: { topic: number; text: string } | null } {
  const ranked = answers
    .flatMap(({ topic, marks }) => (marks ? [{ topic, marks, shown: shown(marks) }] : []))
    .sort((a, b) => a.shown - b.shown || a.topic - b.topic);
  const best = [...ranked].reverse().find((a) => a.marks.worked);
  return {
    changes: ranked.filter((a) => a.marks.change).slice(0, MAX_CHANGES).map((a) => ({ topic: a.topic, text: a.marks.change })),
    worked: best?.marks.worked ? { topic: best.topic, text: best.marks.worked } : null,
  };
}
