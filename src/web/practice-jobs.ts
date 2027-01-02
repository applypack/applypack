import type { Round } from '../practice/rounds';
import { suggestRound } from '../practice/rounds';

/*
 * Which job the Practice page offers first (ADR 0074). Pure: the one an
 * interview is coming for, by where it stands on the applications board.
 */

/** Columns where no interview is being waited for (stage-config.ts). */
const NO_INTERVIEW = new Set(['applied', 'rejected', 'ghosted']);
const OVER = new Set(['rejected', 'ghosted']);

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
export function rankPracticeJobs(jobs: readonly PracticeJob[]): PracticeJob[] {
  const step = (job: PracticeJob): number => {
    if (job.stage && OVER.has(job.stage)) return 4;
    if (job.stage && !NO_INTERVIEW.has(job.stage)) return 0;
    if (job.practisedAt) return 1;
    return job.prepared ? 2 : 3;
  };
  return [...jobs].sort((a, b) => step(a) - step(b) || (b.practisedAt?.getTime() ?? 0) - (a.practisedAt?.getTime() ?? 0));
}

export const roundFor = (job: PracticeJob): Round => suggestRound(job.stage, job.held);
