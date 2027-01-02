/*
 * The checks of practice answers at work in this process (ADR 0070). A check
 * is one model call of half a minute: the tab shows it as it runs, and a
 * press for an answer already being checked starts no second call. In
 * memory — after a restart an unchecked answer simply offers its button again.
 */

export type CheckState = 'checking' | 'failed';

interface Check {
  jobId: number;
  state: CheckState;
  at: number;
}

/** Longer than a check can take: two replies on the slowest engine's clock. A check older than this is one whose process died under it. */
const CHECKING_TTL_MS = 10 * 60_000;
/** How long a failure is remembered for the page to say so. */
const FAILED_TTL_MS = 30 * 60_000;

const checks = new Map<number, Check>();

function live(id: number, now: number): Check | null {
  const check = checks.get(id);
  if (!check) return null;
  if (now - check.at < (check.state === 'checking' ? CHECKING_TTL_MS : FAILED_TTL_MS)) return check;
  checks.delete(id);
  return null;
}

export function checkState(id: number, now = Date.now()): CheckState | null {
  return live(id, now)?.state ?? null;
}

/** Whether any answer of this job is being checked now. */
export function jobChecking(jobId: number, now = Date.now()): boolean {
  return [...checks.keys()].some((id) => {
    const check = live(id, now);
    return check?.jobId === jobId && check.state === 'checking';
  });
}

/**
 * Runs `work` for this answer unless its check is already at work; false then.
 * `work` resolves to whether the answer was marked — anything else, a throw
 * included, is remembered as a failure.
 */
export function startCheck(id: number, jobId: number, work: () => Promise<boolean>, now = Date.now()): boolean {
  if (checkState(id, now) === 'checking') return false;
  checks.set(id, { jobId, state: 'checking', at: now });
  void work()
    .catch(() => false)
    .then((marked) => {
      if (marked) checks.delete(id);
      else checks.set(id, { jobId, state: 'failed', at: Date.now() });
    });
  return true;
}

export function forgetCheck(id: number): void {
  checks.delete(id);
}
