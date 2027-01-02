// ADR 0025: the board's work columns are user data. This is the pure
// half — parsing the stored JSON, list edits with their guards, and the
// presentation helpers the board derives from the configured order. The
// entry ('applied') and the exits ('rejected'/'ghosted') are fixed; only
// the columns between them are editable. Prisma access lives in settings.ts.

import { z } from 'zod';
import type { MessageKey } from '../i18n/catalog';
import { t } from '../i18n/t';

export interface StageDef {
  key: string;
  label: string;
}

/**
 * A stage the interface names itself: the fixed ones, and the work columns
 * nobody has edited yet. Its label is read from the catalog each time it is
 * asked for, so every page that shows a stage speaks the reader's language
 * without knowing which stages are ours. A stored list is the user's own
 * words: saving one writes the labels down as they read at that moment.
 */
function named(key: string, label: MessageKey): StageDef {
  return {
    key,
    get label() {
      return t(label);
    },
  };
}

/** A stage ApplyPack names in the reader's language, not one the user named: data stays as typed, ours is translated. */
export function wordedStage(stage: StageDef): boolean {
  return typeof Object.getOwnPropertyDescriptor(stage, 'label')?.get === 'function';
}

const ENTRY_STAGE = named('applied', 'stages.applied');
export const TERMINAL_STAGES: StageDef[] = [named('rejected', 'stages.rejected'), named('ghosted', 'stages.ghosted')];
export const TERMINAL_KEYS = TERMINAL_STAGES.map((s) => s.key);

export const DEFAULT_WORK_STAGES: StageDef[] = [
  named('screen', 'stages.default.screen'),
  named('tech', 'stages.default.tech'),
  named('onsite', 'stages.default.onsite'),
  named('offer', 'stages.default.offer'),
];

/** Columns where no interview is being waited for; any other is the person's own step of an interview. */
export const NO_INTERVIEW_STAGES: readonly string[] = ['applied', 'offer', ...TERMINAL_KEYS];

export const MAX_WORK_STAGES = 10;
/** A column's name, at most: the stored list's schema, and the inputs' `maxlength`. */
export const MAX_STAGE_LABEL = 40;
const RESERVED_KEYS = new Set(['applied', 'rejected', 'ghosted', 'unfiled']);

const StageListSchema = z
  .array(
    z.object({
      key: z.string().min(1).max(40).regex(/^[a-z0-9-]+$/),
      label: z.string().min(1).max(MAX_STAGE_LABEL),
    }),
  )
  .max(MAX_WORK_STAGES);

/** Stored JSON → work list; anything invalid falls back to the defaults. */
export function parseStageConfig(value: unknown): StageDef[] {
  if (value == null) return DEFAULT_WORK_STAGES;
  const parsed = StageListSchema.safeParse(value);
  if (!parsed.success) return DEFAULT_WORK_STAGES;
  const seen = new Set<string>();
  const clean = parsed.data.filter((s) => {
    if (RESERVED_KEYS.has(s.key) || seen.has(s.key)) return false;
    seen.add(s.key);
    return true;
  });
  return clean.length > 0 ? clean : DEFAULT_WORK_STAGES;
}

export function slugifyLabel(label: string): string {
  return (
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      // Room for a collision suffix without breaking the 40-char key schema.
      .slice(0, 36)
  );
}

export type StageEditError =
  | 'empty-label'
  | 'duplicate-label'
  | 'limit'
  | 'unknown-key'
  | 'fixed-column'
  | 'too-long'
  | 'last-column';

/**
 * A name the board already gives a column of its own (#646): Applied, the two
 * closed ones and Unfiled, as the reader's language words them or as their
 * keys spell them — "applied" next to Applied is the same column twice.
 */
function namesFixedColumn(label: string): boolean {
  const lower = label.toLowerCase();
  return RESERVED_KEYS.has(slugifyLabel(label)) || [...allStages([]), UNFILED_STAGE].some((s) => s.label.toLowerCase() === lower);
}

/** Why a column may not take this name in this list, if it may not: `except` is the column being renamed. */
function labelRefusal(list: StageDef[], label: string, except?: string): StageEditError | null {
  // Refused, not cut: a flash quoting the name as typed would name a column the board does not show.
  if (label.length > MAX_STAGE_LABEL) return 'too-long';
  const lower = label.toLowerCase();
  return namesFixedColumn(label) || list.some((s) => s.key !== except && s.label.toLowerCase() === lower) ? 'duplicate-label' : null;
}

/** Append a new column; the key is a slug, unique against reserved + used. */
export function addStage(list: StageDef[], label: string): StageDef[] | StageEditError {
  const trimmed = label.trim();
  if (!trimmed) return 'empty-label';
  if (list.length >= MAX_WORK_STAGES) return 'limit';
  const refused = labelRefusal(list, trimmed);
  if (refused) return refused;
  const base = slugifyLabel(trimmed) || 'stage';
  const taken = new Set([...RESERVED_KEYS, ...list.map((s) => s.key)]);
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  return [...list, { key, label: trimmed }];
}

/**
 * The job-count guard lives at the route — this only knows the list. The
 * last work column stays: an empty stored list would read as "use the
 * defaults" and silently resurrect all four.
 */
export function removeStage(list: StageDef[], key: string): StageDef[] | StageEditError {
  const next = list.filter((s) => s.key !== key);
  if (next.length === list.length) return 'unknown-key';
  return next.length === 0 ? 'last-column' : next;
}

/** Swap one step; already at the edge is a no-op, not an error. */
export function moveStage(list: StageDef[], key: string, dir: 'up' | 'down'): StageDef[] {
  const i = list.findIndex((s) => s.key === key);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Label changes; the key never does, so ledger history stays readable. */
export function renameStage(
  list: StageDef[],
  key: string,
  label: string,
): StageDef[] | StageEditError {
  const trimmed = label.trim();
  if (!trimmed) return 'empty-label';
  // Applied, Rejected and Ghosted are not in the editable list, and they are not gone either (#683).
  if (key === ENTRY_STAGE.key || TERMINAL_KEYS.includes(key)) return 'fixed-column';
  if (!list.some((s) => s.key === key)) return 'unknown-key';
  return labelRefusal(list, trimmed, key) ?? list.map((s) => (s.key === key ? { ...s, label: trimmed } : s));
}

/** Ordered board columns: the fixed entry plus the configured work list. */
export function boardStages(work: StageDef[]): StageDef[] {
  return [ENTRY_STAGE, ...work];
}

/**
 * The column for jobs whose stage the board no longer has.
 *
 * A removed column used to strand its jobs: `/applications` asks only for the
 * configured keys, so the cards vanished — invisible, and with no column to
 * drag them out of. The key is reserved, so a user cannot create a second one.
 */
export const UNFILED_STAGE = named('unfiled', 'stages.unfiled');

/** The stages these jobs hold that no column covers. Empty is the normal case. */
export function strandedStages(work: StageDef[], held: readonly (string | null)[]): string[] {
  const known = new Set(allStages(work).map((s) => s.key));
  return [...new Set(held.filter((k): k is string => k !== null && !known.has(k)))];
}

/** Every stage a job can hold, in funnel order. */
export function allStages(work: StageDef[]): StageDef[] {
  return [ENTRY_STAGE, ...work, ...TERMINAL_STAGES];
}

export function labelFor(work: StageDef[], key: string): string {
  return allStages(work).find((s) => s.key === key)?.label ?? key;
}

/** Quick-move preselect: forward through the funnel, the last work column
 *  moves out to rejected, and a terminal card revives into the first work
 *  stage. */
export function nextStageKey(work: StageDef[], current: string): string {
  const board = boardStages(work);
  const i = board.findIndex((s) => s.key === current);
  if (i >= 0 && i < board.length - 1) return board[i + 1]!.key;
  if (i === board.length - 1) return 'rejected';
  return work[0]?.key ?? 'rejected';
}

/**
 * Column accent dot. Applied and the exits keep their fixed colours; work
 * columns cycle a palette. The default list reads hollow info ring, warn,
 * hollow warn ring, ok: pre-ADR-0025 the first was violet, which DESIGN.md
 * keeps for AI spend and the Saved status, so it became the ring of
 * Applied's own info — one step on from it.
 */
const DOT_CYCLE = [
  'border-2 border-info bg-transparent',
  'bg-warn',
  'border-2 border-warn bg-transparent',
  'bg-ok',
  'bg-danger',
  'bg-info',
];

export function dotClassFor(work: StageDef[], key: string): string {
  if (key === ENTRY_STAGE.key) return 'bg-info';
  if (TERMINAL_KEYS.includes(key)) return 'bg-line-strong';
  const i = work.findIndex((s) => s.key === key);
  return DOT_CYCLE[i % DOT_CYCLE.length] ?? 'bg-info';
}
