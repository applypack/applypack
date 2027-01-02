import { z } from 'zod';
import { unbackedFigures } from '../interview/figures';
import type { QuestionKind } from '../interview/prompts';
import type { PracticeReply } from './prompts';
import { PART_KEYS, partsFor, type Level } from './rubric';

/*
 * What code makes of a check before it is stored (ADR 0070). Pure. A mark is
 * a model's opinion until the answer's own words stand behind it, so every
 * rule a person could be misjudged by lives here, not in the prompt (gotcha
 * 11): a level needs a quote that is in the answer, a point counted as said
 * needs one too, and "wrong" needs a prepared point it contradicts.
 */

/** Under this a quote proves nothing: "we" and "I did" are in every answer. */
const MIN_QUOTE_WORDS = 3;
const MAX_QUOTE_CHARS = 240;

const StoredSchema = z.object({
  parts: z.array(
    z.object({
      part: z.enum(PART_KEYS),
      /** Null: the check gave a level and no words of the answer to rest it on. */
      level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).nullable(),
      quote: z.string().nullable(),
      note: z.string(),
    }),
  ),
  change: z.string(),
  worked: z.string().nullable(),
  said: z.array(z.object({ point: z.string(), quote: z.string() })),
  leftOut: z.array(z.string()),
  claims: z.array(z.object({ said: z.string(), verdict: z.enum(['right', 'wrong', 'check']), why: z.string() })),
  unbacked: z.array(z.string()),
});

export type AnswerMarks = z.infer<typeof StoredSchema>;

/** The stored column; a shape from another version reads as not checked. */
export function readMarks(stored: unknown): AnswerMarks | null {
  const parsed = StoredSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** Letters and digits, lower-cased: a quote that differs by a comma or a capital is still the answer's own. */
function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The quote as it may be shown, or null when the answer does not hold it. */
function located(answer: string, quote: string | null): string | null {
  if (!quote) return null;
  const needle = fold(quote);
  if (needle.split(' ').length < MIN_QUOTE_WORDS || !` ${answer} `.includes(` ${needle} `)) return null;
  // Cut at a word, so the quote is still found in the turn it came from (session.ts:cameLater).
  return quote.length > MAX_QUOTE_CHARS ? quote.slice(0, MAX_QUOTE_CHARS).replace(/\s+\S*$/, '') : quote;
}

export interface SettleContext {
  kind: QuestionKind;
  answer: string;
  /** The question's prepared points, in the order the prompt numbered them. */
  points: readonly string[];
  /** Everything of the person's own, the question and the posting: a figure none of them states is marked. */
  sources: readonly string[];
}

export function settleReview(reply: PracticeReply, ctx: SettleContext): AnswerMarks {
  const answer = fold(ctx.answer);
  const given = new Map(reply.marks.map((mark) => [mark.part, mark]));
  const parts = partsFor(ctx.kind, ctx.points.length > 0).map((part) => {
    const mark = given.get(part);
    if (!mark) return { part, level: null, quote: null, note: '' };
    if (mark.level === 0) return { part, level: 0 as Level, quote: null, note: mark.note };
    const quote = located(answer, mark.quote);
    // A note that describes words the answer does not hold is dropped with its level.
    return quote ? { part, level: mark.level as Level, quote, note: mark.note } : { part, level: null, quote: null, note: '' };
  });

  const said: AnswerMarks['said'] = [];
  const leftOut: string[] = [];
  const seen = new Set<number>();
  for (const row of reply.points) {
    const point = ctx.points[row.n - 1];
    if (point === undefined || seen.has(row.n)) continue;
    seen.add(row.n);
    const quote = row.said ? located(answer, row.quote) : null;
    if (quote) said.push({ point, quote });
    // "Said" with no words to show for it is neither: the person is not told they left it out.
    else if (!row.said) leftOut.push(point);
  }

  const claims =
    ctx.kind === 'technical'
      ? reply.claims.flatMap((claim) => {
          const quote = located(answer, claim.said);
          if (!quote) return [];
          const contradicted = claim.against != null && ctx.points[claim.against - 1] !== undefined;
          return [{ said: quote, verdict: claim.verdict === 'wrong' && !contradicted ? ('check' as const) : claim.verdict, why: claim.why }];
        })
      : [];

  return { parts, change: reply.change, worked: reply.worked, said, leftOut, claims, unbacked: unbackedFigures(ctx.answer, ctx.sources) };
}
