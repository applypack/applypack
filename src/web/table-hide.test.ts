import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnWidths, hideCellsClass, hideHeaderClass, type HideBelow } from './table-hide';
import { WATCHLIST_HIDE, WATCHLIST_WIDTHS } from './pages/watchlist';
import { JOBS_HIDE, JOBS_WIDTHS } from './pages/jobs-list';
import { RUNS_HIDE, RUNS_WIDTHS } from './pages/runs';
import { CANDIDATE_HIDE, CANDIDATE_WIDTHS } from './pages/discovery';
import { AI_PLAN_HIDE, AI_PLAN_WIDTHS } from './pages/ai-plan';
import { ADDED_WIDTHS, PACK_HIDE, PACK_WIDTHS, UNRESOLVED_WIDTHS } from './pages/starter-pack';
import { KEYWORD_HIDE, KEYWORD_WIDTHS } from './pages/resume-match-card';
import { COMPARISON_HIDE, COMPARISON_WIDTHS } from './pages/resume-detail';
import { MUTE_HIDE, MUTE_WIDTHS } from './pages/muted-companies';

test('a column hidden below a breakpoint hides its header and its cells from the same declaration', () => {
  const hide = ['', 'xl', 'lg', '', 'sm', 'sm', ''] as const;
  assert.equal(hideHeaderClass(hide, 0), '');
  assert.equal(hideHeaderClass(hide, 1), 'hidden xl:table-cell');
  assert.equal(hideHeaderClass(hide, 4), 'hidden sm:table-cell');
  assert.equal(
    hideCellsClass(hide),
    '[&_td:nth-child(2)]:hidden xl:[&_td:nth-child(2)]:table-cell ' +
      '[&_td:nth-child(3)]:hidden lg:[&_td:nth-child(3)]:table-cell ' +
      '[&_td:nth-child(5)]:hidden sm:[&_td:nth-child(5)]:table-cell ' +
      '[&_td:nth-child(6)]:hidden sm:[&_td:nth-child(6)]:table-cell',
  );
  assert.equal(hideCellsClass(undefined), '');
  assert.equal(hideHeaderClass(undefined, 3), '');
});

test('a hidden column gives its room to the columns that show', () => {
  const widths = ['w-[24%]', 'w-[12%]', 'w-[24%]'];
  assert.deepEqual(columnWidths(widths, ['', 'md', ''], '', 600), [300, null, 300]);
  assert.deepEqual(columnWidths(widths, ['', 'md', ''], 'md', 600), [240, 120, 240]);
  assert.deepEqual(columnWidths(widths, undefined, 'sm', 600), [240, 120, 240]);
});

test('a column whose width changes from a breakpoint up holds the latest one at or below it, written in any order (#651)', () => {
  const widths = ['', 'xl:w-[14rem] w-[8rem]'];
  assert.deepEqual(columnWidths(widths, undefined, '', 400), [272, 128]);
  assert.deepEqual(columnWidths(widths, undefined, 'lg', 400), [272, 128]);
  assert.deepEqual(columnWidths(widths, undefined, 'xl', 400), [176, 224]);
  assert.throws(() => columnWidths(['w-[8rem] lg:w-24'], undefined, 'xl', 400), /lg:w-24/);
});

test('a column given no width takes what the others leave, and a width it cannot read is an error', () => {
  const widths = ['', 'w-[10%]', 'w-[5rem]'];
  assert.deepEqual(columnWidths(widths, ['', '', 'sm'], '', 400), [360, 40, null]);
  assert.deepEqual(columnWidths(widths, ['', '', 'sm'], 'sm', 400), [280, 40, 80]);
  assert.throws(() => columnWidths(['w-24'], undefined, '', 400), /w-24/);
});

/*
 * The narrowest box a table has from each breakpoint up: the window's width
 * there, less the menu (a 64 px rail from md, 240 px from lg) and the page's
 * gutters (16 / 24 / 32 px a side) — DESIGN.md "Layout". Below sm, a 320 px phone.
 */
const NARROWEST_BOX = { '': 320 - 2 * 16, sm: 640 - 2 * 24, md: 768 - 64 - 2 * 24, lg: 1024 - 240 - 2 * 32, xl: 1280 - 240 - 2 * 32 } as const;
/** A cell's padding at its widest: 16 px a side from sm; 10 px and the row's 14 px edge below it. */
const CELL_PADDING = { '': 24, sm: 32, md: 32, lg: 32, xl: 32 } as const;
const BREAKPOINTS = ['', 'sm', 'md', 'lg', 'xl'] as const;

/** A card's padding and border (`p-5`, 1 px a side): a table inside one has that much less room — a settings section as much, measured. */
const CARD_INSET = 2 * (20 + 1);
/** From lg, Settings puts its tab rail beside the section: 12rem and a 40 px gap. */
const SETTINGS_RAIL = 192 + 40;

/** Each column's room for its content in the narrowest box from `at` up, less `inset`; null for a hidden one. */
const room = (widths: readonly string[], hide: HideBelow | undefined, at: (typeof BREAKPOINTS)[number], inset = 0): (number | null)[] =>
  columnWidths(widths, hide, at, NARROWEST_BOX[at] - inset).map((w) => (w === null ? null : w - CELL_PADDING[at]));
const where = (at: string): string => at || 'phone';

/** The wider of the watchlist's two selects: the alert one's `min-w-[8.75rem]`. */
const SELECT_PX = 140;
/** The widest "Check now" button, measured: the French "Vérifier maintenant". */
const CHECK_NOW_PX = 140;

/*
 * What a control in a column needs, measured in the dashboard's own fonts in
 * English, Ukrainian, French and Spanish (2026-10-19) and in German, Polish
 * and Portuguese (2026-12-14). A badge, a stamp or a
 * button wider than its column draws over the next one, and past the last
 * one it scrolls the table sideways (#612). A badge breaks between words, so
 * its widest word is what it needs.
 */
/** The fit badge at 100. */
const FIT_BADGE_PX = 45;
/** The fit column's header, which hyphenates rather than overflow: the Spanish "Compat." (#651). */
const FIT_HEADER_PX = 56;
/** A job's status badge around its widest word: the Polish "Powiadomiono". */
const STATUS_WORD_PX = 105;
/** A run's badge around its widest word: the Ukrainian "Виконується". */
const RUN_BADGE_WORD_PX = 96;
/**
 * The widest word in a run's name that is not a compound: the Spanish
 * "Descubrimiento". A German compound is wider ("Tageszusammenfassung", 154 px)
 * and hyphenates in its cell, which the page's `lang` lets the browser do.
 */
const RUN_NAME_WORD_PX = 97;
/** A run's start, which does not wrap: the Brazilian "28 de dez., 23:59". */
const STAMP_PX = 117;
/** A run's duration, which does not wrap: the French "123,4 min". */
const DURATION_PX = 71;
/** The widest of a candidate's buttons, which stack: the Ukrainian "Додати до компаній". */
const CANDIDATE_BUTTON_PX = 150;
/** What the column that takes the rest keeps at least: a title, what a run did, a board's name. */
const TITLE_MIN_PX = 180;
const WHAT_HAPPENED_MIN_PX = 120;
const BOARD_MIN_PX = 64;
/** The billing badge around its widest word: the Ukrainian "безкоштовно" (#619). */
const BILLING_WORD_PX = 100;
/** The longest model id the picker offers, in the mono face at 12 px: "claude-haiku-4-5-20251001" (#651). */
const MODEL_ID_PX = 180;
/** The widest word of a task's name: the Spanish "presentación". The Portuguese "apresentação" is 4 px wider and hyphenates on a 320 px phone. */
const TASK_WORD_PX = 87;
/** The widest vendor tag in a starter pack: "SmartRecruiters". */
const ATS_TAG_PX = 109;
/** "Add" over the checkboxes, widest in German: "Auswahl". */
const ADD_HEADER_PX = 54;
/** The widest word over the open jobs: the French "ouvertes". */
const JOBS_HEADER_WORD_PX = 56;
/** The company column's header, widest in German: "Unternehmen". */
const COMPANY_HEADER_PX = 86;
/** The level select around its longest option at 12 px, the chevron and its padding: the German "wünschenswert" (#798). */
const LEVEL_SELECT_PX = 124;
/** A keyword's status badge around its widest word: the French "compétences". */
const KEYWORD_BADGE_WORD_PX = 98;
/** The term column's header, widest in Portuguese: "Palavra-chave". */
const KEYWORD_HEADER_PX = 90;
/** Beside the job page's rail its card is narrower than the screen says: 340 px and a 16 px gap. */
const JOB_RAIL = 340 + 16;
/** A score with its movement beside it, which wraps under it on a phone. */
const SCORE_AND_DELTA_PX = 95;
/** The score column's header where it is not hyphenated, widest in French: "Correspondance". */
const SCORE_HEADER_PX = 105;
/** A draft's version in the mono face: the Brazilian "v12 rascunho". */
const DRAFT_VERSION_PX = 87;
/** When a comparison ran, relative: the French "il y a 12 min". */
const RELATIVE_TIME_PX = 86;
/** The Unmute button, widest in German: "Stummschaltung aufheben". Below sm it wraps, and its widest word is what it needs. */
const UNMUTE_PX = 188;
const UNMUTE_WORD_PX = 125;
/** Over the postings a mute hides, widest in German: "Ausgeblendet". */
const HIDDEN_HEADER_PX = 88;
/** What a muted company's name keeps on a 320 px phone: any language's "Company" but the German, which hyphenates. */
const MUTED_NAME_PX = 65;

test('the watchlist keeps both selects, and its buttons, in columns at least as wide as they are, at every width (#537)', () => {
  for (const at of BREAKPOINTS) {
    const [, selects, , , checkNow] = room(WATCHLIST_WIDTHS, WATCHLIST_HIDE, at);
    assert.ok(typeof selects === 'number', `the selects' column shows from ${at || 'the smallest screen'}`);
    assert.ok(selects >= SELECT_PX, `at ${where(at)} width the selects get ${Math.round(selects)} px`);
    if (checkNow !== null) assert.ok(checkNow! >= CHECK_NOW_PX, `at ${where(at)} width Check now gets ${Math.round(checkNow!)} px`);
  }
});

test('the jobs table keeps the title, the fit and the status in its box at every width (#612)', () => {
  for (const at of BREAKPOINTS) {
    const [title, , , fit, , status] = room(JOBS_WIDTHS, JOBS_HIDE, at);
    assert.ok(title! >= TITLE_MIN_PX, `at ${where(at)} width the title gets ${Math.round(title!)} px`);
    assert.ok(fit! >= FIT_BADGE_PX, `at ${where(at)} width the fit gets ${Math.round(fit!)} px`);
    assert.ok(fit! >= FIT_HEADER_PX, `at ${where(at)} width the fit's header gets ${Math.round(fit!)} px`);
    if (at !== '') assert.ok(status! >= STATUS_WORD_PX, `at ${where(at)} width the status gets ${Math.round(status ?? 0)} px`);
  }
});

test('the runs table keeps the job, its status and what happened in its box at every width (#612)', () => {
  for (const at of BREAKPOINTS) {
    const [job, started, duration, status, what] = room(RUNS_WIDTHS, RUNS_HIDE, at);
    assert.ok(job! >= RUN_NAME_WORD_PX, `at ${where(at)} width the job gets ${Math.round(job!)} px`);
    // Below sm the status rides under the job's name.
    assert.ok((status ?? job!) >= RUN_BADGE_WORD_PX, `at ${where(at)} width the status gets ${Math.round(status ?? job!)} px`);
    if (at !== '') assert.ok(status !== null, `the status has a column from ${at}`);
    if (started != null) assert.ok(started >= STAMP_PX, `at ${where(at)} width the start gets ${Math.round(started)} px`);
    if (duration != null) assert.ok(duration >= DURATION_PX, `at ${where(at)} width the duration gets ${Math.round(duration)} px`);
    assert.ok(what! >= WHAT_HAPPENED_MIN_PX, `at ${where(at)} width what happened gets ${Math.round(what!)} px`);
  }
});

test('the discovered boards keep their buttons in their box at every width (#612)', () => {
  for (const at of BREAKPOINTS) {
    const cols = room(CANDIDATE_WIDTHS, CANDIDATE_HIDE, at);
    assert.ok(cols[0]! >= BOARD_MIN_PX, `at ${where(at)} width the board gets ${Math.round(cols[0]!)} px`);
    assert.ok(cols[5]! >= CANDIDATE_BUTTON_PX, `at ${where(at)} width the buttons get ${Math.round(cols[5]!)} px`);
  }
});

test('the engine table keeps the billing badge and the task in their columns, on /ai and in Settings (#619)', () => {
  for (const at of BREAKPOINTS) {
    const inSettings = CARD_INSET + (at === 'lg' || at === 'xl' ? SETTINGS_RAIL : 0);
    for (const inset of [CARD_INSET, inSettings]) {
      const [task, answered] = room(AI_PLAN_WIDTHS, AI_PLAN_HIDE, at, inset);
      assert.ok(answered! >= BILLING_WORD_PX, `at ${where(at)} width the engine that answers gets ${Math.round(answered!)} px`);
      assert.ok(task! >= TASK_WORD_PX, `at ${where(at)} width the task gets ${Math.round(task!)} px`);
      // Where there is room, a dated model id and the plan badge each keep one line (#651).
      if (at === 'xl') assert.ok(answered! >= MODEL_ID_PX, `at ${where(at)} width the model id gets ${Math.round(answered!)} px`);
    }
  }
});

test('the starter-pack tables fit their card, the board under the name on a phone (#619)', () => {
  for (const at of BREAKPOINTS) {
    for (const [widths, hide] of [[PACK_WIDTHS, PACK_HIDE], [PACK_WIDTHS.slice(1), PACK_HIDE.slice(1)]] as const) {
      const cols = room(widths, hide, at, CARD_INSET);
      const [company, board, jobs] = cols.slice(-3);
      if (cols.length === 4) assert.ok(cols[0]! >= ADD_HEADER_PX, `at ${where(at)} width the checkboxes get ${Math.round(cols[0]!)} px`);
      assert.ok(company! >= COMPANY_HEADER_PX, `at ${where(at)} width the company gets ${Math.round(company!)} px`);
      // Below sm the board rides under the company's name, at the company's width.
      assert.ok((board ?? company!) >= ATS_TAG_PX, `at ${where(at)} width the board gets ${Math.round(board ?? company!)} px`);
      if (at !== '') assert.ok(board !== null && jobs !== null, `the board and the open jobs have columns from ${at}`);
      if (jobs != null) assert.ok(jobs >= JOBS_HEADER_WORD_PX, `at ${where(at)} width the open jobs get ${Math.round(jobs)} px`);
    }
    const [unresolved] = room(UNRESOLVED_WIDTHS, undefined, at, CARD_INSET);
    assert.ok(unresolved! >= COMPANY_HEADER_PX, `at ${where(at)} width an unresolved company gets ${Math.round(unresolved!)} px`);
    const [added, addedBoard] = room(ADDED_WIDTHS, undefined, at, CARD_INSET);
    assert.ok(added! >= COMPANY_HEADER_PX && addedBoard! >= ATS_TAG_PX, `at ${where(at)} width an added row gets ${Math.round(added!)} and ${Math.round(addedBoard!)} px`);
  }
});

test('the keyword table keeps the term, its two controls and the badges in its card at every width (#798)', () => {
  for (const at of BREAKPOINTS) {
    for (const inset of at === 'xl' ? [2, 2 + JOB_RAIL] : [2]) {
      const [term, level, status] = room(KEYWORD_WIDTHS, KEYWORD_HIDE, at, inset);
      assert.ok(term! >= KEYWORD_HEADER_PX, `at ${where(at)} width the term gets ${Math.round(term!)} px`);
      // Below sm the badges ride under the term, at its width.
      assert.ok((status ?? term!) >= KEYWORD_BADGE_WORD_PX, `at ${where(at)} width the status gets ${Math.round(status ?? term!)} px`);
      assert.ok(level! >= LEVEL_SELECT_PX, `at ${where(at)} width the level gets ${Math.round(level!)} px`);
      if (at !== '') assert.ok(status !== null && term! >= TITLE_MIN_PX, `at ${where(at)} width the term gets ${Math.round(term!)} px beside a status column`);
    }
  }
});

test("a resume's comparisons keep the job and its score in their card at every width (#798)", () => {
  for (const at of BREAKPOINTS) {
    const [job, company, version, score, when] = room(COMPARISON_WIDTHS, COMPARISON_HIDE, at, 2);
    assert.ok(job! >= (at === '' ? 130 : TITLE_MIN_PX), `at ${where(at)} width the job gets ${Math.round(job!)} px`);
    assert.ok(score! >= (at === '' ? SCORE_AND_DELTA_PX : SCORE_HEADER_PX), `at ${where(at)} width the score gets ${Math.round(score!)} px`);
    if (company != null) assert.ok(company >= COMPANY_HEADER_PX, `at ${where(at)} width the company gets ${Math.round(company)} px`);
    if (version != null) assert.ok(version >= DRAFT_VERSION_PX, `at ${where(at)} width the version gets ${Math.round(version)} px`);
    if (when != null) assert.ok(when >= RELATIVE_TIME_PX, `at ${where(at)} width the date gets ${Math.round(when)} px`);
  }
});

test('the muted companies keep the name and Unmute in their card at every width (#798)', () => {
  for (const at of BREAKPOINTS) {
    const [company, why, , hidden, unmute] = room(MUTE_WIDTHS, MUTE_HIDE, at, CARD_INSET);
    assert.ok(company! >= (at === '' ? MUTED_NAME_PX : COMPANY_HEADER_PX), `at ${where(at)} width the company gets ${Math.round(company!)} px`);
    assert.ok(unmute! >= (at === '' ? UNMUTE_WORD_PX : UNMUTE_PX), `at ${where(at)} width Unmute gets ${Math.round(unmute!)} px`);
    if (hidden != null) assert.ok(hidden >= HIDDEN_HEADER_PX, `at ${where(at)} width the hidden postings get ${Math.round(hidden)} px`);
    if (why != null) assert.ok(why >= COMPANY_HEADER_PX, `at ${where(at)} width the reason gets ${Math.round(why)} px`);
  }
});
