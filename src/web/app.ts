/*
 * The dashboard assembled — middleware, static files, every route, the error
 * handler — and not served: server.ts listens, scripts/route-smoke.ts calls
 * app.request() against it in-process, which is how every route gets an
 * automated request without a browser (TASKS §20 route-smoke-ci).
 */
import { missingKind, missingPage } from './pages/missing';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { basicAuth } from 'hono/basic-auth';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { config } from '../config';
import { allowedHostNames } from '../dashboard-host';
import { logger } from '../logger';
import { hostGuard, originGuard } from './origin-guard';
import { overviewRoute } from './routes/overview';
import { jobsRoute } from './routes/jobs';
import { packRoute } from './routes/pack';
import { interviewRoute } from './routes/interview';
import { practiceRoute } from './routes/practice';
import { practiceHomeRoute } from './routes/practice-home';
import { practiceRoundsRoute } from './routes/practice-rounds';
import { practiceSpeechRoute } from './routes/practice-speech';
import { practiceVoiceRoute } from './routes/practice-voice';
import { jobsImportRoute } from './routes/jobs-import';
import { companiesRoute } from './routes/companies';
import { foldersRoute } from './routes/folders';
import { watchlistRoute } from './routes/watchlist';
import { runsRoute } from './routes/runs';
import { aiUsageRoute } from './routes/ai-usage';
import { settingsRoute } from './routes/settings';
import { applicationsRoute } from './routes/applications';
import { discoveryRoute } from './routes/discovery';
import { resumesRoute } from './routes/resumes';
import { resumeRenderRoute } from './routes/resume-render';
import { resumeDocumentRoute } from './routes/resume-document';
import { targetRoute } from './routes/target';
import { letterRoute } from './routes/letter';
import { factsRoute } from './routes/facts';
import { keywordsRoute } from './routes/keywords';
import { healthRoute } from './routes/health';
import { welcomeRoute } from './routes/welcome';
import { countriesRoute } from './routes/countries';
import { screenRoute } from './routes/screen';
import { ensureEmployerMode } from './employer-mode';
import { ensureUpdateNotice } from './update-notice';
import { ensureKnownHosts } from '../link-list-store';
import { withDisplayZone } from './display-zone';
import { hasUnseenRelease, withUnseenRelease } from './whats-new';
import { whatsNewRoute } from './routes/whats-new';
import { APP_VERSION } from '../app-version';
import { withFlashCookie } from './flash';
import { getDisplaySettings } from '../settings';
import { withLocale, type Locale } from '../i18n/locale';
import { t } from '../i18n/t';
import { backFor, resolveLanguage, withLanguagePage } from './language';
import { DEFAULT_BODY_BYTES, hasOwnBodyLimit } from './body-limits';

/** The bundled typeface changes far less often than a release: a week, and its URL carries no version. */
const STATIC_FONT_CACHE = 'public, max-age=604800';

const app = new Hono();

// Outermost, so it sees every answer as it leaves (#548): a page is mostly
// repeated class lists and goes out at a fraction of its size to a browser
// that asks for gzip. Hono's content-type list keeps fonts, PDFs and .docx
// files as they are; no route streams a response that must be flushed.
app.use('*', compress());

// The one file that may compile WebAssembly: the worker that hears a spoken
// answer (ADR 0071). A worker is held to the policy its own response carries,
// so the pages keep theirs. Outside secureHeaders, which would overwrite it.
app.use('/static/practice-ears-worker.mjs', async (c, next) => {
  await next();
  c.header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
});

app.use(
  '*',
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      // Nothing from a third party: the Tailwind build and Inter are served
      // from /static (layout.tsx, npm run css).
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", 'data:'],
    },
    xFrameOptions: 'DENY',
    referrerPolicy: 'no-referrer',
  }),
);

// Before anything else answers, and after the secure headers so its refusal
// carries them: a name nobody configured is what a DNS-rebinding page arrives
// as, and every page here — resumes, letters, settings — is worth reading to
// it (dashboard-host.ts).
app.use('*', hostGuard(allowedHostNames(config.WEB_ALLOWED_HOSTS, config.WEB_HOST)));

if (config.WEB_BASIC_AUTH) {
  const [username, ...rest] = config.WEB_BASIC_AUTH.split(':');
  const password = rest.join(':');
  if (username && password) {
    app.use(
      '*',
      basicAuth({
        username,
        password,
        realm: 'applypack',
      }),
    );
    logger.info({ user: username }, 'web: basic auth enabled');
  } else {
    // Fail closed: the operator asked for a lock and got the value wrong.
    // Serving open with a warning in the log is how that goes unnoticed on
    // a host bound to 0.0.0.0 (audit 2026-09-10, SEC-7).
    logger.error('web: WEB_BASIC_AUTH is set but not user:password — refusing to start without the lock');
    process.exit(1);
  }
}

/**
 * Cross-origin writes are refused (issue #69). The dashboard binds to
 * 127.0.0.1 and its Basic Auth is optional, so the attack that actually
 * reaches it is a page in the same browser POSTing to localhost:4747 — this
 * is the check that costs nothing and stops it. Same-origin forms, curl and
 * the repo's own scripts are unaffected; see same-origin.ts for why there is
 * no token, and origin-guard.ts for why the wiring is not inline here.
 */
app.use('*', originGuard());

/**
 * The progress endpoints the pages poll — a fetch tick, a comparison, a
 * watchlist resolve, a screening batch — answer the state at this instant
 * and nothing else. One rule rather than a header per route: they all
 * end in `/state`, the 404 branches need it as much as the 200s, and the
 * next progress page gets it without anyone remembering.
 */
app.use('*', async (c, next) => {
  await next();
  if (c.req.path.endsWith('/state')) c.header('Cache-Control', 'no-store');
});

// serveStatic sends Last-Modified and no Cache-Control, so a browser kept a
// module by heuristic for days after an upgrade and ran last release's code
// against this release's page (#318). It asks every time now; the bundled
// fonts keep a week.
app.use('/static/*', async (c, next) => {
  await next();
  c.header('Cache-Control', c.req.path.startsWith('/static/fonts/') ? STATIC_FONT_CACHE : 'no-cache');
});

// Static files (the browser modules of ADR 0010 among them) never touch the
// database: served before anything that does, so an unreachable Postgres
// cannot turn a stylesheet into a 500.
app.use('/static/*', serveStatic({ root: './src/web/public', rewriteRequestPath: (p) => p.replace(/^\/static/, '') }));

// Tiny request log; also loads the employer-mode switch once, for the sidebar
// (ADR 0049), the zone every date on the page is written in, and the language
// the page is worded in (ADR 0061).
app.use('*', async (c, next) => {
  // The sidebar's one switch. With the database down every route used to
  // die here, /health included — the route decides what a missing database
  // means for it (a 503 on /health), so the failure is logged and passed.
  // An unreachable database answers in English and offers nothing.
  let display: { timezone: string; locale: Locale | null; setupCompleted: boolean; seenVersion: string | null } = { timezone: config.TZ, locale: null, setupCompleted: true, seenVersion: APP_VERSION };
  try {
    await ensureEmployerMode();
    await ensureUpdateNotice();
    await ensureKnownHosts();
    display = await getDisplaySettings();
  } catch (err) {
    logger.warn({ err, path: c.req.path }, 'web: employer mode unknown — database unreachable');
  }
  const language = resolveLanguage({
    stored: display.locale,
    setupCompleted: display.setupCompleted,
    acceptLanguage: c.req.header('accept-language'),
  });
  const started = Date.now();
  await withLocale(language.locale, () =>
    withLanguagePage({ invite: language.invite, back: backFor(c.req.method, c.req.url) }, () =>
      withUnseenRelease(hasUnseenRelease(display.seenVersion, APP_VERSION, display.setupCompleted), () =>
        withDisplayZone(display.timezone, () => withFlashCookie(c.req.url, () => next())),
      ),
    ),
  );
  logger.info(
    {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - started,
    },
    'web: request',
  );
});

// A page that is not there answers as a page (#768): the routes keep their
// one-line `c.text(…, 404)`, and a browser asking for a page gets the layout,
// a sentence and a way back. A script, a download or a progress poll gets the
// line it always got. A form refused in one line is a page too (#798), one past
// the ceiling below among them; a request from another site is turned away
// above this, and keeps its line.
app.use('*', async (c, next) => {
  await next();
  const { status } = c.res;
  const kind = missingKind(c.req.method, status, c.req.path);
  if (kind === null) return;
  if (!c.res.headers.get('content-type')?.startsWith('text/plain')) return;
  if (!(c.req.header('accept') ?? '').includes('text/html') || c.req.path.endsWith('/state')) return;
  // The one refusal here that names what to change.
  const unstorable = t('http.unstorableText');
  const said = kind === 'form' && (await c.res.clone().text()) === unstorable ? unstorable : undefined;
  const page = await c.html(missingPage(kind, said), status as 400 | 404 | 413);
  c.res = undefined;
  c.res = page;
});

// Every POST carries a body ceiling; the upload routes bring their own,
// larger one and are stepped around here (body-limits.ts). It sits inside the
// language middleware above, so a 413 reads in the request's language.
app.use('*', async (c, next) =>
  hasOwnBodyLimit(c.req.method, c.req.path)
    ? next()
    : bodyLimit({ maxSize: DEFAULT_BODY_BYTES, onError: (ctx) => ctx.text(t('http.tooLarge'), 413) })(c, next),
);

app.route('/', overviewRoute);
app.route('/', welcomeRoute);
app.route('/', countriesRoute);
// Before jobsRoute: `/jobs/import` must not be read as `/jobs/:id`.
app.route('/', jobsImportRoute);
app.route('/', jobsRoute);
app.route('/', packRoute);
app.route('/', interviewRoute);
app.route('/', practiceRoute);
app.route('/', practiceSpeechRoute);
app.route('/', practiceVoiceRoute);
// Before the rounds: /practice/export.md is not a round.
app.route('/', practiceHomeRoute);
app.route('/', practiceRoundsRoute);
app.route('/', applicationsRoute);
app.route('/', resumesRoute);
app.route('/', resumeRenderRoute);
app.route('/', resumeDocumentRoute);
app.route('/', targetRoute);
app.route('/', letterRoute);
app.route('/', factsRoute);
app.route('/', keywordsRoute);
// Before the company routes: `/companies/folder` is not a company's id.
app.route('/', foldersRoute);
app.route('/', watchlistRoute);
app.route('/', companiesRoute);
app.route('/', discoveryRoute);
app.route('/', runsRoute);
app.route('/', aiUsageRoute);
app.route('/', whatsNewRoute);
app.route('/', screenRoute);
app.route('/', settingsRoute);
app.route('/', healthRoute);

app.notFound((c) => c.text(t('http.notFound'), 404));

/**
 * A body that is not the multipart it claims to be. undici raises a plain
 * TypeError from `formData()` and hono hands it straight to `onError`, so a
 * malformed upload read as a server fault — it is the request that is
 * wrong. Matched on the message because that is the only signal there is;
 * if a future undici words it differently the answer goes back to 500, which
 * is where it is today.
 */
function isMalformedBody(err: unknown): boolean {
  return err instanceof TypeError && /Failed to parse body as FormData/i.test(err.message);
}

/**
 * Text a text column cannot hold: Postgres refuses a NUL (22021). The files and
 * the pasted posting are cleaned where they are read (`storableText`); a NUL
 * typed into any other field is the request's fault, and says so instead of
 * reading as a server fault.
 */
function isUnstorableText(err: unknown): boolean {
  return err instanceof Error && err.name === 'PrismaClientUnknownRequestError' && /code: "22021"/.test(err.message);
}

app.onError((err, c) => {
  // A status hono itself raised — the 413 of a body past its limit — is the
  // answer, not an accident to flatten into a 500.
  if (err instanceof HTTPException) return err.getResponse();
  if (isMalformedBody(err)) {
    logger.warn({ path: c.req.path }, 'web: malformed request body');
    return c.text(t('http.malformedBody'), 400);
  }
  if (isUnstorableText(err)) {
    logger.warn({ path: c.req.path }, 'web: text a column cannot hold');
    return c.text(t('http.unstorableText'), 400);
  }
  logger.error({ err, path: c.req.path }, 'web: unhandled error');
  return c.text(t('http.serverError'), 500);
});

export { app };
