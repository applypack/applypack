import { z } from 'zod';

/*
 * How a spoken answer was given, in plain figures (ADR 0071). Pure. Counted
 * from when there was speech and when there was not, and never judged: no
 * verdict on a voice, an accent or a manner, and no count of "um" — the model
 * leaves those out of what it writes, so a count would read zero and be wrong.
 */

/** Four minutes at a span every half a second: more than any answer has. */
const MAX_SPANS = 500;

const SpansSchema = z
  .array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0) }))
  .min(1)
  .max(MAX_SPANS)
  .refine((spans) => spans.every((s, i) => s.to > s.from && (i === 0 || s.from >= spans[i - 1]!.to)));

/** When the person was speaking, in milliseconds from the start of the recording. */
export type SpeechSpans = z.infer<typeof SpansSchema>;

/** The spans a form or a row carries; null for a typed answer and for anything that is not spans. */
export function readSpans(v: unknown): SpeechSpans | null {
  let value = v;
  if (typeof v === 'string') {
    try {
      value = JSON.parse(v);
    } catch {
      return null;
    }
  }
  const parsed = SpansSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface Delivery {
  /** From the first word to the last. */
  seconds: number;
  /** Words over the time spoken, silence left out. */
  wordsPerMinute: number;
  longestPauseSeconds: number;
}

export function deliveryOf(spans: SpeechSpans, words: number): Delivery {
  const spoken = spans.reduce((sum, s) => sum + s.to - s.from, 0);
  const pauses = spans.slice(1).map((s, i) => s.from - spans[i]!.to);
  return {
    seconds: Math.round((spans[spans.length - 1]!.to - spans[0]!.from) / 1000),
    wordsPerMinute: Math.round((words * 60_000) / spoken),
    longestPauseSeconds: Math.round(Math.max(0, ...pauses) / 100) / 10,
  };
}
