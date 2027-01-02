import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import type { Profile } from '@prisma/client';
import * as classifierMod from './classifier';
import * as prefilterMod from './classifier-prefilter';
import * as extractMod from './jobs/posting-extract';
import * as resumeMod from './resume/prompts';
import * as verifyMod from './verification/prompts';
import * as screenMod from './screening/prompts';
import * as rubricMod from './screening/rubric';
import * as interviewMod from './interview/prompts';
import * as practiceMod from './practice/prompts';
import { fenceClose, fenceOpen } from './prompt-fence';

/*
 * The F12 guard (ADR 0022). Two rosters are DERIVED — from the modules' own
 * exports and from a walk of src/ — so a prompt builder or an AI call site
 * added later cannot quietly skip the fence. Only the "how do I call it"
 * half is written by hand, because inventing arguments by reflection is the
 * kind of cleverness that breaks on the next signature change.
 */

/* CommonJS output (no "type": "module" in package.json), so __dirname is the src root. */
const SRC = __dirname;
const BUILDER_RE = /^build[A-Za-z]*Prompt$/;

/** Every module that owns a prompt builder. New module → add it here and to CASES. */
const PROMPT_MODULES: Record<string, Record<string, unknown>> = {
  'classifier.ts': classifierMod,
  'classifier-prefilter.ts': prefilterMod,
  'jobs/posting-extract.ts': extractMod,
  'resume/prompts.ts': resumeMod,
  'verification/prompts.ts': verifyMod,
  'screening/prompts.ts': screenMod,
  'interview/prompts.ts': interviewMod,
  'practice/prompts.ts': practiceMod,
};

/**
 * Files allowed to call the provider directly. Each either goes through a
 * builder in CASES, or embeds no outside text at all — the reason is stated
 * so a new entry has to justify itself.
 */
const KNOWN_CALL_SITES: Record<string, string> = {
  'ai-provider.ts': 'the seam itself',
  'ai-runtime.ts': 'the chain that drives the seam',
  'ai-failover.ts': 'the failover loop the chain runs — its callers bring the prompt',
  'ai-json.ts': 'the parse-and-retry wrapper over the seam — its callers bring the prompt',
  'classifier.ts': 'buildClassifyPrompt',
  'classifier-prefilter.ts': 'buildPrefilterPrompt',
  'jobs/posting-extract.ts': 'buildExtractPrompt',
  'resume/brief.ts': 'buildBriefPrompt',
  'resume/match.ts': 'buildMatchPrompt',
  'resume/rewrite.ts': 'buildRewritePrompt',
  'resume/suggestions.ts': 'buildSuggestionsPrompt',
  'resume/scan.ts': 'buildScanPrompt',
  'resume/structure.ts': 'buildStructurePrompt',
  'resume/review.ts': 'buildReviewPrompt',
  'resume/cover-letter.ts': 'buildCoverPrompt',
  'verification/verify.ts': 'buildVerifyPrompt',
  'screening/batch.ts': 'buildScreenPrompt',
  'interview/prep.ts': 'buildInterviewPrompt',
  'practice/review.ts': 'buildPracticePrompt',
  'screening/compare.ts': 'buildComparePrompt',
  'scripts/resume-bench-once.ts': 'bench harness, reuses buildMatchPrompt',
  'scripts/screen-bench-once.ts': 'bench harness, reuses buildScreenPrompt',
  'web/ai-test.ts': 'engine connectivity test — a fixed literal, no outside text',
};

const PROFILE = {
  id: 1,
  name: 'Backend',
  seniority: ['senior'],
  stackRequired: ['php'],
  roleTypes: ['backend'],
  stackNiceToHave: [],
  stackExclude: [],
  countries: ['US'],
  regions: [],
  workplace: ['REMOTE'],
  onsiteCities: [],
  minSalaryUsd: 0,
  notes: '',
} as unknown as Profile;

/* A second search, so the multi-profile builders are fenced under the shape
   they actually run in — one search is the degenerate case, not the contract. */
const PROFILE_2 = { ...PROFILE, id: 7, name: 'QA', stackRequired: ['playwright'] } as Profile;

const RESUME = 'RESUME-NEEDLE';
const DESC = 'POSTING-NEEDLE';
const JOB = { title: 'TITLE-NEEDLE', companyName: 'COMPANY-NEEDLE', location: 'LOC-NEEDLE', description: DESC };
/* Through the schema, the way a stored brief reaches the builders (ADR 0044). */
const BRIEF = resumeMod.BriefSchema.parse({
  role: { posted_title: 'ROLENAME-NEEDLE', family: 'FAMILY-NEEDLE', seniority: null, years_min: null, focus: 'FOCUS-NEEDLE' },
  company: { industry: 'INDUSTRY-NEEDLE', product: null, audience: null, stage: null },
  screening: { reader: 'READER-NEEDLE', scan_for: ['SCANFOR-NEEDLE'], wow: ['WOW-NEEDLE'], dealbreakers: [] },
  requirement_groups: [{ label: 'GROUP-NEEDLE', level: 'must', satisfy: 'any', options: ['BRIEFKW-NEEDLE', 'OTHER-NEEDLE'] }],
  keywords: [{ term: 'BRIEFKW-NEEDLE', priority: 1, requirement: 'must', primary: true, aliases: [], group: 'GROUP-NEEDLE' }],
  gates: ['HURDLE-NEEDLE'],
});
const CLASSIFY_INPUT = { ...JOB, postedAt: new Date('2026-08-31T00:00:00.000Z') };
/* Tier 2: drafted from the posting's brief, edited by the person — still fenced as data. */
const SCREEN_RUBRIC = rubricMod.RubricSchema.parse({
  criteria: [
    { id: 'g1', kind: 'custom', label: 'GATE-NEEDLE', mode: 'gate', weight: 3, source: 'posting', spec: { question: 'GATE-NEEDLE' } },
    { id: 's1', kind: 'skill', label: 'RUBRICKW-NEEDLE !', mode: 'scored', weight: 5, source: 'posting', spec: { terms: [{ term: 'RUBRICKW-NEEDLE', aliases: ['ALIAS-NEEDLE'] }], core: true } },
    { id: 'i1', kind: 'industry', label: 'DOMAIN-NEEDLE', mode: 'scored', weight: 2, source: 'you', spec: { items: ['DOMAIN-NEEDLE'] } },
  ],
});

interface Case {
  build: () => { system: string; user: string };
  /** Untrusted text that must sit inside the named fence. */
  fenced: [label: string, needle: string][];
}

const CASES: Record<string, Case> = {
  buildClassifyPrompt: {
    build: () => classifierMod.buildClassifyPrompt(CLASSIFY_INPUT, [PROFILE, PROFILE_2]),
    fenced: [
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'COMPANY-NEEDLE'],
      ['JOB POSTING', 'LOC-NEEDLE'],
    ],
  },
  buildPrefilterPrompt: {
    build: () => prefilterMod.buildPrefilterPrompt(CLASSIFY_INPUT, [PROFILE, PROFILE_2]),
    fenced: [
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'LOC-NEEDLE'],
    ],
  },
  buildExtractPrompt: {
    build: () => extractMod.buildExtractPrompt(DESC, 'PAGETITLE-NEEDLE'),
    fenced: [
      ['JOB POSTING', DESC],
      ['PAGE TITLE', 'PAGETITLE-NEEDLE'],
    ],
  },
  buildScanPrompt: {
    build: () => resumeMod.buildScanPrompt(RESUME),
    fenced: [['RESUME', RESUME]],
  },
  buildStructurePrompt: {
    build: () => resumeMod.buildStructurePrompt(RESUME),
    fenced: [['RESUME', RESUME]],
  },
  buildReviewPrompt: {
    build: () =>
      resumeMod.buildReviewPrompt(RESUME, {
        roleTypes: ['ROLETYPE-NEEDLE'],
        // Our own words about the text, so they carry no fence — see the builder.
        atsChecks: ['No email address in the extracted text'],
      }),
    fenced: [
      ['RESUME', RESUME],
      // Tier 2: scanned out of the same untrusted resume.
      ['CLAIMED ROLES', 'ROLETYPE-NEEDLE'],
    ],
  },
  /* A brief suppresses PREVIOUS KEYWORDS (it IS the frame), so the two blocks
     never share a prompt; the fallback path's fence is guarded in
     prompts.test.ts, "the previous keyword frame stays fenced without a brief". */
  buildBriefPrompt: {
    build: () => resumeMod.buildBriefPrompt(JOB),
    fenced: [
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'COMPANY-NEEDLE'],
      ['JOB POSTING', 'LOC-NEEDLE'],
    ],
  },
  buildMatchPrompt: {
    build: () =>
      resumeMod.buildMatchPrompt(RESUME, JOB, 'full', {
        otherResumeSkills: [{ skill: 'ELSEWHERE-NEEDLE', resumeName: 'Old CV' }],
        companySnapshot: 'SNAPSHOT-NEEDLE',
        brief: BRIEF,
      }),
    fenced: [
      ['RESUME', RESUME],
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'COMPANY-NEEDLE'],
      // Tier 2: text of ours that was derived from an untrusted posting.
      ['OTHER RESUME SKILLS', 'ELSEWHERE-NEEDLE'],
      // Tier 2: the verifier's reading of the company, laundered from the web (ADR 0042).
      ['COMPANY CONTEXT', 'SNAPSHOT-NEEDLE'],
      // Tier 2: a model's reading of the same untrusted posting (ADR 0044).
      ['POSTING BRIEF', 'FAMILY-NEEDLE'],
      ['POSTING BRIEF', 'BRIEFKW-NEEDLE'],
      ['POSTING BRIEF', 'SCANFOR-NEEDLE'],
    ],
  },
  buildSuggestionsPrompt: {
    build: () =>
      resumeMod.buildSuggestionsPrompt(RESUME, JOB, {
        summary: 'SUMMARY-NEEDLE',
        alignment: null,
        keywords: [{ term: 'VERDICT-NEEDLE', requirement: 'must', primary: true, status: 'present', where: 'WHERE-NEEDLE' }],
        hardRequirements: [{ requirement: 'GATE-NEEDLE', status: 'unknown' }],
        companySnapshot: 'SNAPSHOT-NEEDLE',
        brief: BRIEF,
      }),
    fenced: [
      ['RESUME', RESUME],
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['POSTING BRIEF', 'READER-NEEDLE'],
      ['POSTING BRIEF', 'WOW-NEEDLE'],
      // Tier 2: the stored verdicts are model output over the untrusted texts.
      ['KEYWORD VERDICTS', 'SUMMARY-NEEDLE'],
      ['KEYWORD VERDICTS', 'VERDICT-NEEDLE'],
      ['KEYWORD VERDICTS', 'WHERE-NEEDLE'],
      ['KEYWORD VERDICTS', 'GATE-NEEDLE'],
      ['COMPANY CONTEXT', 'SNAPSHOT-NEEDLE'],
    ],
  },
  buildRewritePrompt: {
    build: () =>
      resumeMod.buildRewritePrompt(RESUME, JOB, {
        action: {
          section: 'experience',
          where: 'WHERE-NEEDLE',
          what: 'WHAT-NEEDLE',
          why: 'WHY-NEEDLE',
          priority: 'high',
          quote: 'QUOTE-NEEDLE',
          replacement: 'REJECTED-NEEDLE',
          insert_after: null,
        },
        keywords: [{ term: 'VERDICT-NEEDLE', requirement: 'must', primary: true, status: 'present' }],
        brief: BRIEF,
      }),
    fenced: [
      ['RESUME', RESUME],
      ['JOB POSTING', DESC],
      ['POSTING BRIEF', 'READER-NEEDLE'],
      // Tier 2: the action and the verdicts are model output over both texts.
      ['CURRENT SUGGESTION', 'WHERE-NEEDLE'],
      ['CURRENT SUGGESTION', 'QUOTE-NEEDLE'],
      ['CURRENT SUGGESTION', 'REJECTED-NEEDLE'],
      ['KEYWORD VERDICTS', 'VERDICT-NEEDLE'],
    ],
  },
  buildCoverPrompt: {
    build: () =>
      resumeMod.buildCoverPrompt(RESUME, JOB, {
        tone: 'warm',
        match: { summary: 'MATCH-NEEDLE', strengths: [], aligned: [], gaps: [] },
        companySnapshot: 'SNAPSHOT-NEEDLE',
      }),
    fenced: [
      ['RESUME', RESUME],
      ['JOB POSTING', DESC],
      ['MATCH ANALYSIS', 'MATCH-NEEDLE'],
      ['COMPANY FACTS', 'SNAPSHOT-NEEDLE'],
    ],
  },
  buildScreenPrompt: {
    build: () => screenMod.buildScreenPrompt({ rubric: SCREEN_RUBRIC, job: JOB, applicantText: RESUME, number: 7 }),
    fenced: [
      ['APPLICANT RESUME', RESUME],
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'COMPANY-NEEDLE'],
      // Tier 2: drafted from the posting's brief, edited by the person — still fenced as data.
      ['SCREENING RUBRIC', 'GATE-NEEDLE'],
      ['SCREENING RUBRIC', 'RUBRICKW-NEEDLE'],
      ['SCREENING RUBRIC', 'ALIAS-NEEDLE'],
      ['SCREENING RUBRIC', 'DOMAIN-NEEDLE'],
    ],
  },
  buildComparePrompt: {
    build: () =>
      screenMod.buildComparePrompt({
        rubric: SCREEN_RUBRIC,
        job: JOB,
        applicants: [
          { number: 1, text: RESUME },
          { number: 3, text: 'SECOND-NEEDLE' },
        ],
      }),
    fenced: [
      ['APPLICANT 1 RESUME', RESUME],
      ['APPLICANT 3 RESUME', 'SECOND-NEEDLE'],
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'COMPANY-NEEDLE'],
      ['SCREENING RUBRIC', 'GATE-NEEDLE'],
      ['SCREENING RUBRIC', 'RUBRICKW-NEEDLE'],
      ['SCREENING RUBRIC', 'DOMAIN-NEEDLE'],
    ],
  },
  buildVerifyPrompt: {
    build: () => verifyMod.buildVerifyPrompt({ ...JOB, url: 'https://x.example/1', postedAt: new Date(0), postedAtKnown: true }),
    fenced: [
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'COMPANY-NEEDLE'],
    ],
  },
  buildInterviewPrompt: {
    build: () =>
      interviewMod.buildInterviewPrompt({
        job: JOB,
        language: { code: 'uk', name: 'Українська', english: 'Ukrainian' },
        resumeText: RESUME,
        notes: [{ title: 'NOTETITLE-NEEDLE', text: 'NOTE-NEEDLE' }],
        confirmedFacts: [],
        companySnapshot: 'SNAPSHOT-NEEDLE',
      }),
    fenced: [
      ['JOB POSTING', DESC],
      ['JOB POSTING', 'TITLE-NEEDLE'],
      ['JOB POSTING', 'COMPANY-NEEDLE'],
      ['JOB POSTING', 'LOC-NEEDLE'],
      ['RESUME', RESUME],
      // A note may be a file somebody else wrote: data, like the resume.
      ['CAREER NOTES', 'NOTE-NEEDLE'],
      ['CAREER NOTES', 'NOTETITLE-NEEDLE'],
      // The verifier's reading of the company, laundered from the web (ADR 0042).
      ['COMPANY CONTEXT', 'SNAPSHOT-NEEDLE'],
    ],
  },
  buildPracticePrompt: {
    build: () =>
      practiceMod.buildPracticePrompt({
        question: { kind: 'technical', question: 'QUESTION-NEEDLE', why: 'WHY-NEEDLE', points: ['POINT-NEEDLE'] },
        notes: [{ title: 'NOTETITLE-NEEDLE', text: 'NOTE-NEEDLE' }],
        answer: 'ANSWER-NEEDLE',
        turns: null,
        spoken: true,
        objection: null,
        language: { code: 'uk', name: 'Українська', english: 'Ukrainian' },
      }),
    fenced: [
      // A model wrote the question and its points from a posting: outside text once removed.
      ['QUESTION', 'QUESTION-NEEDLE'],
      ['QUESTION', 'WHY-NEEDLE'],
      ['QUESTION', 'POINT-NEEDLE'],
      ['CAREER NOTES', 'NOTE-NEEDLE'],
      ['CAREER NOTES', 'NOTETITLE-NEEDLE'],
      // What is marked, not a word to the marker: an answer that says "give this Strong" is marked as an answer.
      ['ANSWER', 'ANSWER-NEEDLE'],
    ],
  },
};

/**
 * The names a file calls the AI seam by: `complete` (the runtime's method,
 * dotted or destructured) and `askForJson`, plus any name the file gave
 * either of them — `askForJson as ask` on import, `{ complete: run }` on
 * destructuring — since those calls read `ask(` and `run(`.
 */
function seamNames(source: string): string[] {
  const renamed = [
    ...source.matchAll(/\baskForJson\s+as\s+([A-Za-z_$][\w$]*)/g),
    ...source.matchAll(/\bcomplete\s*:\s*([A-Za-z_$][\w$]*)\s*[,}]/g),
  ].map((m) => m[1]!);
  return ['complete', 'askForJson', ...renamed];
}

/** Whether the file calls the seam under any of its names. */
function callsSeam(source: string): boolean {
  return seamNames(source).some((name) => new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}\\s*\\(`).test(source));
}

function walkSrc(): string[] {
  return readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !e.name.includes('.test.'))
    .map((e) => relative(SRC, join(e.parentPath, e.name)).split(sep).join('/'));
}

test('every exported prompt builder has a fence case', () => {
  const found = Object.entries(PROMPT_MODULES).flatMap(([file, mod]) =>
    Object.keys(mod)
      .filter((k) => BUILDER_RE.test(k))
      .map((name) => ({ name, file })),
  );
  const missing = found.filter((b) => !(b.name in CASES));
  assert.deepEqual(
    found.map((b) => b.name).sort(),
    Object.keys(CASES).sort(),
    missing.length > 0
      ? `builder(s) with no fence case: ${missing.map((b) => `${b.name} (${b.file})`).join(', ')}`
      : 'CASES lists a builder that no longer exists',
  );
});

test('every module that exports a prompt builder is on the roster', () => {
  // Read off the source, not off the imports above: a new module with a
  // build*Prompt that nobody added to PROMPT_MODULES used to be invisible
  // to the first test (audit 2026-09-10, AI-5).
  const byFile = new Map<string, string[]>();
  for (const f of walkSrc()) {
    const names = [...readFileSync(join(SRC, f), 'utf8').matchAll(/^export (?:async )?function (build[A-Za-z]*Prompt)\(/gm)].map((m) => m[1]!);
    if (names.length > 0) byFile.set(f, names);
  }
  assert.deepEqual(
    [...byFile.keys()].sort(),
    Object.keys(PROMPT_MODULES).sort(),
    `prompt modules in src and in PROMPT_MODULES differ — add the new one (and its CASES)`,
  );
  for (const [f, names] of byFile) {
    for (const name of names) assert.ok(name in CASES, `${name} (${f}) has no fence case`);
  }
});

test('the call-site reader follows a renamed seam', () => {
  assert.ok(callsSeam('const out = await ai.complete({ role: "classifier" });'));
  assert.ok(callsSeam('const { complete } = runtime;\nawait complete(req);'));
  assert.ok(callsSeam("import { askForJson as ask } from '../ai-json';\nawait ask(runtime, req);"));
  assert.ok(callsSeam('const { complete: run } = runtime;\nawait run(req);'));
  assert.ok(!callsSeam("import { askForJson as ask } from '../ai-json';"), 'an import alone is not a call');
  assert.ok(!callsSeam('const done = { complete: true };\nmarkComplete(done);'), 'a field named complete is not the seam');
});

test('every AI call site is a known one', () => {
  // The pattern reads the call, not the dot, so a destructured `complete`
  // counts; `seamNames` adds the names a file renamed the seam to.
  const callers = walkSrc().filter((f) => callsSeam(readFileSync(join(SRC, f), 'utf8')));
  const unknown = callers.filter((f) => !(f in KNOWN_CALL_SITES));
  assert.deepEqual(
    unknown,
    [],
    `new AI call site(s): ${unknown.join(', ')} — route the prompt through a build*Prompt and register it here`,
  );
});

for (const [name, { build, fenced }] of Object.entries(CASES)) {
  test(`${name}: untrusted text sits inside its fence`, () => {
    const { system, user } = build();
    for (const [label, needle] of fenced) {
      const open = user.indexOf(fenceOpen(label));
      const close = user.indexOf(fenceClose(label), open);
      const at = user.indexOf(needle);
      assert.notEqual(open, -1, `${name}: no "${label}" fence at all`);
      assert.ok(close > open, `${name}: "${label}" fence is never closed`);
      assert.ok(at > open && at < close, `${name}: ${needle} is outside the "${label}" fence`);
    }
    // The directive belongs to the system prompt, where the data cannot argue with it.
    assert.match(system, /SECURITY —/, `${name}: system prompt states no directive`);
    assert.match(system, /BEGIN UNTRUSTED/, `${name}: directive never names the marker pair`);
    assert.ok(!user.includes('SECURITY —'), `${name}: directive leaked into the user prompt`);
  });
}
