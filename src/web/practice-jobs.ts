import { suggestRound, type Interview, type Round } from '../practice/rounds';
import { NO_INTERVIEW_STAGES, TERMINAL_KEYS } from './stage-config';

/*
 * Which job the Practice page offers first (ADR 0074). Pure: the one an
 * interview is coming for, by where it stands on the applications board.
 */


export interface PracticeJob {
  id: number;
  /** Title and company, as it is listed. */
  name: string;
  stage: string | null;
  /** Questions were prepared for it. */
  prepared: boolean;
  /** When a round was last held for it, and which kinds were. */
  practisedAt: Date | null;
  held: Round[];
}

/** Interviewing first, then practised lately, then prepared, then the order given; the closed ones last. */
export function rankPracticeJobs<T extends PracticeJob>(jobs: readonly T[]): T[] {
  const step = (job: PracticeJob): number => {
    if (job.stage && TERMINAL_KEYS.includes(job.stage)) return 4;
    if (job.stage && !NO_INTERVIEW_STAGES.includes(job.stage)) return 0;
    if (job.practisedAt) return 1;
    return job.prepared ? 2 : 3;
  };
  return [...jobs].sort((a, b) => step(a) - step(b) || (b.practisedAt?.getTime() ?? 0) - (a.practisedAt?.getTime() ?? 0));
}

export const roundFor = (job: PracticeJob): Interview => suggestRound(job.stage, job.held);
