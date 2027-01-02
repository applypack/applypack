/*
 * Every GET route of the dashboard gets one request, in-process, against a
 * database that has just been migrated — plus the POSTs that create the rows
 * the other pages need, and one clean PDF render. No browser, no AI (the one
 * background scan it starts fails fast with no engine), no network. A route
 * that answers 500, or 4xx where 2xx/3xx is expected, fails the run.
 *
 * Run it on a throwaway database only — it inserts a job, a resume, a
 * screening and an applicant (and a search, where nothing was seeded), and
 * switches employer mode on:
 *
 *   DATABASE_URL=postgresql://…/scratch npx prisma migrate deploy
 *   npm run build && DATABASE_URL=… AI_PROVIDER=claude_code npm run smoke:routes
 *
 * CI runs exactly that on a Postgres service (.github/workflows/test.yml).
 * 145 handlers had zero automated requests before this (audit 2026-09-10,
 * TEST-1); the unit tests cover the pure modules, this covers the wiring.
 */
import { SMOKE_INBOX } from './route-smoke-env';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app } from '../web/app';
import { DEFAULT_BODY_BYTES } from '../web/body-limits';
import { prisma } from '../db';
import { runCleanupJob } from '../jobs/cleanup-job';
import { syncFranceTravail } from '../jobs/france-travail-sync';
import { createManualJob } from '../jobs/manual-job';
import { EMPTY_CONTEXT } from '../fetchers/fetch-context';
import { createMatch, createResume } from '../resume/store';
import { parseMatchResponse, PROMPT_VERSION } from '../resume/prompts';
import { scoreMatch } from '../resume/score';
import { getPackSettings, getSettings, setAiBudgetCents, setEmployerMode, setFetchingEnabled } from '../settings';
import { blankProfileInput, listActiveProfiles } from '../profiles';
import { attributeCalls, markUnparsed, recordAiCall } from '../ai-ledger';
import { NO_USAGE } from '../ai-usage';
import { createApplicants, createScreening, deleteScreening } from '../screening/store';
import { draftRubric } from '../screening/rubric';
import { fingerprintText } from '../screening/intake';
import { tryFetchLock } from '../jobs/fetch-lock';
import { addToFunnel } from '../jobs/funnel-store';
import { autoPacksToday, listUnnotifiedPacks } from '../pack/store';
import { getFetchRun } from '../web/fetch-runs';
import { claimRun, getRun } from '../web/target-runs';
import { getAiRuntime } from '../ai-runtime';
import { TIMED_FROM } from '../ai-spend';
import { parseFlashCookie } from '../web/flash';
import { writeFileSync } from 'node:fs';
import { PSEUDO_LOCALE } from '../i18n/locale';
import { hardcodedText } from '../i18n/pseudo';
import { SETTINGS_ID, setLocale } from '../settings';
import { interviewLanguage } from '../interview/languages';
import { INTERVIEW_PROMPT_VERSION, settleQuestions } from '../interview/prompts';
import { createCareerNote, saveInterviewPrep } from '../interview/store';
import { settleReview } from '../practice/anchor';
import { PRACTICE_PROMPT_VERSION } from '../practice/prompts';
import { keepPracticeAnswer, keepTurn, getRound, savePracticeMarks, startRound } from '../practice/store';
import { planRound } from '../practice/rounds';
import { questionKeyOf } from '../practice/view';

/** What a page may answer: itself, or a redirect to where the state lives. */
const ACCEPT = new Set([200, 302, 303]);
/** Routes whose subject is a run that has finished or a file that was never written: 404 is the honest answer. */
const MAY_404 = new Set([
  '/target/runs/:id/state',
  '/runs/fetch-now/:id/state',
  '/companies/watchlist/:id/state',
  '/jobs/:id/cover/:letterId/file/:fmt',
  // No letter is attached until the upload below runs.
  '/screen/:id/applicants/:aid/letters/:lid/file',
  // A pack keeps a file only once the worker has prepared it (ADR 0063); nothing here runs one.
  '/jobs/:id/pack/resume.docx',
  '/jobs/:id/pack/resume.pdf',
  // The copy Save on the Tailor page keeps (ADR 0066): the fixtures tailor nothing.
  '/jobs/:id/copy/file',
  // Nor a state to ask for until a pack is queued; the queued one is asked below.
  '/jobs/:id/pack/state',
  // The line as sound only where the person's Ollama has the voice (ADR 0073); CI has none.
  '/practice/:sid/voice',
  // The fixture company is a pasted job's, not a folder; the folder walk below asks a real one.
  '/companies/:id/files',
]);
/** GETs the route patterns do not reach: a page under its query parameters (`:id` = the fixture job). */
const QUERY_VARIANTS = [
  // Every /jobs filter at once, the panel open: the where-clause, the facet tally and the status counts together.
  '/jobs?panel=1&status=NEW&q=node&minFit=10&sort=fitScore_desc&verified=1&watched=1&open=1&muted=1&country=DE,EU,unknown&workplace=remote,unknown&posted=30d',
  // The jobs no source dated (#458), ordered by date: they sort after every dated one.
  '/jobs?panel=1&posted=unknown&sort=postedAt_desc',
  // The job page's three other tabs, and a tab nobody offers — that one must fall back, not fail.
  '/jobs/:id?tab=match',
  '/jobs/:id?tab=letter',
  '/jobs/:id?tab=verify',
  '/jobs/:id?tab=pack',
  '/jobs/:id?tab=interview',
  '/jobs/:id?tab=nonsense',
  // The AI ledger over each period, and a period nobody offers (ADR 0055).
  '/ai?period=month',
  '/ai?period=year',
  '/ai?period=nonsense',
  // Step 1 asks the default local addresses for a model server (TASKS S1); nothing answering is the usual case.
  '/welcome?step=ai',
  // A round still being held; the pattern's own page is the report of one that is over (ADR 0072).
  '/practice/:openRound',
];
/** The Overview under its chart's parameters; asked last, once setup is skipped (a fresh database redirects `/`). */
const OVERVIEW_VARIANTS = [
  '/',
  '/?range=7d&stack=node.js',
  '/?range=90d',
  // A technology on a range the jobs no longer cover, and values nobody offers: both fall back, neither fails.
  '/?range=180d&stack=node.js',
  '/?range=nonsense&stack=%3Cscript%3E',
];
/**
 * Pages the route patterns draw once but that hold several: each tab and each
 * wizard step is its own screenful of words for the pseudo-language pass.
 */
const PSEUDO_VARIANTS = [
  '/jobs/:id?tab=match',
  '/jobs/:id?tab=letter',
  '/jobs/:id?tab=verify',
  '/jobs/:id?tab=pack',
  '/jobs/:id?tab=interview',
  '/practice/:openRound',
  '/settings?tab=sources',
  '/settings?tab=notifications',
  '/settings?tab=applications',
  '/settings?tab=automation',
  '/settings?tab=ai',
  '/settings?tab=general',
  '/settings?tab=screening',
  '/welcome?step=ai',
  '/welcome?step=search',
  '/welcome?step=profile',
  '/welcome?step=sources',
  '/welcome?step=matches',
];
/**
 * A flash is drawn from a cookie by the page a POST lands on, so no GET above
 * shows one (#652): a language the switcher does not offer is refused with
 * one, and nothing is stored.
 */
const PSEUDO_FLASH = { path: '/settings/locale', fields: { locale: 'xx', back: '/settings?tab=general' } };
/** The words a page holds that are nobody's to translate: the product's name. */
const NOT_INTERFACE = /\bApplyPack\b/g;
/** How many pages the summary names; `--pseudo-list <file>` writes every run of every page. */
const PSEUDO_TOP = 12;
/** A failing page names its first few runs, cut short: enough to find them in the code. */
const PSEUDO_SHOWN = 3;
const PSEUDO_RUN_CHARS = 60;
// app.request() builds no Host header of its own, and the origin guard
// compares Origin's host with it (same-origin.ts) — so the request says both.
const ORIGIN = { origin: 'http://localhost', host: 'localhost' };

const POSTING = [
  'Backend Engineer (Node.js, TypeScript, PostgreSQL). We build the services behind a scheduling product:',
  'REST APIs in Node.js and TypeScript, PostgreSQL with Prisma, Docker on a small VPS. You will own two',
  'services end to end, review pull requests, and keep the on-call rota honest. Remote within the EU.',
].join(' ');
const RESUME = [
  'Jane Example — Backend Engineer. Skills: Node.js, TypeScript, PostgreSQL, Prisma, Docker, Redis.',
  'Experience: Acme (2021–2026), backend engineer — built the billing service in Node.js and TypeScript,',
  'moved it from MySQL to PostgreSQL, cut p95 latency by 40%. Education: BSc Computer Science.',
].join('\n');

/** ADR 0070: the prepared question the fixtures practise, and the answer a check has marked. */
const PRACTICE_QUESTION = 'Як ви масштабували черги?';
const PRACTICE_ANSWER =
  'На попередньому проєкті бронювання оброблялися надто повільно, і клієнти кидали оплату на півдорозі. Я переписав чергу бронювань, і час обробки впав з 900 мс до 120 мс. Після цього скарг від підтримки стало помітно менше.';

interface Fixtures {
  jobId: number;
  companyId: number;
  resumeId: number;
  screeningId: number;
  applicantId: number;
  /** TASKS N8: a watched careers page drawn in the browser, for the paste box. */
  browserPageId: number;
  doomedAnswerId: number;
  /** A marked answer given on the job's page. */
  practiceAnswerId: number;
  /** ADR 0072: a round that is over, one still being held, and one nothing was said in. */
  roundId: number;
  openRoundId: number;
  emptyRoundId: number;
}

/** The smoke resume as the one applicant of a screening, through the intake's own write path. */
async function addApplicant(screeningId: number): Promise<{ id: number }> {
  const print = fingerprintText(RESUME);
  const {
    created: [applicant],
  } = await createApplicants(screeningId, [
    {
      name: null,
      email: null,
      phone: null,
      sourceFilename: 'smoke.txt',
      mimeType: 'text/plain',
      original: Buffer.from(RESUME),
      text: RESUME,
      redactedTextFor: (n) => RESUME.replace('Jane Example', `Applicant №${n}`),
      redactions: [],
      parseStatus: 'ok',
      parseNote: null,
      sameAs: null,
      textHash: print.hash,
      simhash: print.simhash,
    },
  ]);
  if (!applicant) throw new Error('smoke fixture: the applicant was not written');
  return applicant;
}

async function fixtures(): Promise<Fixtures> {
  const job = await createManualJob(
    { companyName: 'Smoke Co', title: 'Backend Engineer', url: '', location: 'Remote', description: POSTING },
    { classify: false },
  );
  const resume = await createResume({
    name: 'Smoke resume',
    sourceFilename: 'smoke.txt',
    mimeType: 'text/plain',
    original: Buffer.from(RESUME),
    text: RESUME,
  });
  await setEmployerMode(true);
  const screening = await createScreening({
    jobId: job.job.id,
    title: 'Smoke screening',
    postingText: POSTING,
    rubric: draftRubric(null),
    retainUntil: new Date(Date.now() + 7 * 86_400_000),
  });
  const applicant = await addApplicant(screening.id);
  // The ledger through its own write path: each kind of money, a timeout with
  // no usage, a model the price table does not know — and a one-cent budget,
  // so the billed row crosses it and the warning path runs (no chat here, so
  // it sends nothing).
  await setAiBudgetCents(1);
  const at = new Date();
  const usage = { ...NO_USAGE, inputTokens: 1_200, outputTokens: 300 };
  const call = { at, durationMs: 900, feature: 'resume-match' as const, viaFallback: false, jobId: job.job.id, resumeId: resume.id };
  await recordAiCall({ ...call, engine: 'anthropic_api', model: 'claude-opus-5', outcome: 'ok', billing: 'billed', spend: { usage, model: 'claude-opus-5', reportedUsd: null } });
  await recordAiCall({ ...call, engine: 'claude_code', model: 'claude-sonnet-5', outcome: 'ok', billing: 'plan', spend: { usage, model: 'claude-sonnet-5', reportedUsd: 0.004 } });
  await recordAiCall({ ...call, engine: 'openai_api', model: 'qwen2.5:14b', outcome: 'ok', billing: 'local', spend: { usage, model: 'qwen2.5:14b', reportedUsd: null } });
  await recordAiCall({ ...call, engine: 'openai_api', model: 'mystery-model', outcome: 'ok', billing: 'billed', spend: { usage, model: 'mystery-model', reportedUsd: null } });
  await recordAiCall({ ...call, engine: 'anthropic_api', model: 'claude-opus-5', outcome: 'timeout', billing: 'billed', spend: null });
  // One stored comparison, so the job page and the targeted view draw a keyword
  // table — the keyword matcher (a browser module imported by file URL) loads
  // on every OS the smoke runs on.
  const reply = parseMatchResponse(
    JSON.stringify({
      summary: 'Primary stack 2/2: Node.js and TypeScript present.',
      alignment: { title: 'strong', summary: 'strong', recent_role: 'strong' },
      keywords: [
        { term: 'Node.js', priority: 1, requirement: 'must', primary: true, status: 'present', aliases: ['node'], where: 'skills', note: null },
        { term: 'TypeScript', priority: 1, requirement: 'must', primary: true, status: 'present', aliases: [], where: 'skills', note: null },
        { term: 'PostgreSQL', priority: 2, requirement: 'must', primary: false, status: 'present', aliases: ['postgres'], where: 'skills', note: null, aliasOnly: 'Postgres' },
      ],
    }),
  );
  if (!reply.ok) throw new Error(`smoke fixture: ${reply.error}`);
  await createMatch({
    jobId: job.job.id,
    resumeId: resume.id,
    resumeVersion: resume.version,
    resumeText: RESUME,
    resumeName: 'Smoke resume',
    draft: false,
    model: 'smoke',
    result: reply.data,
    breakdown: scoreMatch(reply.data.keywords, reply.data.alignment, 0),
    promptVersion: PROMPT_VERSION,
    mode: 'full',
    frame: 'first-run',
    verificationId: null,
    evidence: 'own',
  });
  // ADR 0065: a note of the history and one stored preparation, so the Interview tab draws a question with its marks.
  const note = { title: 'Smoke marketplace', text: 'Rewrote the booking queue; processing time fell from 900 ms to 120 ms.' };
  await createCareerNote(note.title, note.text);
  const interviewInput = {
    job: { title: 'Backend Engineer', companyName: 'Smoke Co', location: 'Remote', description: POSTING },
    language: interviewLanguage('uk')!,
    resumeText: RESUME,
    notes: [note],
    confirmedFacts: [],
    companySnapshot: null,
  };
  await saveInterviewPrep({
    jobId: job.job.id,
    language: 'uk',
    questions: settleQuestions(
      [{ kind: 'technical', question: PRACTICE_QUESTION, why: 'Вакансія наголошує на чергах.', answer: ['Я переписав чергу бронювань і підняв конверсію на 35%.'], based_on: [note.title, 'resume'], missing: 'Пригадайте розмір команди.' }],
      interviewInput,
    ),
    sourceKey: 'smoke',
    model: 'smoke',
    promptVersion: INTERVIEW_PROMPT_VERSION,
  });
  // ADR 0070: a checked answer under that question, an unchecked one to a question of an earlier preparation, and one to delete.
  const practised = { jobId: job.job.id, question: PRACTICE_QUESTION, questionKey: questionKeyOf(PRACTICE_QUESTION), kind: 'technical' as const, language: 'uk', spoken: null };
  // Spoken, so its figures are drawn too (ADR 0071).
  const checked = await keepPracticeAnswer({ ...practised, answer: PRACTICE_ANSWER, spoken: { heard: PRACTICE_ANSWER, speech: [{ from: 400, to: 9_000 }, { from: 10_200, to: 31_000 }] } });
  await savePracticeMarks(
    checked,
    settleReview(
      {
        marks: [
          { part: 'correct', level: 2, quote: 'переписав чергу бронювань', note: 'Названо, що саме зроблено.' },
          { part: 'mechanism', level: 0, quote: null, note: 'Не сказано, як черга працює.' },
          { part: 'tradeoffs', level: 3, quote: 'цього в моїй відповіді немає', note: 'Без слів відповіді.' },
        ],
        change: 'Скажіть, чому обрали саме таку чергу.',
        worked: 'Є число до і після.',
        points: [{ n: 1, said: false, quote: null }],
        claims: [{ said: 'час обробки впав з 900 мс до 120 мс', verdict: 'wrong', why: 'Перевірте число.', against: null }],
      },
      { kind: 'technical', answer: PRACTICE_ANSWER, points: ['Я переписав чергу бронювань і підняв конверсію на 35%.'], sources: [note.text] },
    ),
    'smoke',
    PRACTICE_PROMPT_VERSION,
  );
  const doomedQuestion = 'Яку відповідь буде видалено?';
  const doomed = await keepPracticeAnswer({ ...practised, question: doomedQuestion, questionKey: questionKeyOf(doomedQuestion), answer: 'Цю.' });
  const earlierQuestion = 'Чому ви йдете з поточної роботи?';
  await keepPracticeAnswer({ ...practised, question: earlierQuestion, questionKey: questionKeyOf(earlierQuestion), kind: 'about_you', answer: 'Хочу більше відповідальності.' });
  const browserPage = await prisma.company.create({
    data: { name: 'Smoke Page', atsType: 'BROWSER_PAGE', atsToken: 'https://smoke.example/careers', watched: true, active: false },
  });
  return {
    jobId: job.job.id,
    companyId: job.job.companyId,
    resumeId: resume.id,
    screeningId: screening.id,
    applicantId: applicant.id,
    browserPageId: browserPage.id,
    doomedAnswerId: doomed.id,
    practiceAnswerId: checked.id,
    ...(await rounds(job.job.id)),
  };
}

/** ADR 0072: one answer marked and given in two parts, one too short to mark, two questions skipped. */
async function rounds(jobId: number): Promise<Pick<Fixtures, 'roundId' | 'openRoundId' | 'emptyRoundId'>> {
  const start = (minutes: 5 | 10, language: 'en' | 'uk' = 'en') => startRound({ jobId, round: 'technical', minutes, language, questions: planRound('technical', minutes, [], new Set(), language) });
  const roundId = await start(10);
  const answer = async (topic: number, turn: number, text: string | null) => {
    const round = await getRound(roundId);
    return round && (await keepTurn(round, { topic, turn, text, spoken: text ? { heard: text, speech: [{ from: 200, to: 9_000 }] } : null, seconds: 60 * (topic + 1) })).round;
  };
  const plain = 'An index keeps the values sorted in a tree, so the database walks down the tree and reads a few pages and not the whole table, and that is why a lookup stays fast when the table grows a lot.';
  await answer(0, 0, plain);
  await answer(0, 1, 'I added one to our orders table last year. The downside is that every write has to update it.');
  await answer(1, 0, 'I am not sure.');
  await answer(1, 1, null);
  await answer(2, 0, null);
  const over = await answer(3, 0, null);
  const marked = over?.answers[0];
  if (!over?.endedAt || !marked) throw new Error('the smoke round did not come to its end');
  await savePracticeMarks(
    marked,
    settleReview(
      {
        marks: [
          { part: 'mechanism', level: 2, quote: 'keeps the values sorted in a tree', note: 'The parts are named.' },
          { part: 'tradeoffs', level: 2, quote: 'every write has to update it', note: 'One cost is named.' },
        ],
        change: 'Say why you chose that column.',
        worked: 'The cost is named.',
        points: [],
        claims: [],
      },
      { kind: 'technical', answer: marked.answer, points: [], sources: [] },
    ),
    'smoke',
    PRACTICE_PROMPT_VERSION,
  );
  const openRoundId = await start(5);
  // Written here: starting a round takes away the one before it that nothing was said in.
  const empty = await prisma.practiceSession.create({ data: { jobId, round: 'recruiter', minutes: 5, language: 'en', questions: [] }, select: { id: true } });
  return { roundId, openRoundId, emptyRoundId: empty.id };
}

/** A route pattern with its params filled from the fixtures. */
function fill(path: string, f: Fixtures): string {
  const id =
    path.startsWith('/jobs/') ? f.jobId
    : path.startsWith('/resumes/') ? f.resumeId
    : path.startsWith('/screen/') ? f.screeningId
    : path.startsWith('/companies/watchlist/') ? 'gone'
    : path.startsWith('/companies/') ? f.companyId
    : 'gone';
  return path
    .replace(':aid', String(f.applicantId))
    .replace(':openRound', String(f.openRoundId))
    .replace(':sid', String(f.roundId))
    .replace(':letterId', '1')
    .replace(':lid', '1')
    .replace(':matchId', '1')
    .replace(':index', '0')
    .replace(':fmt', 'pdf')
    .replace(':key', 'applied')
    .replace(':id', String(id));
}

/** The flash a redirect carries, as text. */
function flashOf(res: Response): string {
  return parseFlashCookie((res.headers.get('set-cookie') ?? '').split(';')[0])?.text ?? '';
}

function form(fields: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  };
}

function json(body: unknown): RequestInit {
  return { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

async function main(): Promise<void> {
  const f = await fixtures();
  const gets = [...new Set(app.routes.filter((r) => r.method === 'GET' && !r.path.includes('*')).map((r) => r.path))].sort();

  const rows: { route: string; url: string; status: number; ok: boolean }[] = [];
  for (const route of gets) {
    const url = fill(route, f);
    const res = await app.request(url, { headers: ORIGIN });
    const ok = ACCEPT.has(res.status) || (res.status === 404 && MAY_404.has(route));
    rows.push({ route, url, status: res.status, ok });
  }
  for (const url of QUERY_VARIANTS.map((v) => fill(v, f))) {
    const res = await app.request(url, { headers: ORIGIN });
    rows.push({ route: url, url, status: res.status, ok: res.status === 200 });
  }

  // The writes a first run makes, through the same guard a browser meets.
  const posts: { name: string; init: RequestInit; expect: (res: Response) => boolean | Promise<boolean> }[] = [
    {
      name: 'POST /jobs/new (a pasted posting)',
      init: form({ companyName: 'Smoke Two', title: 'Platform Engineer', url: '', location: 'Berlin', description: POSTING }),
      expect: (res) => res.status === 303 && /^\/jobs\/\d+/.test(res.headers.get('location') ?? ''),
    },
    {
      name: 'POST /resumes (a .txt upload)',
      init: (() => {
        const body = new FormData();
        body.set('name', 'Smoke upload');
        body.set('file', new File([`${RESUME}\nLanguages: English, Ukrainian.`], 'smoke.txt', { type: 'text/plain' }));
        return { method: 'POST', headers: ORIGIN, body } satisfies RequestInit;
      })(),
      expect: (res) => res.status === 303 && (res.headers.get('location') ?? '').startsWith('/target/runs/'),
    },
    {
      // TASKS R16: the fixture's own text again is the resume already there — no second row, no scan.
      name: 'POST /resumes with the text of a saved resume (sent to it)',
      init: (() => {
        const body = new FormData();
        body.set('file', new File([RESUME], 'again.txt', { type: 'text/plain' }));
        return { method: 'POST', headers: ORIGIN, body } satisfies RequestInit;
      })(),
      expect: (res) => res.status === 303 && res.headers.get('location') === `/resumes/${f.resumeId}`,
    },
    {
      // TASKS R14: the same resume as another file, read beside the saved one — a page, nothing stored.
      name: 'POST /resumes/:id/compare-format (the same resume as another file)',
      init: (() => {
        const body = new FormData();
        body.set('file', new File([`${RESUME}\nCertificates: AWS Solutions Architect.`], 'smoke.md', { type: 'text/markdown' }));
        return { method: 'POST', headers: ORIGIN, body } satisfies RequestInit;
      })(),
      expect: (res) => res.status === 200 && (res.headers.get('content-type') ?? '').includes('text/html'),
    },
    {
      // TASKS H23/H25 + E4: one upload decided whole and written in one transaction — a repeat
      // of the fixture skipped, a new resume added, and one whose phone digits survive the
      // redaction held for a look before any model reads it.
      name: 'POST /screen/:id/applicants (a repeat, a new file, a leak held)',
      init: (() => {
        const body = new FormData();
        body.append('files', new File([RESUME], 'again.txt', { type: 'text/plain' }));
        body.append('files', new File([`${RESUME.replace('Jane Example', 'Mark Sample')}\nAlso built the invoicing API.`], 'mark.txt', { type: 'text/plain' }));
        body.append(
          'files',
          new File([`Olena Test — QA Engineer. Phone +380 67 123 45 67.\n${RESUME.replace('Jane Example', 'Olena Test')}\nOrder ref 38067x1234567.`], 'olena.txt', { type: 'text/plain' }),
        );
        // Two copies of one file no text comes out of: one unreadable row, the copy skipped — not a unique-key 500.
        body.append('files', new File(['x'], 'scan-a.txt', { type: 'text/plain' }));
        body.append('files', new File(['x'], 'scan-b.txt', { type: 'text/plain' }));
        // TASKS E3: a cover letter goes to its person (the file name's stem is Mark's), never scored; one with nobody's resume is left out.
        const letter = (who: string) =>
          `Dear Hiring Team,\n\nI would like to apply for the backend role. At Acme I built the billing service in Node.js and TypeScript, moved it from MySQL to PostgreSQL and cut p95 latency by 40%. I would bring the same care for the details to your scheduling product.\n\nKind regards,\n${who}`;
        body.append('files', new File([letter('Mark')], 'mark_cover_letter.txt', { type: 'text/plain' }));
        body.append('files', new File([letter('Zed')], 'Zed_Cover_Letter.txt', { type: 'text/plain' }));
        // Only its words call this one a letter and nobody's resume came with it: it may be a polite resume, so it is added as one.
        body.append('files', new File([letter('Quinn')], 'quinn.txt', { type: 'text/plain' }));
        return { method: 'POST', headers: ORIGIN, body } satisfies RequestInit;
      })(),
      expect: (res) => {
        const flash = flashOf(res);
        return (
          res.status === 303 &&
          flash.includes('3 applicants added') &&
          flash.includes('2 files already added') &&
          flash.includes('1 held for a look') &&
          flash.includes('1 file could not be read') &&
          flash.includes('1 cover letter attached') &&
          flash.includes('1 cover letter left out')
        );
      },
    },
    {
      name: 'POST /settings/fetching-toggle on=1',
      init: form({ on: '1' }),
      expect: async (res) => res.status === 303 && (await getSettings()).fetchingEnabled,
    },
    {
      // #635: a switch sets the state its page asked for, so the same press again changes nothing.
      name: 'POST /settings/fetching-toggle on=1 again (still on)',
      init: form({ on: '1' }),
      expect: async (res) => res.status === 303 && (await getSettings()).fetchingEnabled,
    },
    {
      // A page rendered before the switch said its state, or a bare curl: refused, never a flip.
      name: 'POST /settings/fetching-toggle with no state (refused, nothing changes)',
      init: form({}),
      expect: async (res) => res.status === 303 && flashOf(res).includes('nothing changed') && (await getSettings()).fetchingEnabled,
    },
    {
      name: 'POST /jobs/:id/status from another origin (refused)',
      init: { method: 'POST', headers: { origin: 'http://evil.example', host: 'localhost', 'content-type': 'application/x-www-form-urlencoded' }, body: 'status=SAVED' },
      expect: (res) => res.status === 403,
    },
    {
      // The rail rides on every tab: a status change made on one returns to it, and only a known tab is echoed.
      name: 'POST /jobs/:id/status with tab=match (back to that tab)',
      init: form({ status: 'SAVED', tab: 'match' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === `/jobs/${f.jobId}?tab=match`,
    },
    {
      // `alertedAt` is when an alert went out: Applied by hand counted an alert nobody sent.
      name: 'POST /jobs/:id/status APPLIED (no alert stamped)',
      init: form({ status: 'APPLIED' }),
      expect: async (res) =>
        res.status === 303 && (await prisma.job.findUniqueOrThrow({ where: { id: f.jobId }, select: { alertedAt: true } })).alertedAt === null,
    },
    {
      name: 'POST /jobs/:id/status with a made-up tab (back to the posting)',
      init: form({ status: 'NEW', tab: 'https://evil.example' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === `/jobs/${f.jobId}`,
    },
    {
      name: 'POST /facts (not sure)',
      init: form({ term: 'Kubernetes', decision: 'unknown', back: '/resumes' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/resumes',
    },
    {
      name: 'POST /settings/ai/budget',
      init: form({ budget: '12.50' }),
      expect: (res) => res.status === 303 && (res.headers.get('location') ?? '').startsWith('/settings?tab=ai'),
    },
    {
      // #412: no posting carries a score yet, so the trial waits and nothing is spent.
      name: 'POST /settings/ai/trial with no scored posting (refused)',
      init: form({ provider: 'claude_code' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=ai' && /at least 5 scored postings/.test(flashOf(res)),
    },
    {
      // TASKS N8: the text of a page drawn in the browser, read into lines.
      name: 'POST /companies/:id/paste',
      init: form({ page: 'Acme careers\nSenior Backend Engineer (Remote)\nSales Manager' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/companies#browser-pages',
    },
    {
      // ADR 0056: the pasted company above, muted from its posting's rail.
      name: 'POST /companies/mutes',
      init: form({ name: 'Smoke Two', reason: 'smoke', back: '/jobs' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/jobs',
    },
    {
      name: 'GET /jobs with a company muted (the hiding clause and its count)',
      init: { method: 'GET', headers: ORIGIN },
      expect: (res) => res.status === 200,
    },
    {
      name: 'POST /companies/mutes/delete',
      init: form({ key: 'smoke two', back: '/companies#muted' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/companies#muted',
    },
    {
      name: 'POST /settings/reapply',
      init: form({ days: '90' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=applications#reapply',
    },
    {
      // Kept for the pages after it: Notifications then renders a stored address (#487).
      name: 'POST /settings/dashboard-url',
      init: form({ url: 'http://127.0.0.1:4747/' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=notifications#links',
    },
    {
      // The schedule is three forms on three tabs: each saves its own part and keeps the stored rest.
      name: 'POST /settings/schedule (alert timing, from Notifications)',
      init: form({ part: 'alerts', alertMode: 'digest', alertFrom: '9', alertTo: '18', alertDays: '1', digestAt: '8' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=notifications#alerts',
    },
    {
      // The daily summary's time pickers: an empty one ("—") is no hour, never 00:00.
      name: 'POST /settings/schedule (summary times with an empty picker)',
      init: { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'part=alerts&alertMode=digest&alertFrom=9&alertTo=18&alertDays=1&digestAt=8&digestAt=&digestAt=18&digestAt=' },
      expect: async (res) => {
        const stored = (await getSettings()).schedule as { alerts?: { digestAt?: number[] } } | null;
        return res.status === 303 && stored?.alerts?.digestAt?.join() === '8,18';
      },
    },
    {
      name: 'POST /settings/schedule (when to search, from Job search: the alert timing stays)',
      init: form({ part: 'fetch', fetchEvery: '2h', fetchFrom: '6', fetchTo: '22', fetchDays: '2' }),
      expect: async (res) => {
        const stored = (await getSettings()).schedule as { fetch?: { every?: string }; alerts?: { mode?: string; digestAt?: number[] } } | null;
        return (
          res.status === 303 &&
          res.headers.get('location') === '/settings?tab=profile#schedule' &&
          stored?.fetch?.every === '2h' &&
          stored.alerts?.mode === 'digest' &&
          stored.alerts.digestAt?.join() === '8,18'
        );
      },
    },
    {
      name: 'POST /settings/schedule (the time zone, from General: the hours stay)',
      init: form({ part: 'zone', timezone: 'Europe/Kyiv' }),
      expect: async (res) => {
        const stored = (await getSettings()).schedule as { timezone?: string; fetch?: { every?: string }; alerts?: { mode?: string } } | null;
        return (
          res.status === 303 &&
          res.headers.get('location') === '/settings?tab=general#timezone' &&
          stored?.timezone === 'Europe/Kyiv' &&
          stored.fetch?.every === '2h' &&
          stored.alerts?.mode === 'digest'
        );
      },
    },
    {
      // #538: saving the hours used to store the browser's zone the page slipped in, and every date moved.
      name: 'POST /settings/schedule (when to search, with a zone in the body: the zone stays)',
      init: form({ part: 'fetch', fetchEvery: '2h', fetchFrom: '6', fetchTo: '22', fetchDays: '2', timezone: 'America/Chicago' }),
      expect: async (res) => res.status === 303 && ((await getSettings()).schedule as { timezone?: string } | null)?.timezone === 'Europe/Kyiv',
    },
    {
      // The browser's zone, offered beside the hours: back to that tab, stored under its current name (#572).
      name: 'POST /settings/schedule (the browser\'s zone, from Job search)',
      init: form({ part: 'zone', from: 'fetch', timezone: 'Asia/Calcutta' }),
      expect: async (res) =>
        res.status === 303 &&
        res.headers.get('location') === '/settings?tab=profile#schedule' &&
        ((await getSettings()).schedule as { timezone?: string } | null)?.timezone === 'Asia/Kolkata',
    },
    {
      name: 'POST /settings/schedule (a city typed into the zone)',
      init: form({ part: 'zone', timezone: 'kyiv' }),
      expect: async (res) => res.status === 303 && ((await getSettings()).schedule as { timezone?: string } | null)?.timezone === 'Europe/Kyiv',
    },
    {
      // TASKS S1: the OpenAI-compatible engine's server, set here; one on this machine takes no key.
      name: 'POST /settings/ai/openai-base',
      init: form({ baseUrl: 'http://127.0.0.1:9/v1' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=ai',
    },
    {
      name: 'GET /settings?tab=ai with a local server that does not answer',
      init: { method: 'GET', headers: ORIGIN },
      expect: (res) => res.status === 200,
    },
    {
      name: 'POST /welcome/ai/local with nothing answering (nothing changes)',
      init: form({ base: 'http://127.0.0.1:9/v1', model: 'llama3.1:8b' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/welcome?step=ai',
    },
    {
      // TASKS S5: no launcher here, so the login entry is refused and nothing is written.
      name: 'POST /settings/login-item without the launcher (refused)',
      init: form({ on: '1' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=general#login',
    },
    {
      // ADR 0057: the local engine's Ollama root and its context window.
      name: 'POST /settings/ai/local (an address)',
      init: form({ baseUrl: 'http://127.0.0.1:9/v1' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=ai',
    },
    {
      name: 'POST /settings/ai/local (the context window)',
      init: form({ contextTokens: '32768' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=ai',
    },
    {
      name: 'POST /settings/ai/local clear=1 (back to .env)',
      init: form({ clear: '1' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=ai',
    },
    {
      name: 'POST /settings/ai/openai-base clear=1 (back to .env)',
      init: form({ clear: '1' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=ai',
    },
    {
      // The one route that reads files beside dist/: the PDF fonts a build must copy.
      name: 'POST /resumes/:id/render (a clean PDF)',
      init: form({ mode: 'pdf' }),
      expect: (res) => res.status === 200 && res.headers.get('content-type') === 'application/pdf',
    },
    {
      // #575: a section name the field does not know is refused with a sentence, and no file is drawn.
      name: 'POST /resumes/:id/render with an unknown section name (refused)',
      init: form({ mode: 'pdf', sectionOrder: 'summary,experiance' }),
      expect: async (res) => res.status === 200 && (await res.text()).includes('no section is called experiance'),
    },
    {
      // The Tailor page's document pane: the draft drawn as a file, nothing stored.
      name: 'POST /resumes/:id/document (the draft as a document)',
      init: form({ text: `${RESUME}\n- Shipped a notification service.`, baseText: RESUME }),
      expect: (res) => res.status === 200 && (res.headers.get('content-type') ?? '').startsWith('application/json'),
    },
    {
      name: 'POST /resumes/:id/document as=docx (the download)',
      init: form({ text: RESUME, baseText: RESUME, as: 'docx' }),
      expect: (res) => res.status === 200 && /attachment; filename=/.test(res.headers.get('content-disposition') ?? ''),
    },
    {
      name: 'POST /resumes/:id/document as=pdf (the clean PDF of the draft)',
      init: form({ text: RESUME, baseText: RESUME, as: 'pdf' }),
      expect: (res) => res.status === 200 && res.headers.get('content-type') === 'application/pdf',
    },
    {
      // ADR 0061: the switcher returns to the page it was pressed on, and says so in the language chosen.
      name: 'POST /settings/locale (Ukrainian, back to the page it was pressed on)',
      init: form({ locale: 'uk', back: '/jobs?status=NEW' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/jobs?status=NEW' && flashOf(res).includes('Інтерфейс тепер українською'),
    },
    {
      name: 'GET /jobs in Ukrainian (the page says which language it is in, and the menu speaks it)',
      init: { method: 'GET', headers: ORIGIN },
      expect: async (res) => {
        const html = res.status === 200 ? await res.text() : '';
        return html.includes('<html lang="uk">') && html.includes('Вакансії');
      },
    },
    {
      name: 'POST /settings/locale with a language nobody offers (refused, in the language in use)',
      init: form({ locale: 'en-XA' }),
      expect: (res) => res.status === 303 && flashOf(res).includes('нічого не змінилося'),
    },
    {
      name: 'POST /settings/locale (English, a way back that leaves the site ignored)',
      init: form({ locale: 'en', back: '//evil.example/jobs' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=general#language' && flashOf(res).includes('The interface is in English'),
    },
    {
      // ADR 0063: the settings form as a browser sends it — an unticked box absent, the sections repeated.
      name: 'POST /settings/pack (packs switched on)',
      init: { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'enabled=1&minFit=92&dailyLimit=0&maxAgeDays=14&coverLetter=asked&sections=title&sections=skills&maxBullets=1&keywords=1' },
      expect: (res) => res.status === 303 && res.headers.get('location') === '/settings?tab=automation#packs',
    },
    {
      name: 'GET /settings?tab=automation (the saved pack settings drawn)',
      init: { headers: ORIGIN },
      expect: (res) => res.status === 200,
    },
    {
      // #383: a value the form does not offer was stored as the default and reported as saved. It stores nothing now —
      // not the other fields, not the unticked switch — and the flash names the field for the page to mark.
      name: 'POST /settings/pack with a fit the form does not offer (refused, the field named, nothing stored)',
      init: { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'minFit=40&dailyLimit=3&maxAgeDays=14&coverLetter=asked&maxBullets=1' },
      expect: async (res) => {
        const flash = parseFlashCookie((res.headers.get('set-cookie') ?? '').split(';')[0]);
        const stored = await getPackSettings();
        return (
          res.status === 303 &&
          res.headers.get('location') === '/settings?tab=automation#packs' &&
          flash?.kind === 'err' &&
          flash.field?.form === '/settings/pack' &&
          flash.field.name === 'minFit' &&
          stored.enabled &&
          stored.minFit === 92 &&
          stored.dailyLimit === 0
        );
      },
    },
    {
      // The dashboard only queues; the worker prepares. With no worker here the row stays queued.
      name: 'POST /jobs/:id/pack (queued for the worker)',
      init: form({}),
      expect: (res) => res.status === 303 && res.headers.get('location') === `/jobs/${f.jobId}?tab=pack`,
    },
    {
      name: 'POST /jobs/:id/pack again (already queued, not a second row)',
      init: form({}),
      expect: (res) => res.status === 303 && res.headers.get('location') === `/jobs/${f.jobId}?tab=pack`,
    },
    {
      // The tab asks for the pack's state instead of reloading; a browser with no script gets the reload.
      name: 'GET /jobs/:id?tab=pack (a queued pack: the tab polls, a refresh only without script)',
      init: { headers: ORIGIN },
      expect: async (res) => {
        const html = res.status === 200 ? await res.text() : '';
        return html.includes('/static/pack-tab.mjs') && html.includes('<noscript><meta http-equiv="refresh"') && !/<head>(?:(?!<noscript>)[\s\S])*?<meta http-equiv="refresh"/.test(html.slice(0, html.indexOf('</head>')));
      },
    },
    {
      name: 'GET /jobs/:id/pack/state (a queued pack: busy, with its line)',
      init: { headers: ORIGIN },
      expect: async (res) => {
        const state = res.status === 200 ? ((await res.json()) as { busy?: unknown; line?: unknown; wait?: unknown }) : {};
        return state.busy === true && typeof state.line === 'string' && state.line.length > 0 && typeof state.wait === 'string';
      },
    },
    {
      // "I sent this file" from a page whose pack is no longer ready: nothing is recorded or frozen, and the pack tab says why.
      name: 'POST /jobs/:id/status naming a pack that is not ready (refused, nothing recorded)',
      init: form({ status: 'APPLIED', appliedResumeId: 'pack-1', tab: 'pack' }),
      expect: (res) => res.status === 303 && res.headers.get('location') === `/jobs/${f.jobId}?tab=pack` && (res.headers.get('set-cookie') ?? '').includes('flash='),
    },
    {
      // ADR 0065: a note in any language joins the history and leads back to the job's Interview tab.
      name: 'POST /career/notes (a note typed in Ukrainian)',
      init: form({ jobId: String(f.jobId), title: '', text: 'Переписав чергу бронювань.\nЧас обробки впав з 900 мс до 120 мс.' }),
      expect: async (res) =>
        res.status === 303 &&
        res.headers.get('location') === `/jobs/${f.jobId}?tab=interview#history` &&
        (await prisma.careerNote.count({ where: { title: 'Переписав чергу бронювань.' } })) === 1,
    },
    {
      name: 'POST /jobs/:id/interview/answers with the answer already checked (no second row, no second call)',
      init: form({ question: questionKeyOf(PRACTICE_QUESTION), answer: `${PRACTICE_ANSWER}\r\n` }),
      expect: async (res) => res.status === 303 && flashOf(res).includes('already been checked') && (await prisma.practiceAnswer.count({ where: { answer: PRACTICE_ANSWER } })) === 1,
    },
    {
      name: 'POST /jobs/:id/interview/answers for a question nobody prepared (refused)',
      init: form({ question: '0123456789abcdef', answer: PRACTICE_ANSWER }),
      expect: (res) => res.status === 303 && res.headers.get('location') === `/jobs/${f.jobId}?tab=interview` && flashOf(res).includes('no longer among'),
    },
    {
      name: 'POST /jobs/:id/interview/answers/:answerId/delete (that attempt only)',
      init: form({ question: questionKeyOf(PRACTICE_QUESTION) }),
      expect: async (res) => res.status === 303 && (await prisma.practiceAnswer.count({ where: { id: f.doomedAnswerId } })) === 0 && (await prisma.practiceAnswer.count({ where: { jobId: f.jobId, sessionId: null } })) === 2,
    },
    {
      // The checked answer stands open after a press, with its marks: one the answer's words back, one they do not.
      name: 'GET /jobs/:id?tab=interview&q= (the practised question open, marks held to the answer)',
      init: { headers: ORIGIN },
      expect: async (res) => {
        const html = res.status === 200 ? await res.text() : '';
        return html.includes('Solid') && html.includes('Not shown') && html.includes('Check this yourself') && html.includes('Try again') && html.includes('longest pause 1.2 s') && !html.includes('pack-tab.mjs');
      },
    },
    {
      // ADR 0070: an answer too short to mark is kept as a draft, and no call is spent.
      name: 'POST /jobs/:id/interview/answers with a few words (kept, not checked)',
      init: form({ question: questionKeyOf(PRACTICE_QUESTION), answer: 'Не знаю.' }),
      expect: async (res) => {
        const key = questionKeyOf(PRACTICE_QUESTION);
        return (
          res.status === 303 &&
          res.headers.get('location') === `/jobs/${f.jobId}?tab=interview&q=${key}#q-${key}` &&
          flashOf(res).includes('too short') &&
          (await prisma.practiceAnswer.count({ where: { answer: 'Не знаю.' } })) === 1
        );
      },
    },
    {
      // ADR 0071: nothing is downloaded by looking, and only the model's own files are served.
      name: 'GET /practice/speech/state (the speech model is not here, and nothing started)',
      init: { headers: ORIGIN },
      expect: async (res) => {
        const state = res.status === 200 ? ((await res.json()) as { status?: unknown }) : {};
        return (state.status === 'absent' || state.status === 'nowhere' || state.status === 'installed') && res.headers.get('cache-control') === 'no-store';
      },
    },
    {
      name: 'GET /practice/speech/files/:name for a file that is not the model’s (404)',
      init: { headers: ORIGIN },
      expect: (res) => res.status === 404,
    },
    {
      name: 'GET /static/practice-ears-worker.mjs (its own policy: WebAssembly, and this dashboard alone)',
      init: { headers: ORIGIN },
      expect: (res) => res.status === 200 && res.headers.get('content-security-policy') === "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",
    },
    {
      name: 'POST /practice/answers/:id/objection with no engine (kept, and the marks stay)',
      init: form({ objection: 'There is no number in this story.' }),
      expect: async (res) => res.status === 303 && (await prisma.practiceAnswer.count({ where: { id: f.practiceAnswerId, objection: { not: null }, checkedAt: { not: null } } })) === 1,
    },
    {
      name: 'GET /practice/export.md (everything practised, the follow-ups and the marks in it)',
      init: { headers: ORIGIN },
      expect: async (res) => {
        const text = res.status === 200 ? await res.text() : '';
        return text.startsWith('# Interview practice') && text.includes('To change: Say why you chose that column') && text.includes('## One question');
      },
    },
    {
      name: 'POST /practice/voice (the choice kept)',
      init: json({ voice: 'online', speed: 'slower' }),
      expect: async (res) => {
        const state = (await res.json()) as { use?: unknown; speed?: unknown };
        return res.status === 200 && state.use === 'online' && state.speed === 'slower';
      },
    },
    {
      name: 'POST /practice/voice with no such voice (refused)',
      init: json({ voice: 'robot' }),
      expect: (res) => res.status === 400,
    },
    {
      // A voice the person put in their Ollama themselves is never removed from here.
      name: 'POST /practice/voice/remove with nothing fetched (the choice stands)',
      init: json({}),
      expect: async (res) => ((await res.json()) as { voice?: unknown }).voice === 'online',
    },
    {
      name: 'GET /practice/:sid/voice (the line as sound where the voice is, else not here)',
      init: { headers: ORIGIN },
      expect: (res) => (res.status === 200 ? res.headers.get('content-type') === 'audio/wav' : res.status === 404),
    },
    {
      name: 'POST /practice/:sid/turns (the answer kept, the next question back)',
      init: json({ topic: 0, turn: 0, text: 'We fixed it.', heard: null, speech: null, seconds: 20 }),
      expect: async (res) => {
        const next = res.status === 200 ? ((await res.json()) as { topic?: unknown; turn?: unknown; question?: unknown }) : {};
        return next.topic === 0 && next.turn === 1 && typeof next.question === 'string';
      },
    },
    {
      name: 'POST /practice/:sid/turns with the same answer again (stored once)',
      init: json({ topic: 0, turn: 0, text: 'We fixed it.', heard: null, speech: null, seconds: 20 }),
      expect: async (res) => res.status === 200 && (await getRound(f.openRoundId))?.answers[0]?.turns?.length === 1,
    },
    {
      name: 'POST /practice/:sid/turns for a place the round has left (said so, and nothing changed)',
      init: json({ topic: 0, turn: 0, text: 'Other words.', heard: null, speech: null, seconds: 20 }),
      expect: async (res) => ((await res.json()) as { kept?: unknown }).kept === false && (await getRound(f.openRoundId))?.answers[0]?.answer === 'We fixed it.',
    },
    {
      name: 'POST /practice/:sid/turns with no words (refused)',
      init: json({ topic: 0, turn: 1, text: '  ', heard: null, speech: null, seconds: 20 }),
      expect: (res) => res.status === 400,
    },
    {
      name: 'POST /practice/:sid/end with nothing said (the round is not kept)',
      init: form({}),
      expect: async (res) => res.status === 303 && flashOf(res).includes('nothing was kept') && (await getRound(f.emptyRoundId)) === null,
    },
    {
      name: 'GET /practice/:sid/state (nothing being checked)',
      init: { headers: ORIGIN },
      expect: async (res) => res.status === 200 && ((await res.json()) as { busy?: unknown }).busy === false,
    },
    {
      name: 'GET /practice/:sid once it is over (the report: the marks, and what came only after a follow-up)',
      init: { headers: ORIGIN },
      expect: async (res) => {
        const html = res.status === 200 ? await res.text() : '';
        return html.includes('Too short to check') && html.includes('only after a follow-up') && html.includes('Not answered.') && !html.includes('practice-call.mjs');
      },
    },
    {
      // ADR 0072, 0076: a round starts with no AI call, in the language picked.
      name: 'POST /jobs/:id/practice (a round in Ukrainian, asked from the list)',
      init: form({ round: 'technical', language: 'uk', minutes: '5' }),
      expect: async (res) => {
        const id = Number(/^\/practice\/(\d+)$/.exec(res.headers.get('location') ?? '')?.[1]);
        const round = res.status === 303 ? await getRound(id) : null;
        return round?.questions.length === 2 && round.language === 'uk' && round.questions.every((q) => /[а-яіїєґ]/i.test(q.question)) && round.topic === 0 && round.endedAt === null;
      },
    },
    {
      // ADR 0077: a line each, the same one once, and the next round of that kind opens with them.
      name: 'POST /jobs/:id/real-questions (kept, a line each)',
      init: form({ questions: '1. Як ви шукаєте витік пам’яті?\n- Чому не Kafka?\nЧому не Kafka?\n', round: 'technical', language: 'uk' }),
      expect: async (res) => res.status === 303 && flashOf(res).includes('2 questions saved') && (await prisma.realQuestion.count({ where: { jobId: f.jobId } })) === 2,
    },
    {
      name: 'POST /jobs/:id/practice (what was really asked comes first)',
      init: form({ round: 'technical', language: 'uk', minutes: '5' }),
      expect: async (res) => {
        const round = await getRound(Number(/^\/practice\/(\d+)$/.exec(res.headers.get('location') ?? '')?.[1]));
        return round?.questions.map((q) => q.question).join('|') === 'Як ви шукаєте витік пам’яті?|Чому не Kafka?';
      },
    },
    {
      name: 'POST /jobs/:id/real-questions with no question in it (said so)',
      init: form({ questions: '---', round: 'technical', language: 'uk' }),
      expect: (res) => res.status === 303 && flashOf(res).includes('No question was found'),
    },
    {
      name: 'POST /jobs/:id/real-questions/:question/delete of another job’s (nothing goes)',
      init: form({}),
      expect: async (res) => res.status === 303 && (await prisma.realQuestion.count({ where: { jobId: f.jobId } })) === 2,
    },
    {
      name: 'POST /jobs/:id/practice with no such round (refused)',
      init: form({ round: 'nonsense' }),
      expect: (res) => res.status === 400,
    },
    {
      // ADR 0074: from the menu, for the job picked there.
      name: 'POST /practice (a round for the job picked)',
      init: form({ jobId: String(f.jobId), round: 'recruiter', minutes: '5' }),
      expect: (res) => res.status === 303 && /^\/practice\/\d+$/.test(res.headers.get('location') ?? ''),
    },
    {
      // ADR 0075: what the marked answers call for, with no kind or length picked.
      name: 'POST /practice (a warm-up from the answers so far)',
      init: form({ jobId: String(f.jobId), round: 'warmup' }),
      expect: (res) => res.status === 303 && /^\/practice\/\d+$/.test(res.headers.get('location') ?? ''),
    },
    {
      name: 'POST /practice with no such job (refused)',
      init: form({ jobId: '999999', round: 'recruiter', minutes: '5' }),
      expect: (res) => res.status === 404,
    },
    {
      name: 'POST /career/notes with no text (refused, nothing stored)',
      init: form({ jobId: String(f.jobId), title: 'Empty', text: '  ' }),
      expect: async (res) => res.status === 303 && flashOf(res).includes('not saved') && (await prisma.careerNote.count({ where: { title: 'Empty' } })) === 0,
    },
  ];
  const postPaths = [
    '/jobs/new',
    '/resumes',
    '/resumes',
    `/resumes/${f.resumeId}/compare-format`,
    `/screen/${f.screeningId}/applicants`,
    '/settings/fetching-toggle',
    '/settings/fetching-toggle',
    '/settings/fetching-toggle',
    `/jobs/${f.jobId}/status`,
    `/jobs/${f.jobId}/status`,
    `/jobs/${f.jobId}/status`,
    `/jobs/${f.jobId}/status`,
    '/facts',
    '/settings/ai/budget',
    '/settings/ai/trial',
    `/companies/${f.browserPageId}/paste`,
    '/companies/mutes',
    '/jobs',
    '/companies/mutes/delete',
    '/settings/reapply',
    '/settings/dashboard-url',
    '/settings/schedule',
    '/settings/schedule',
    '/settings/schedule',
    '/settings/schedule',
    '/settings/schedule',
    '/settings/schedule',
    '/settings/schedule',
    '/settings/ai/openai-base',
    '/settings?tab=ai',
    '/welcome/ai/local',
    '/settings/login-item',
    '/settings/ai/local',
    '/settings/ai/local',
    '/settings/ai/local',
    '/settings/ai/openai-base',
    `/resumes/${f.resumeId}/render`,
    `/resumes/${f.resumeId}/render`,
    `/resumes/${f.resumeId}/document`,
    `/resumes/${f.resumeId}/document`,
    `/resumes/${f.resumeId}/document`,
    '/settings/locale',
    '/jobs',
    '/settings/locale',
    '/settings/locale',
    '/settings/pack',
    '/settings?tab=automation',
    '/settings/pack',
    `/jobs/${f.jobId}/pack`,
    `/jobs/${f.jobId}/pack`,
    `/jobs/${f.jobId}?tab=pack`,
    `/jobs/${f.jobId}/pack/state`,
    `/jobs/${f.jobId}/status`,
    '/career/notes',
    `/jobs/${f.jobId}/interview/answers`,
    `/jobs/${f.jobId}/interview/answers`,
    `/jobs/${f.jobId}/interview/answers/${f.doomedAnswerId}/delete`,
    `/jobs/${f.jobId}?tab=interview&q=${questionKeyOf(PRACTICE_QUESTION)}`,
    `/jobs/${f.jobId}/interview/answers`,
    '/practice/speech/state',
    '/practice/speech/files/..%2f..%2fdb.json',
    '/static/practice-ears-worker.mjs',
    `/practice/answers/${f.practiceAnswerId}/objection`,
    '/practice/export.md',
    '/practice/voice',
    '/practice/voice',
    '/practice/voice/remove',
    `/practice/${f.openRoundId}/voice`,
    `/practice/${f.openRoundId}/turns`,
    `/practice/${f.openRoundId}/turns`,
    `/practice/${f.openRoundId}/turns`,
    `/practice/${f.openRoundId}/turns`,
    `/practice/${f.emptyRoundId}/end`,
    `/practice/${f.roundId}/state`,
    `/practice/${f.roundId}`,
    `/jobs/${f.jobId}/practice`,
    `/jobs/${f.jobId}/real-questions`,
    `/jobs/${f.jobId}/practice`,
    `/jobs/${f.jobId}/real-questions`,
    '/jobs/999999/real-questions/1/delete',
    `/jobs/${f.jobId}/practice`,
    '/practice',
    '/practice',
    '/practice',
    '/career/notes',
  ];
  for (const [i, p] of posts.entries()) {
    const res = await app.request(postPaths[i]!, p.init);
    rows.push({ route: p.name, url: postPaths[i]!, status: res.status, ok: await p.expect(res) });
  }

  // What a request gets WRONG. Every one of these used to be a 500 or worse,
  // and a 500 anywhere fails the build — so the negative paths need naming
  // as explicitly as the happy ones.
  const negatives: { name: string; url: string; init: RequestInit; expect: (res: Response) => boolean | Promise<boolean> }[] = [
    {
      name: 'POST /jobs/:id/status with no such status (a page, not two words)',
      url: `/jobs/${f.jobId}/status`,
      init: { ...form({ status: 'BOGUS' }), headers: { ...ORIGIN, accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' } },
      expect: async (res) => res.status === 400 && (await res.text()).includes('<nav'),
    },
    {
      name: 'GET /jobs/:id with a non-numeric id (400, not a crash)',
      url: '/jobs/not-a-number',
      init: { headers: ORIGIN },
      expect: (res) => res.status === 400 || res.status === 404,
    },
    {
      name: 'GET /jobs/:id that does not exist (404)',
      url: '/jobs/99999999',
      init: { headers: ORIGIN },
      expect: (res) => res.status === 404,
    },
    {
      name: 'POST a body that is not the multipart it claims (400)',
      url: '/resumes',
      init: {
        method: 'POST',
        headers: { ...ORIGIN, 'content-type': 'multipart/form-data; boundary=----smoke' },
        body: 'this is not multipart at all',
      },
      expect: (res) => res.status === 400,
    },
    {
      // Just over DEFAULT_BODY_BYTES, not a round number of megabytes: the
      // point is the ceiling, and CI should not build a 30 MB string to
      // prove it.
      name: 'POST a body past the size limit (413)',
      url: '/jobs/new',
      init: {
        method: 'POST',
        headers: { ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
        body: `description=${'x'.repeat(DEFAULT_BODY_BYTES + 1024)}`,
      },
      expect: (res) => res.status === 413,
    },
    {
      // #549: a refused form comes back as it was typed, never emptied by a redirect.
      name: 'POST /settings/dashboard-url refused (the form again, as typed)',
      url: '/settings/dashboard-url',
      init: form({ url: 'ftp://nas.local/applypack' }),
      expect: async (res) => res.status === 422 && (await res.text()).includes('value="ftp://nas.local/applypack"'),
    },
    {
      // #607: a refused Discord webhook keeps its name — and never echoes the URL, a secret. Refused before any request.
      name: 'POST /settings/targets with a URL that is no Discord webhook (the form again, the name kept)',
      url: '/settings/targets',
      init: form({ kind: 'discord', name: 'Smoke channel', webhookUrl: 'https://example.com/not-a-discord-webhook' }),
      expect: async (res) => {
        const html = await res.text();
        return res.status === 422 && html.includes('value="Smoke channel"') && !html.includes('not-a-discord-webhook');
      },
    },
    {
      // The fixture applicant is unscored, so its scorecard has no adjustment form to fill: the page and its flash are the check.
      name: 'POST /screen/:id/applicants/:aid/adjust with no reason (the scorecard again)',
      url: `/screen/${f.screeningId}/applicants/${f.applicantId}/adjust`,
      init: form({ points: '15', note: '' }),
      expect: async (res) => res.status === 422 && (await res.text()).includes('id="flash-text"'),
    },
  ];
  for (const n of negatives) {
    const res = await app.request(n.url, n.init);
    rows.push({ route: n.name, url: n.url, status: res.status, ok: await n.expect(res) });
  }

  // The same posting pasted twice at once: the unique key settles it and BOTH
  // requests get an answer, rather than the loser reading on an aborted
  // transaction and returning a 500.
  const twice = {
    companyName: 'Smoke Race',
    title: 'Race Engineer',
    url: '',
    location: 'Berlin',
    description: POSTING,
  };
  const raced = await Promise.all([app.request('/jobs/new', form(twice)), app.request('/jobs/new', form(twice))]);
  rows.push({
    route: 'POST /jobs/new twice at once (both 303)',
    url: '/jobs/new',
    status: raced[0]!.status,
    ok: raced.every((r) => r.status === 303 && /^\/jobs\/\d+/.test(r.headers.get('location') ?? '')),
  });

  // "Fetch now" while another fetch holds the lock, as the worker's tick
  // would: the run is accepted and does nothing — no source read, no alert,
  // no AI — because two at once would score the same postings twice.
  const held = await tryFetchLock();
  if (!held) throw new Error('route smoke: the fetch lock is already taken');
  try {
    const started = await app.request('/runs/fetch-now', form({}));
    const runId = (started.headers.get('location') ?? '').split('/').pop() ?? '';
    const run = await settled(() => getFetchRun(runId));
    rows.push({
      route: 'POST /runs/fetch-now while another fetch holds the lock (overlap)',
      url: '/runs/fetch-now',
      status: started.status,
      ok: started.status === 303 && run?.stats?.reason === 'overlap',
    });
  } finally {
    await held.release();
  }

  rows.push(...(await importChecks()));
  rows.push(...(await folderChecks()));
  rows.push(...(await screenedJobChecks()));
  rows.push(...(await withdrawnOfferChecks()));
  rows.push(await packAgainCheck(f.jobId));
  rows.push(await packCancelCheck(f.jobId));
  rows.push(...(await engineTroubleChecks()));
  rows.push(await ledgerUpdateCheck(f.jobId));
  rows.push(await recordedBandCheck());
  rows.push(...(await compressionChecks()));

  // The Overview itself. A fresh database sends `/` to /welcome, so until here
  // the dashboard was never drawn: setup is skipped, a scored match and a day
  // of the funnel are put in place, and the page is asked under every range of
  // its chart, under a technology, and under values nobody offers.
  await prisma.company.create({
    data: {
      name: 'Smoke Stats',
      atsType: 'MANUAL',
      atsToken: 'smoke-stats',
      active: false,
      jobs: {
        create: {
          externalId: 'smoke-match',
          title: 'Node Engineer',
          url: '',
          location: 'Remote',
          description: POSTING,
          postedAt: new Date(),
          status: 'ALERTED',
          fitScore: 88,
          alertedAt: new Date(),
          techMatch: ['node.js', 'typescript'],
        },
      },
    },
  });
  await addToFunnel(new Date(), { fetched: 40, filterRejected: 30, duplicate: 2, classified: 8, matched: 1, alerted: 1 });
  const skipped = await app.request('/welcome/skip', form({}));
  rows.push({ route: 'POST /welcome/skip (setup skipped)', url: '/welcome/skip', status: skipped.status, ok: skipped.status === 303 });
  for (const url of OVERVIEW_VARIANTS) {
    const res = await app.request(url, { headers: ORIGIN });
    const html = res.status === 200 ? await res.text() : '';
    rows.push({
      route: `GET ${url} (the Overview, with its chart)`,
      url,
      status: res.status,
      ok: res.status === 200 && html.includes('data-plot') && html.includes('Node.js'),
    });
  }

  const pseudo = await pseudoPass([...gets, ...PSEUDO_VARIANTS].map((route) => fill(route, f)));
  rows.push(...pseudo.rows);

  const failed = rows.filter((r) => !r.ok);
  const width = Math.max(...rows.map((r) => r.route.length));
  for (const r of rows) console.log(`${r.ok ? 'ok ' : 'FAIL'}  ${r.status}  ${r.route.padEnd(width)}  ${r.url}`);
  console.log(`\n${rows.length} requests, ${rows.length - failed.length} as expected, ${failed.length} failed`);
  console.log(pseudo.report);
  await prisma.$disconnect();
  // A background scan the upload started may still hold a child; the answer is in.
  process.exit(failed.length > 0 ? 1 : 0);
}

const IMPORT_CSV = [
  'Position,Organisation,Job link,Where,About the role,Recruiter email',
  'Backend Developer,Smoke Imports,https://rows.example/jobs/1,Remote,"Owns the ledger service, end to end.",someone@rows.example',
  'Mobile Developer,Smoke Imports,https://rows.example/jobs/2,Lisbon,Owns the offline queue.,someone@rows.example',
  'QA Engineer,Other Smoke,https://rows.example/jobs/3,Porto,Tests both.,other@rows.example',
  ',Other Smoke,https://rows.example/jobs/4,Porto,A row with no title.,other@rows.example',
].join('\r\n');
const IMPORT_MAPPING = { title: 'Position', employer: 'Organisation', url: 'Job link', location: 'Where', description: 'About the role' };

type Check = { route: string; url: string; status: number; ok: boolean };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * #548: what a browser that asks for gzip gets — a page and a stylesheet
 * compressed, a font left as it is (woff2 is compressed already), and a
 * client that does not ask gets the plain bytes.
 */
async function compressionChecks(): Promise<Check[]> {
  const gzip = { headers: { ...ORIGIN, 'accept-encoding': 'gzip' } };
  const checks: { route: string; url: string; init: RequestInit; expect: (res: Response) => Promise<boolean> }[] = [
    {
      route: 'GET /companies asking for gzip (compressed, and whole)',
      url: '/companies',
      init: gzip,
      expect: async (res) =>
        res.headers.get('content-encoding') === 'gzip' && res.body !== null && (await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text()).includes('</html>'),
    },
    {
      route: 'GET /static/tailwind.css asking for gzip (compressed)',
      url: '/static/tailwind.css',
      init: gzip,
      expect: async (res) => res.headers.get('content-encoding') === 'gzip',
    },
    {
      route: 'GET a bundled font asking for gzip (left as it is)',
      url: '/static/fonts/inter-latin.woff2',
      init: gzip,
      expect: async (res) => !res.headers.has('content-encoding'),
    },
    {
      route: 'GET /companies not asking for gzip (plain)',
      url: '/companies',
      init: { headers: ORIGIN },
      expect: async (res) => !res.headers.has('content-encoding') && (await res.text()).includes('</html>'),
    },
  ];
  const out: Check[] = [];
  for (const c of checks) {
    const res = await app.request(c.url, c.init);
    out.push({ route: c.route, url: c.url, status: res.status, ok: res.status === 200 && (await c.expect(res)) });
  }
  return out;
}

/**
 * #413: an engine whose last calls all failed says so on AI usage and on its
 * card, whatever the probe finds installed. Three calls that found no server
 * are written for the engine this run asks first; both pages are then read.
 */
async function engineTroubleChecks(): Promise<Check[]> {
  const at = new Date();
  for (let i = 0; i < 3; i++) {
    await recordAiCall({ at, durationMs: 1, feature: 'classifier', viaFallback: false, engine: 'claude_code', model: '', outcome: 'unreachable', billing: 'plan', spend: null });
  }
  const usage = await app.request('/ai', { headers: ORIGIN });
  const tab = await app.request('/settings?tab=ai', { headers: ORIGIN });
  const usageHtml = usage.status === 200 ? await usage.text() : '';
  const tabHtml = tab.status === 200 ? await tab.text() : '';
  return [
    { route: 'GET /ai with an engine whose last calls all failed (said first, no all-clear)', url: '/ai', status: usage.status, ok: usageHtml.includes('found no server answering') && !usageHtml.includes('Nothing was billed') },
    { route: 'GET /settings?tab=ai with that engine (its card says calls failing)', url: '/settings?tab=ai', status: tab.status, ok: tabHtml.includes('calls failing') && tabHtml.includes('found no server answering') },
  ];
}

/** An engine's whole window of recent attempts, as `ai-ledger.ts:loadRecentAttempts` reads it. */
const RECENT_WINDOW = 20;

/**
 * The ledger's two updates on a real database (#463, #483): scoring calls
 * written before their posting had a row are named on the fixture job, and
 * replies the caller could not read turn `unparsed` — a window of them, so
 * the engine's trouble on AI usage is that, whatever the run before wrote.
 */
async function ledgerUpdateCheck(jobId: number): Promise<Check> {
  const ids: number[] = [];
  for (let i = 0; i < RECENT_WINDOW; i++) {
    const id = await recordAiCall({ at: new Date(), durationMs: 1, feature: 'classifier', viaFallback: false, engine: 'claude_code', model: '', outcome: 'ok', billing: 'plan', spend: null });
    if (id !== null) ids.push(id);
  }
  await attributeCalls(ids, jobId);
  for (const id of ids) await markUnparsed(id);
  const rows = await prisma.aiCall.findMany({ where: { id: { in: ids } }, select: { jobId: true, outcome: true } });
  const usage = await app.request('/ai', { headers: ORIGIN });
  const html = usage.status === 200 ? await usage.text() : '';
  return {
    route: 'GET /ai after scoring replies named on their posting and marked unparsed (try another model)',
    url: '/ai',
    status: usage.status,
    ok:
      rows.length === RECENT_WINDOW &&
      rows.every((r) => r.jobId === jobId && r.outcome === 'unparsed') &&
      html.includes('ApplyPack could not read') &&
      html.includes(`${RECENT_WINDOW} answered, but could not be read`),
  };
}

/**
 * #483: the run page states this install's own time for a step once ten
 * calls answered on the engine and model that will take it. The run is
 * claimed and never started, so it waits on its first step while the page
 * is read.
 */
async function recordedBandCheck(): Promise<Check> {
  const runtime = await getAiRuntime();
  const engine = runtime.chainFor('resume-read')[0];
  for (let i = 0; engine && i < TIMED_FROM; i++) {
    await recordAiCall({ at: new Date(), durationMs: 12_000, feature: 'resume-scan', viaFallback: false, engine, model: runtime.modelFor(engine, 'resume'), outcome: 'ok', billing: 'plan', spend: null });
  }
  const { run } = claimRun('smoke:recorded-band', { steps: ['scan'], jobTitle: 'Smoke band', resumeName: 'Smoke band' });
  const res = await app.request(`/target/runs/${run.id}`, { headers: ORIGIN });
  const html = res.status === 200 ? await res.text() : '';
  return {
    route: 'GET /target/runs/:id with ten answered scans on record (their own time, not the generic words)',
    url: '/target/runs/:id',
    status: res.status,
    ok: html.includes('about 12.0s on') && html.includes('going by your last 10 calls'),
  };
}

/**
 * #387: Cancel takes a pack out while it waits in the queue. The row is put
 * back afterwards, queued, as the checks after this one found it.
 */
async function packCancelCheck(jobId: number): Promise<Check> {
  const url = `/jobs/${jobId}/pack/cancel`;
  const res = await app.request(url, form({}));
  // Under `npm start` the worker may have taken the pack first: then it is no longer queued, which is all Cancel promises.
  const left = await prisma.applicationPack.findUnique({ where: { jobId }, select: { status: true } });
  if (!left) await prisma.applicationPack.create({ data: { jobId, trigger: 'manual' } });
  return { route: 'POST /jobs/:id/pack/cancel (a pack in the queue is taken out)', url, status: res.status, ok: res.status === 303 && left?.status !== 'queued' };
}

/**
 * #382: "Prepare again" pressed on a pack the tick queued. The new preparing
 * is the person's: it takes no slot of the day's limit, and once it has
 * finished no message is owed for it. The pack is left queued, as it was.
 */
async function packAgainCheck(jobId: number): Promise<Check> {
  const url = `/jobs/${jobId}/pack`;
  const yesterday = new Date(Date.now() - DAY_MS);
  // As the worker leaves a pack it queued on its own: finished, and carried by a message.
  await prisma.applicationPack.update({ where: { jobId }, data: { trigger: 'auto', status: 'stopped', queuedAt: yesterday, finishedAt: yesterday, notifiedAt: yesterday } });
  const res = await app.request(url, form({}));
  // Only the trigger is asked: under `npm start` the worker may have taken the pack already.
  const again = await prisma.applicationPack.findUnique({ where: { jobId }, select: { trigger: true } });
  const counted = await autoPacksToday(new Date());
  await prisma.applicationPack.update({ where: { jobId }, data: { status: 'stopped' } });
  const owed = (await listUnnotifiedPacks()).length;
  await prisma.applicationPack.update({ where: { jobId }, data: { status: 'queued' } });
  return {
    route: "POST /jobs/:id/pack on a pack the tick queued (the person's now: no slot of today's limit, no message)",
    url,
    status: res.status,
    ok: res.status === 303 && again?.trigger === 'manual' && counted === 0 && owed === 0,
  };
}

/**
 * #833: a dismissed posting old enough for the cleanup, with a screening on
 * it. The cleanup leaves both and takes the posting once the screening is
 * gone; until then Delete on its company names the screening and its applicant.
 */
async function screenedJobChecks(): Promise<Check[]> {
  const company = await prisma.company.create({
    data: {
      name: 'Smoke Board',
      atsType: 'GREENHOUSE',
      atsToken: 'smoke-screened',
      active: false,
      jobs: {
        create: { externalId: 'screened', title: 'Screened Engineer', location: 'Remote', url: '', description: POSTING, postedAt: new Date(0), fetchedAt: new Date(0), status: 'DISMISSED' },
      },
    },
    include: { jobs: { select: { id: true } } },
  });
  const jobId = company.jobs[0]!.id;
  const screening = await createScreening({ jobId, title: 'Smoke hire', postingText: POSTING, rubric: draftRubric(null), retainUntil: new Date(Date.now() + 7 * DAY_MS) });
  await addApplicant(screening.id);
  const left = async () => [await prisma.job.count({ where: { id: jobId } }), await prisma.applicant.count({ where: { screeningId: screening.id } })].join();

  await runCleanupJob();
  const kept = await left();
  const url = '/companies';
  const page = await app.request(url, { headers: ORIGIN });
  const names = (await page.text()).includes('1 job, and with them 1 screening and 1 applicant?');
  // Gone already is the bug itself: the check below says so instead of a crash here.
  if (kept === '1,1') await deleteScreening(screening.id);
  await runCleanupJob();
  const swept = await left();
  await prisma.company.delete({ where: { id: company.id } });
  return [
    { route: 'cleanup leaves a dismissed job a screening stands on, and takes it once the screening is gone', url: '-', status: 200, ok: kept === '1,1' && swept === '0,0' },
    { route: 'GET /companies (Delete names the screening and its applicant)', url, status: page.status, ok: page.status === 200 && names },
  ];
}

/**
 * #833: France Travail offers unverified past the licence's two days (no key
 * here, so no request). One nobody touched but for a screening, one applied
 * to, one an older version had withdrawn with its text left in the screening.
 * The mirror takes the text and the employer and keeps the applicant; a
 * posting the person pastes afterwards outlives the offer coming back and
 * being withdrawn again.
 */
async function withdrawnOfferChecks(): Promise<Check[]> {
  const now = new Date();
  const old = new Date(now.getTime() - 5 * DAY_MS);
  const offer = { title: 'Withdrawn Engineer', location: 'Lyon', postedAt: old, fetchedAt: old };
  const live = { url: 'https://offers.example/1', description: POSTING, employer: 'Smoke Employeur', employerKey: 'smoke employeur' };
  const company = await prisma.company.create({
    data: {
      name: 'Smoke Offres',
      atsType: 'FRANCETRAVAIL',
      atsToken: 'smoke-withdrawn',
      active: false,
      jobs: {
        create: [
          { ...offer, ...live, externalId: 'screened', descriptionOriginal: POSTING, alertHeldAt: old },
          { ...offer, ...live, externalId: 'applied', status: 'APPLIED', appliedAt: old, pipelineStage: 'applied' },
          { ...offer, externalId: 'earlier', status: 'SAVED', url: 'https://www.francetravail.fr/', description: 'This offer was withdrawn from France Travail on 2026-12-01.' },
        ],
      },
    },
    include: { jobs: { select: { id: true, externalId: true } } },
  });
  const screen = async (externalId: string) => {
    const jobId = company.jobs.find((j) => j.externalId === externalId)!.id;
    const { id } = await createScreening({ jobId, title: 'Smoke withdrawn hire', postingText: POSTING, rubric: draftRubric(null), retainUntil: new Date(now.getTime() + 7 * DAY_MS) });
    await addApplicant(id);
    return id;
  };
  const id = await screen('screened');
  const earlier = await screen('earlier');
  const stored = (screeningId: number) =>
    prisma.screening.findUnique({
      where: { id: screeningId },
      select: { postingText: true, _count: { select: { applicants: true } }, job: { select: { employer: true, employerKey: true, description: true, descriptionOriginal: true, alertHeldAt: true } } },
    });

  await syncFranceTravail(EMPTY_CONTEXT);
  const after = await stored(id);
  const before = await stored(earlier);
  const url = `/screen/${id}`;
  const page = await app.request(url, { headers: ORIGIN });
  const says = (await page.text()).includes('This screening has no posting text.');
  const board = await app.request('/applications', { headers: ORIGIN });
  const boardText = await board.text();
  const own = [
    'We hire a backend engineer in Lyon. Three years with Node.js, French and English, two days a week in the office.',
    'You will look after the billing API with one colleague and talk to the accounting team yourself. Salary from 48 000 euros.',
  ].join(' ');
  await app.request(`${url}/posting`, form({ postingText: own }));
  await prisma.company.update({ where: { id: company.id }, data: { jobs: { updateMany: { where: { externalId: 'screened' }, data: live } } } });
  await syncFranceTravail({ ...EMPTY_CONTEXT, now: new Date(now.getTime() + 5 * DAY_MS) });
  const later = await stored(id);
  await prisma.company.delete({ where: { id: company.id } });
  const job = after?.job;
  return [
    {
      route: "the France Travail mirror keeps a screening and its applicant, without the offer's text and employer",
      url: '-',
      status: 200,
      ok: after?._count.applicants === 1 && after.postingText === '' && !job?.description.includes(POSTING) && [job?.descriptionOriginal, job?.employer, job?.employerKey, job?.alertHeldAt].every((v) => v === null),
    },
    { route: 'an offer withdrawn by an older version loses the copy in its screening', url: '-', status: 200, ok: before?.postingText === '' && before._count.applicants === 1 },
    { route: 'GET /screen/:id with its posting text gone (says so)', url, status: page.status, ok: page.status === 200 && says },
    { route: 'GET /applications (a withdrawn offer stays on the board and names nobody)', url: '/applications', status: board.status, ok: board.status === 200 && boardText.includes('Withdrawn Engineer') && !boardText.includes('Smoke Employeur') },
    { route: 'a posting pasted after the withdrawal outlives a second one', url: '-', status: 200, ok: later?.postingText === own && later._count.applicants === 1 && later.job.employer === null },
  ];
}

/**
 * ADR 0062: a file of rows through its preview and its import, with fetching
 * paused so no engine is asked. While a fetch holds the lock the first press
 * stores nothing and keeps the rows; the second stores them unscored under an
 * inactive IMPORT source; the same file again adds nothing; deleting the
 * source takes its jobs.
 */
async function importChecks(): Promise<Check[]> {
  const out: Check[] = [];
  const check = (route: string, url: string, res: Response, ok: boolean): void => {
    out.push({ route, url, status: res.status, ok });
  };
  const wasFetching = (await getSettings()).fetchingEnabled;
  await setFetchingEnabled(false);
  // A migrated database with nothing seeded has no search, and an import with none running stores nothing.
  if ((await listActiveProfiles()).length === 0) {
    await prisma.profile.create({ data: { ...blankProfileInput(), name: 'Smoke search', active: true } });
  }
  const upload = (): Promise<Response> => {
    const body = new FormData();
    body.set('sourceName', 'Smoke export');
    body.set('file', new File([IMPORT_CSV], 'smoke.csv', { type: 'text/csv' }));
    return Promise.resolve(app.request('/jobs/import', { method: 'POST', headers: ORIGIN, body }));
  };
  const imported = (): Promise<number> => prisma.job.count({ where: { company: { atsType: 'IMPORT' } } });
  const pressImport = async (preview: string): Promise<{ res: Response; run: ReturnType<typeof getRun> }> => {
    const res = await app.request(preview, form(IMPORT_MAPPING));
    return { res, run: await settled(() => getRun((res.headers.get('location') ?? '').split('/').pop() ?? '')) };
  };

  const first = await upload();
  const preview = first.headers.get('location') ?? '';
  check('POST /jobs/import (a .csv upload)', '/jobs/import', first, first.status === 303 && /^\/jobs\/import\/[0-9a-f-]{36}$/.test(preview));
  const page = await app.request(preview, { headers: ORIGIN });
  const html = page.status === 200 ? await page.text() : '';
  check(
    'GET /jobs/import/:token (the mapping, three rows, the counts; no column about a person)',
    preview,
    page,
    html.includes('Which column is which') && html.includes('3 of them jobs') && !html.includes('Recruiter email') && !html.includes('someone@rows.example'),
  );
  // A hand-made POST naming the column the page never offers: refused, and nothing is written.
  const crafted = await app.request(preview, form({ ...IMPORT_MAPPING, employer: 'Recruiter email' }));
  check(
    'POST /jobs/import/:token mapping a column about a person (refused)',
    preview,
    crafted,
    crafted.status === 303 && crafted.headers.get('location') === preview && (await prisma.company.count({ where: { atsType: 'IMPORT' } })) === 0,
  );
  // Import pressed with a select changed since the preview: back to the preview with the new columns kept,
  // and nothing written — the rows are stored only as three of them were shown (#404).
  const unseen = await app.request(preview, form({ ...IMPORT_MAPPING, description: 'Where' }));
  const redrawn = unseen.status === 303 ? await (await app.request(preview, { headers: ORIGIN })).text() : '';
  const descriptionSelect = /<select[^>]*name="description"[\s\S]*?<\/select>/.exec(redrawn)?.[0] ?? '';
  check(
    'POST /jobs/import/:token with a column changed since the preview (shown first, nothing written)',
    preview,
    unseen,
    unseen.status === 303 &&
      unseen.headers.get('location') === preview &&
      (unseen.headers.get('set-cookie') ?? '').includes('flash=') &&
      /<option[^>]*value="Where"[^>]*selected/.test(descriptionSelect) &&
      (await prisma.company.count({ where: { atsType: 'IMPORT' } })) === 0,
  );
  const mapped = await app.request(`${preview}/mapping`, form(IMPORT_MAPPING));
  check('POST /jobs/import/:token/mapping', `${preview}/mapping`, mapped, mapped.status === 303 && mapped.headers.get('location') === preview);
  const foreign = await app.request(preview, {
    method: 'POST',
    headers: { origin: 'http://evil.example', host: 'localhost', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(IMPORT_MAPPING).toString(),
  });
  check('POST /jobs/import/:token from another origin (refused)', preview, foreign, foreign.status === 403);

  const held = await tryFetchLock();
  if (!held) throw new Error('route smoke: the fetch lock is already taken');
  try {
    const { res, run } = await pressImport(preview);
    check(
      'POST /jobs/import/:token while a fetch holds the lock (nothing stored, the rows kept)',
      preview,
      res,
      res.status === 303 && run?.stage === 'done' && run.flashKind === 'warn' && run.resultUrl === preview && (await imported()) === 0,
    );
  } finally {
    await held.release();
  }

  const { res: stored, run } = await pressImport(preview);
  const source = await prisma.company.findFirst({ where: { atsType: 'IMPORT' }, include: { jobs: { select: { fitScore: true, employer: true } } } });
  check(
    'POST /jobs/import/:token while paused (stored unscored under an inactive source)',
    preview,
    stored,
    stored.status === 303 &&
      run?.stage === 'done' &&
      run.resultUrl === '/jobs' &&
      source?.active === false &&
      source.sourceConfig !== null &&
      source.jobs.length === 3 &&
      source.jobs.every((j) => j.fitScore === null && j.employer !== null),
  );

  // The same file again holds nothing new: its preview offers no Import, and the form posted anyway is refused
  // for that reason before anything is written (#364) — back to the preview, with the sentence.
  const again = await upload();
  const againPreview = again.headers.get('location') ?? '';
  const second = await pressImport(againPreview);
  check(
    'POST /jobs/import/:token with the same file again (refused: nothing new, no run, nothing written)',
    '/jobs/import',
    second.res,
    second.res.status === 303 && second.res.headers.get('location') === againPreview && (second.res.headers.get('set-cookie') ?? '').includes('flash=') && (await imported()) === 3,
  );
  // A screening on one of its jobs goes with the source, so Delete names it (#833).
  const screened = await prisma.job.findFirstOrThrow({ where: { companyId: source?.id ?? 0 }, select: { id: true } });
  const screening = await createScreening({ jobId: screened.id, title: 'Smoke import hire', postingText: POSTING, rubric: draftRubric(null), retainUntil: new Date(Date.now() + 7 * DAY_MS) });
  await addApplicant(screening.id);
  const list = await app.request('/jobs/import', { headers: ORIGIN });
  const listed = await list.text();
  check(
    'GET /jobs/import with a source imported (Delete names its screening and applicant)',
    '/jobs/import',
    list,
    list.status === 200 && listed.includes('Smoke export') && listed.includes('3 jobs, and with them 1 screening and 1 applicant?'),
  );
  const removed = await app.request(`/jobs/import/sources/${source?.id ?? 0}/delete`, form({}));
  check('POST /jobs/import/sources/:id/delete (the source and its jobs)', '/jobs/import/sources/:id/delete', removed, removed.status === 303 && (await imported()) === 0);

  await setFetchingEnabled(wasFetching);
  return out;
}

/**
 * ADR 0062: a folder a tool writes into, from Check to the ledger. The folder
 * is this run's own, under the one root route-smoke-env.ts names; fetching is
 * paused, so no engine is asked. Check stores nothing; Add stores the row
 * switched off; the first check reads the file and stores its rows; the
 * second reads nothing; a path outside the root is refused.
 */
async function folderChecks(): Promise<Check[]> {
  const out: Check[] = [];
  const check = (route: string, url: string, res: Response, ok: boolean): void => {
    out.push({ route, url, status: res.status, ok });
  };
  const inbox = SMOKE_INBOX;
  const file = path.join(inbox, 'run-1.json');
  await fs.writeFile(
    file,
    JSON.stringify([
      { id: 'f1', title: 'Backend Developer', company: 'Smoke Folder Co', url: 'https://rows.example/f/1', location: 'Remote' },
      { id: 'f2', title: 'Mobile Developer', company: 'Smoke Folder Co', url: 'https://rows.example/f/2', location: 'Lisbon' },
    ]),
  );
  // Written a minute ago, as far as the look can tell: a file changed this second waits.
  const settledAt = new Date(Date.now() - 60_000);
  await fs.utimes(file, settledAt, settledAt);
  const wasFetching = (await getSettings()).fetchingEnabled;
  await setFetchingEnabled(false);
  const mapping = { title: 'title', employer: 'company', url: 'url', location: 'location', id: 'id' };
  const stored = (): Promise<number> => prisma.job.count({ where: { company: { atsType: 'FOLDER' } } });
  const checkNow = async (id: number): Promise<Response> => {
    const res = await app.request(`/companies/${id}/check-now`, form({}));
    await settled(() => getFetchRun((res.headers.get('location') ?? '').split('/').pop() ?? ''));
    return res;
  };

  try {
    const outside = await app.request('/companies/folder/check', form({ path: path.dirname(inbox) }));
    check('POST /companies/folder/check outside the named root (refused)', '/companies/folder/check', outside, outside.status === 303 && outside.headers.get('location') === '/companies');
    const preview = await app.request('/companies/folder/check', form({ path: inbox, name: 'Smoke folder' }));
    const html = preview.status === 200 ? await preview.text() : '';
    check(
      'POST /companies/folder/check (what is in it, the mapping, the next check)',
      '/companies/folder/check',
      preview,
      html.includes('1 file of rows') && html.includes('Which column is which') && html.includes('2 rows of the files it reads are jobs') && (await prisma.company.count({ where: { atsType: 'FOLDER' } })) === 0,
    );
    const added = await app.request('/companies/folder', form({ path: inbox, name: 'Smoke folder', include: '', ...mapping }));
    const folder = await prisma.company.findFirst({ where: { atsType: 'FOLDER' } });
    check('POST /companies/folder (added, switched off)', '/companies/folder', added, added.status === 303 && folder?.active === false && folder.sourceConfig !== null);
    if (!folder) return out;
    // #405: the folder's own card carries the switch, and says when its last check failed.
    await prisma.company.update({ where: { id: folder.id }, data: { lastFetchStatus: 'slug_gone', consecutiveFailures: 2 } });
    const offPage = await app.request('/companies', { headers: ORIGIN });
    const card = /<section[^>]*id="folders"[\s\S]*?<\/section>/.exec(offPage.status === 200 ? await offPage.text() : '')?.[0] ?? '';
    check(
      'GET /companies with a folder that is off and failing (its card: the switch, the failure)',
      '/companies',
      offPage,
      card.includes(`/companies/${folder.id}/toggle-active`) && card.includes('Folder not found') && card.includes('2 checks in a row') && card.includes(`/companies/${folder.id}/files#moved`),
    );
    await prisma.company.update({ where: { id: folder.id }, data: { lastFetchStatus: null, consecutiveFailures: 0 } });

    const off = await app.request(`/companies/${folder.id}/check-now`, form({}));
    check('POST /companies/:id/check-now on a folder that is off (refused)', `/companies/${folder.id}/check-now`, off, off.status === 303 && off.headers.get('location') === '/companies');
    await app.request(`/companies/${folder.id}/toggle-active`, form({ on: '1' }));
    const first = await checkNow(folder.id);
    const ledger = await prisma.sourceFile.findMany({ where: { companyId: folder.id } });
    check(
      'POST /companies/:id/check-now on a folder (the file read once, its rows stored unscored)',
      `/companies/${folder.id}/check-now`,
      first,
      first.status === 303 && (await stored()) === 2 && ledger.length === 1 && ledger[0]?.status === 'done' && ledger[0].jobCount === 2 && ledger[0].sha256 !== null,
    );
    const second = await checkNow(folder.id);
    const after = await prisma.company.findUnique({ where: { id: folder.id }, select: { lastFetchStatus: true } });
    check('POST /companies/:id/check-now again (nothing read, nothing new)', `/companies/${folder.id}/check-now`, second, second.status === 303 && (await stored()) === 2 && after?.lastFetchStatus === 'empty');
    out.push(...(await movedFolderChecks(folder.id, inbox, checkNow, stored)));
    const files = await app.request(`/companies/${folder.id}/files`, { headers: ORIGIN });
    check('GET /companies/:id/files (the per-file list)', `/companies/${folder.id}/files`, files, files.status === 200 && (await files.text()).includes('2 rows read as jobs'));
    const list = await app.request('/companies', { headers: ORIGIN });
    check('GET /companies with a folder among the sources', '/companies', list, list.status === 200 && (await list.text()).includes('1 file · 0 new at the last check'));
    // #396: "Read every file again" puts the read file back to waiting; the next check reads it from its first row and stores nothing twice.
    const reread = await app.request(`/companies/${folder.id}/files/reread`, form({}));
    const waiting = await prisma.sourceFile.findFirst({ where: { companyId: folder.id } });
    check(
      'POST /companies/:id/files/reread (the read file waits again, nothing in the folder touched)',
      `/companies/${folder.id}/files/reread`,
      reread,
      reread.status === 303 && reread.headers.get('location') === `/companies/${folder.id}/files` && waiting?.status === 'waiting' && waiting.sha256 === null && waiting.rowsRead === 0,
    );
    const third = await checkNow(folder.id);
    const again = await prisma.sourceFile.findFirst({ where: { companyId: folder.id } });
    check('POST /companies/:id/check-now after it (read again, its rows already stored)', `/companies/${folder.id}/check-now`, third, third.status === 303 && (await stored()) === 2 && again?.status === 'done' && again.rowsRead === 2);
    const removed = await app.request(`/companies/${folder.id}/delete`, form({}));
    check('POST /companies/:id/delete on a folder (its jobs and its ledger go, its files stay)', `/companies/${folder.id}/delete`, removed, removed.status === 303 && (await stored()) === 0 && (await prisma.sourceFile.count()) === 0 && (await fs.readdir(inbox)).length === 1);
    out.push(...(await savedPostingChecks(path.join(inbox, 'saved'), checkNow, stored)));
  } finally {
    await setFetchingEnabled(wasFetching);
    await fs.rm(inbox, { recursive: true, force: true });
  }
  return out;
}

/**
 * #478: "The folder moved". A path outside the root is refused; a folder of
 * its own inside it is taken, the source keeping its jobs; the check there
 * marks the file it does not list gone; moved back, the file is seen again
 * and not read twice.
 */
async function movedFolderChecks(id: number, inbox: string, checkNow: (id: number) => Promise<Response>, stored: () => Promise<number>): Promise<Check[]> {
  const out: Check[] = [];
  const check = (route: string, res: Response, ok: boolean): void => {
    out.push({ route, url: `/companies/${id}/folder/move`, status: res.status, ok });
  };
  const elsewhere = path.join(inbox, 'elsewhere');
  await fs.mkdir(elsewhere);
  // A source keeps the folder's real path: the temp directory is a link on some systems.
  const token = async (): Promise<string | undefined> => (await prisma.company.findUnique({ where: { id }, select: { atsToken: true } }))?.atsToken;
  try {
    const refused = await app.request(`/companies/${id}/folder/move`, form({ path: path.dirname(inbox) }));
    check('POST /companies/:id/folder/move outside the named root (refused)', refused, refused.status === 303 && (await token()) === (await fs.realpath(inbox)));
    const moved = await app.request(`/companies/${id}/folder/move`, form({ path: elsewhere }));
    check('POST /companies/:id/folder/move (the source reads the new folder, its jobs stay)', moved, moved.status === 303 && (await token()) === (await fs.realpath(elsewhere)) && (await stored()) === 2);
    await checkNow(id);
    const gone = await prisma.sourceFile.findFirst({ where: { companyId: id } });
    const page = await app.request(`/companies/${id}/files`, { headers: ORIGIN });
    check('GET /companies/:id/files after the move (the file the folder no longer holds is gone, kept with its jobs)', page, page.status === 200 && gone?.goneAt !== null && (await page.text()).includes('The last check did not find it'));
    const back = await app.request(`/companies/${id}/folder/move`, form({ path: inbox }));
    await checkNow(id);
    const found = await prisma.sourceFile.findFirst({ where: { companyId: id } });
    check('POST /companies/:id/folder/move back (the file is seen again, not read twice)', back, back.status === 303 && found?.goneAt === null && found.status === 'done' && (await stored()) === 2);
  } finally {
    await fs.rm(elsewhere, { recursive: true, force: true });
  }
  return out;
}

/**
 * Every page once more, in the pseudo-language (ADR 0061): what went through
 * the catalog or the format module comes back in brackets, so the words left
 * outside them are English still written into the code. Since every page was
 * translated the count is a gate, not a meter (#356): one run on any page
 * fails the smoke, as a page that fails in a language other than English
 * does. Data the
 * fixtures put in (a company's name, a posting) counts until its markup says
 * `translate="no"`; that is the same work.
 */
async function pseudoPass(urls: string[]): Promise<{ rows: { route: string; url: string; status: number; ok: boolean }[]; report: string }> {
  const before = await prisma.appSettings.findUnique({ where: { id: SETTINGS_ID }, select: { locale: true } });
  await setLocale(PSEUDO_LOCALE);
  const rows: { route: string; url: string; status: number; ok: boolean }[] = [];
  const perPage: { url: string; runs: string[] }[] = [];
  const read = async (url: string, cookie?: string): Promise<void> => {
    const res = await app.request(url, { headers: cookie ? { ...ORIGIN, cookie } : ORIGIN });
    if (res.status >= 500) rows.push({ route: `GET ${url} in the pseudo-language`, url, status: res.status, ok: false });
    if (res.status !== 200 || !(res.headers.get('content-type') ?? '').includes('text/html')) return;
    const runs = hardcodedText(await res.text())
      .map((run) => run.replace(NOT_INTERFACE, '').trim())
      .filter((run) => /[A-Za-z]{2,}/.test(run));
    perPage.push({ url, runs });
    // The gate (#356): a page holds no English outside the catalog. A word that is data says so in its markup
    // (`translate="no"`, or `lang="en"` for a model's words) and is not counted.
    if (runs.length > 0) {
      const shown = runs.slice(0, PSEUDO_SHOWN).map((run) => JSON.stringify(run.slice(0, PSEUDO_RUN_CHARS))).join(', ');
      rows.push({ route: `GET ${url} in the pseudo-language: ${runs.length} run(s) of English outside the catalog — ${shown}`, url, status: res.status, ok: false });
    }
  };
  try {
    for (const url of urls) await read(url);
    const posted = await app.request(PSEUDO_FLASH.path, form(PSEUDO_FLASH.fields));
    const landing = posted.headers.get('location');
    const cookie = (posted.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const flashed = posted.status === 303 && landing !== null && cookie.includes('flash');
    rows.push({ route: `POST ${PSEUDO_FLASH.path} in the pseudo-language (a flash to draw)`, url: PSEUDO_FLASH.path, status: posted.status, ok: flashed });
    if (flashed) await read(landing, cookie);
  } finally {
    await prisma.appSettings.update({ where: { id: SETTINGS_ID }, data: { locale: before?.locale ?? null } });
  }
  const all = perPage.flatMap((p) => p.runs);
  const distinct = new Set(all);
  const listAt = process.argv.indexOf('--pseudo-list');
  const listFile = listAt >= 0 ? process.argv[listAt + 1] : undefined;
  if (listFile) writeFileSync(listFile, perPage.map((p) => `## ${p.url} (${p.runs.length})\n${p.runs.join('\n')}`).join('\n\n') + '\n');
  const top = [...perPage].sort((a, b) => b.runs.length - a.runs.length).slice(0, PSEUDO_TOP);
  const report = [
    `\npseudo-language pass: ${perPage.length} pages, ${all.length} runs of English outside the catalog (${distinct.size} distinct)`,
    ...top.map((p) => `  ${String(p.runs.length).padStart(5)}  ${p.url}`),
    listFile ? `  every run: ${listFile}` : '  (--pseudo-list <file> writes every run)',
  ].join('\n');
  rows.push({ route: `the pseudo-language pass (${perPage.length} pages drawn)`, url: '', status: 200, ok: perPage.length > 0 });
  return { rows, report };
}

const SAVED_BODY = 'Own the PHP billing services, their APIs and their queues, with two other engineers, remotely across the EU. '.repeat(3);

/**
 * ADR 0062, saved postings, with fetching paused so no engine is asked: a
 * page that states its title and company is stored unscored as a job of the
 * folder, a text file that would need a model to read them waits, and the
 * job page names the file it came from.
 */
async function savedPostingChecks(dir: string, checkNow: (id: number) => Promise<Response>, stored: () => Promise<number>): Promise<Check[]> {
  const out: Check[] = [];
  const check = (route: string, url: string, res: Response, ok: boolean): void => {
    out.push({ route, url, status: res.status, ok });
  };
  await fs.mkdir(dir, { recursive: true });
  const block = { '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Senior PHP Developer', hiringOrganization: { name: 'Smoke Saved Co' }, description: SAVED_BODY };
  await fs.writeFile(path.join(dir, 'page.html'), `<html><head><link rel="canonical" href="https://saved.example/jobs/1"><script type="application/ld+json">${JSON.stringify(block)}</script></head><body><main>${SAVED_BODY}</main></body></html>`);
  await fs.writeFile(path.join(dir, 'note.txt'), `Backend Engineer\n\n${SAVED_BODY}`);
  const settledAt = new Date(Date.now() - 60_000);
  for (const name of ['page.html', 'note.txt']) await fs.utimes(path.join(dir, name), settledAt, settledAt);

  const preview = await app.request('/companies/folder/check', form({ path: dir, name: 'Smoke saved' }));
  const html = preview.status === 200 ? await preview.text() : '';
  check('POST /companies/folder/check on saved postings (read as postings, the newest without AI)', '/companies/folder/check', preview, html.includes('2 saved postings') && html.includes('Senior PHP Developer') && html.includes('https://saved.example/jobs/1'));
  const added = await app.request('/companies/folder', form({ path: dir, name: 'Smoke saved', include: '', holds: 'postings', alerts: 'off' }));
  const folder = await prisma.company.findFirst({ where: { atsType: 'FOLDER', name: 'Smoke saved' } });
  check('POST /companies/folder (saved postings added, no mapping)', '/companies/folder', added, added.status === 303 && folder?.active === false);
  if (!folder) return out;
  await app.request(`/companies/${folder.id}/toggle-active`, form({ on: '1' }));
  const looked = await checkNow(folder.id);
  const job = await prisma.job.findFirst({ where: { companyId: folder.id } });
  const note = await prisma.sourceFile.findFirst({ where: { companyId: folder.id, relPath: 'note.txt' } });
  check(
    'POST /companies/:id/check-now on saved postings while paused (the page stored unscored, the text waits for a model)',
    `/companies/${folder.id}/check-now`,
    looked,
    (await stored()) === 1 && job?.sourceFile === 'page.html' && job.fitScore === null && job.employer === 'Smoke Saved Co' && job.url === 'https://saved.example/jobs/1' && note?.status === 'waiting',
  );
  if (job) {
    const page = await app.request(`/jobs/${job.id}`, { headers: ORIGIN });
    check('GET /jobs/:id for a saved posting (names its folder and file)', `/jobs/${job.id}`, page, page.status === 200 && (await page.text()).includes('page.html'));
  }
  const removed = await app.request(`/companies/${folder.id}/delete`, form({}));
  check('POST /companies/:id/delete on saved postings (its job goes, its files stay)', `/companies/${folder.id}/delete`, removed, removed.status === 303 && (await stored()) === 0 && (await fs.readdir(dir)).length === 2);
  return out;
}

/** A run once it has finished, or null if it never does within the wait. */
async function settled<T extends { stage: string } | null>(read: () => T, waitMs = 10_000): Promise<T | null> {
  const until = Date.now() + waitMs;
  for (;;) {
    const run = read();
    if (run && (run.stage === 'done' || run.stage === 'error')) return run;
    if (Date.now() > until) return null;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
