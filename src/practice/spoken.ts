import { interviewLanguage } from '../interview/languages';

/*
 * The languages a round is held in and an answer can be said in (ADR 0071,
 * 0076). Pure. Fewer than an interview is prepared in: each needs the speech
 * model measured in it, and the interviewer's own lines and the rules for
 * what to ask next written for it.
 */

export const SPOKEN = ['en', 'uk'] as const;
export type Spoken = (typeof SPOKEN)[number];

export function spokenLanguage(v: unknown): Spoken | null {
  return SPOKEN.find((code) => code === v) ?? null;
}

export const spokenName = (language: Spoken): string => interviewLanguage(language)!.name;
