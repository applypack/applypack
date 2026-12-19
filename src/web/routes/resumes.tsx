/** @jsxImportSource hono/jsx */
import { Hono, type Context } from 'hono';
import { sameTextAs } from '../../resume/duplicate';
import { idParam } from '../params';
import { onceGuard } from '../once-guard';
import { logger } from '../../logger';
import type { ResumeReview } from '@prisma/client';
import { reviewResume } from '../../resume/review';
import { scanResume } from '../../resume/scan';
import { matchResumeToJob } from '../../resume/match';
import { prisma } from '../../db';
import { jobHref } from '../job-tabs';
import { hiringName, postingForPrompt } from '../../employer';
import {
  createResume,
  findResumeWithText,
  deleteImpact,
  deleteResume,
  getLatestReviewForResume,
  getPreviousReview,
  getResume,
  getResumeFiles,
  getResumeOriginal,
  latestReviewByResume,
  listFacts,
  listLatestKeywordTables,
  listMatchesForResume,
  listResumes,
  matchStatsByResume,
  renameResume,
  replaceResumeFile,
  type ResumeSummary,
  saveReviewAnswer,
  setDefaultResume,
  replaceResumeBytes,
  getTailoredCopyFile,
  saveTailoredCopy,
  setTailoredCopyMatch,
  type TailoredCopy,
  versionFileName,
} from '../../resume/store';
import { copyFileName, copyName, type CopyDocument } from '../../resume/tailored';
import { readAnswers, unansweredAsks } from '../../resume/answers';
import { docxStructure, type DocxStructure } from '../../resume/docx-structure';
import { patchDocx } from '../../resume/docx-patch';
import { propsCandidate, readProps, withProps, type DocxProps } from '../../resume/docx-props';
import { DOCX_MIME } from '../../resume/docx-write';
import { cleanDocx, contentDisposition, patchBase, type DraftInput } from '../../resume/draft-document';
import { originalFile } from '../../resume/kept-upload';
import { knobsFrom } from '../../resume/render/knobs';
import { resumeStyle } from '../resume-style';
import { deltaSentence, reviewDelta, type ReviewDelta, type ReviewSnapshot } from '../../resume/review-delta';
import { readReviewAdvice, readReviewGrades } from '../../resume/prompts';
import { coverage, MIN_POSTINGS } from '../../resume/coverage';
import { loadKeywordMatcher } from '../../resume/keyword-matcher';
import { readReviewPromptVersion } from '../../resume/review-score';
import { parseWarnings } from '../../resume/parse-warnings';
import { listProfiles, listProfilesForResume } from '../../profiles';
import { createProfileFromResume, newProfileDraft } from '../profile-from-resume';
import { ResumeDetailPage } from '../pages/resume-detail';
import { FormatComparePage } from '../pages/format-compare';
import { compareFormats, formatSides } from '../format-compare';
import { loadLineDiff } from '../../resume/line-diff';
import { ResumesPage } from '../pages/resumes';
import { clearFlashCookie, flashRedirect, parseFlashCookie } from '../flash';
import { claimRun, startRun, updateRun } from '../target-runs';
import { beginScan, liveScanRun, type ScanCopy } from '../scan-run';
import { runFailure } from '../run-failure';
import { hashShortId } from '../../text-utils';
import {
  MAX_RESUME_NAME_CHARS,
  nameFromFilename,
  readResumeUpload,
  resumeUploadLimit,
} from '../upload';
import { t } from '../../i18n/t';

const MIN_DRAFT_CHARS = 200;
/** A resume runs to a few thousand characters; the model reads 30 k. Past this it is not a resume. */
const MAX_DRAFT_CHARS = 200_000;

export const resumesRoute = new Hono();

resumesRoute.get('/resumes', async (c) => {
  const [resumes, facts, stats, reviews] = await Promise.all([
    listResumes(),
    listFacts(),
    matchStatsByResume(),
    latestReviewByResume(),
  ]);
  return c.html(
    <ResumesPage
      resumes={resumes.map((r) => ({
        ...r,
        matches: stats.get(r.id) ?? null,
        review: reviews.get(r.id) ?? null,
      }))}
      facts={facts}
      flash={parseFlashCookie(c.req.header('cookie'))}
    />,
    200,
    { 'Set-Cookie': clearFlashCookie() },
  );
});

resumesRoute.post('/resumes', resumeUploadLimit('/resumes'), onceGuard(() => 'resumes:upload', () => '/resumes'), async (c) => {
  const form = await c.req.parseBody();
  const upload = await readResumeUpload(form);
  if ('error' in upload) return flashRedirect('/resumes', 'err', upload.error);
  // R16: the same text again is not a second resume, and not a second scan to pay for.
  const same = await findResumeWithText(upload.text);
  if (same) {
    return flashRedirect(`/resumes/${same.id}`, 'warn', t('resume.flash.sameAsExisting', { name: same.name, version: same.version }));
  }
  const name =
    typeof form.name === 'string' && form.name.trim().length > 0
      ? form.name.trim().slice(0, MAX_RESUME_NAME_CHARS)
      : nameFromFilename(upload.sourceFilename);
  const resume = await createResume({ name, ...upload });
  return startScanRun(c, resume, {
    subtitle: t('resume.run.scanSubtitle', { name }),
    onScanned: () => t('resume.flash.uploaded', { name }),
    onFailed: t('resume.flash.uploadedScanFailed', { name }),
  });
});

resumesRoute.post('/resumes/:id/replace', resumeUploadLimit('/resumes'), onceGuard((c) => `resumes:replace:${c.req.param('id')}`, (c) => `/resumes/${c.req.param('id')}`), async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const current = await getResume(id);
  if (!current) return c.text(t('http.notFound'), 404);
  const upload = await readResumeUpload(await c.req.parseBody());
  if ('error' in upload) return flashRedirect(`/resumes/${id}`, 'err', upload.error);
  // R16: a new version that reads like the one in place changes nothing, and would pay for a scan of it.
  if (sameTextAs(upload.text, [current])) {
    return flashRedirect(`/resumes/${id}`, 'warn', t('resume.flash.sameAsCurrent', { version: current.version }));
  }
  const resume = await replaceResumeFile(id, upload);
  return startScanRun(c, resume, {
    subtitle: t('resume.run.rescanSubtitle', { name: resume.name, version: resume.version }),
    onScanned: () => t('resume.flash.versionUploaded', { version: resume.version }),
    onFailed: t('resume.flash.versionScanFailed', { version: resume.version }),
  });
});

// TASKS R14: the same resume as another file, read beside the saved one — rendered, never stored, no AI.
resumesRoute.post('/resumes/:id/compare-format', resumeUploadLimit('/resumes'), async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const resume = await getResume(id);
  if (!resume) return c.text(t('http.notFound'), 404);
  const upload = await readResumeUpload(await c.req.parseBody());
  if ('error' in upload) return flashRedirect(`/resumes/${id}#ats`, 'err', upload.error);
  const [saved, uploaded] = formatSides(resume.sourceFilename, resume.version, upload.sourceFilename);
  const { diffLines } = await loadLineDiff();
  const result = compareFormats({ ...saved, text: resume.text }, { ...uploaded, text: upload.text }, diffLines);
  return c.html(<FormatComparePage resume={resume} files={[resume.sourceFilename, upload.sourceFilename]} result={result} />);
});

resumesRoute.get('/resumes/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const [resume, matches, review, linkedProfiles, profiles, impact, tables, facts] = await Promise.all([
    getResume(id),
    listMatchesForResume(id),
    getLatestReviewForResume(id),
    listProfilesForResume(id),
    listProfiles(),
    deleteImpact(id),
    listLatestKeywordTables(id),
    listFacts(),
  ]);
  if (!resume) return c.text(t('http.notFound'), 404);
  // What the compared postings keep asking for (N10): no AI, the stored
  // tables read against the text as it is now. The scratch row's tables
  // belong to one-off files, not to a resume.
  const missing =
    resume.hidden || tables.length < MIN_POSTINGS ? null : coverage(tables, resume.text, facts, await loadKeywordMatcher());
  // The template check is recomputed from the bytes on every view (ADR 0038) —
  // 40 KB of XML, sub-millisecond. Only a .docx is read; a 5 MB PDF is not
  // pulled out of the database to learn its extension.
  const original = isDocx(resume.sourceFilename) ? await getResumeOriginal(id) : null;
  const docx = original ? Buffer.from(original.original) : null;
  const structure: DocxStructure | null = docx ? docxStructure(docx) : null;
  const props: DocxProps | null = docx ? readProps(docx) : null;
  // The run before this one, so the card can say what the edits changed.
  const previous = review ? await getPreviousReview(id, review.id) : null;
  return c.html(
    <ResumeDetailPage
      resume={resume}
      matches={matches}
      coverage={missing}
      review={review}
      answers={readAnswers(resume.answers)}
      reviewDelta={deltaFor(review, previous)}
      deleteImpact={impact}
      warnings={parseWarnings(resume.text)}
      scanRunId={liveScanRun(resume)?.id ?? null}
      structure={structure}
      props={props}
      // The draft the "Create a search" button would save — rendered, not
      // stored (ADR 0015). Only a scanned resume has anything to say.
      search={{
        linkedProfiles,
        draft: resume.scannedAt && !resume.hidden ? newProfileDraft(resume, profiles.map((p) => p.name)) : null,
      }}
      flash={parseFlashCookie(c.req.header('cookie'))}
    />,
    200,
    { 'Set-Cookie': clearFlashCookie() },
  );
});

resumesRoute.get('/resumes/:id/download', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const row = await getResumeOriginal(id);
  if (!row) return c.text(t('http.notFound'), 404);
  return fileResponse(row.original, row.sourceFilename, row.mimeType);
});

/** The file the person uploaded, when a Save as vN has since written the one in place (#590). */
resumesRoute.get('/resumes/:id/download/original', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const row = await getResumeFiles(id);
  if (!row) return c.text(t('http.notFound'), 404);
  const file = originalFile(row);
  return fileResponse(file.bytes, file.name, file.mime);
});

function fileResponse(bytes: Uint8Array, filename: string, mime: string): Response {
  return new Response(Buffer.from(bytes), {
    headers: {
      'Content-Type': mime,
      'Content-Disposition': contentDisposition(filename.replace(/[\r\n]/g, '')),
    },
  });
}

resumesRoute.post('/resumes/:id/draft', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const current = await getResume(id);
  if (!current) return c.text(t('http.notFound'), 404);
  const form = await c.req.parseBody();
  const text = typeof form.text === 'string' ? form.text.replace(/\r\n/g, '\n').trim() : '';
  if (text.length < MIN_DRAFT_CHARS) {
    return flashRedirect(`/resumes/${id}`, 'err', t('resume.flash.draftTooShort'));
  }
  if (text.length > MAX_DRAFT_CHARS) {
    return flashRedirect(`/resumes/${id}`, 'err', t('resume.flash.draftTooLong', { max: MAX_DRAFT_CHARS }));
  }
  // A one-off check from the Tailor resume page is not a resume: its text belongs to
  // the comparison, which keeps its own snapshot of it. Saving one used to mint
  // a row on /resumes named after the company — the surest way to end up with
  // six resumes and no idea which is the real one.
  if (current.hidden) {
    return flashRedirect(`/resumes`, 'err', t('resume.flash.oneOffNotSaved'));
  }
  // What the edits are relative to — the text the editor started from. Without
  // it a .docx cannot be patched (the diff would be against nothing) and the
  // save is the clean version (ADR 0059). A draft's is read off the file (#608).
  const base = {
    baseText: typeof form.baseText === 'string' ? form.baseText.replace(/\r\n/g, '\n').trim() : '',
    draft: form.draft === '1',
  };
  const jobId = idParam(form.jobId);
  const editedOn = idParam(form.matchId);
  const job = Number.isFinite(jobId)
    ? await prisma.job.findUnique({ where: { id: jobId }, include: { company: { select: { name: true, atsType: true } } } })
    : null;

  // Claimed BEFORE the save, not after: this route's side effect is a new
  // resume version, so a second submit that got as far as saving would leave
  // a duplicate version behind whatever the run registry then did. Keyed on
  // the text, because that is what the user submitted (issue #76).
  const { run, joined } = claimRun(`draft:${id}:${hashShortId(text)}:${job?.id ?? ''}`, {
    steps: job ? ['keywords'] : ['scan'],
    jobTitle: job?.title ?? '',
    resumeName: '',
    jobId: job?.id,
    // A copy for a posting is not a re-reading of the resume: the page says what is being saved (ADR 0066).
    heading: job ? { running: t('copy.run.running'), failed: t('copy.run.failed') } : { running: t('resume.run.draftRunning'), failed: t('resume.run.draftFailed') },
    subtitle: t(job ? 'copy.run.saving' : 'resume.run.saving'),
    // Saved from Tailor resume, the run goes back there and its result lands there (#580).
    ...(job
      ? { backUrl: `/jobs/${job.id}/target`, backLabel: t('target.run.backToComparison') }
      : { backUrl: `/resumes/${id}`, backLabel: t('resume.backToResume') }),
  });
  if (joined) return c.redirect(`/target/runs/${run.id}`, 303);

  // The save happens inside the run, so a failure lands on the progress page
  // as an error instead of stranding a claimed run nothing will ever finish.
  // Scan and match are the slow part after it: two AI calls back to back is
  // the worst wait on the site, which is why this gets a run at all.
  startRun(run.id, async () => {
    let reason = '';
    const noteReason = (r: string) => {
      reason = r;
    };
    if (!job) {
      const { resume, note, document } = await saveEdited(id, text, base);
      // Every sentence below opens the same way: the version it was saved as, and how.
      const saved = { version: resume.version, note };
      // TASKS R25: the saved file — the user's own .docx written into, or the clean one — handed back.
      const downloadUrl = document ? `/resumes/${resume.id}/download` : undefined;
      updateRun(run.id, { resumeName: resume.name, subtitle: t('resume.save.done', saved) });
      const scan = await scanResume(resume, noteReason);
      updateRun(run.id, scan
        ? { stage: 'done', resultUrl: `/resumes/${resume.id}`, flash: t('resume.save.done', saved), downloadUrl }
        : { stage: 'error', error: runFailure(t('resume.save.scanFailed', saved), reason, t('resume.save.scanFailedNext')) });
      return;
    }
    // From Tailor resume: a copy for this posting. The resume is not written to, so there is nothing to scan again.
    const { resume, copy, note } = await saveCopy(id, text, base, { id: job.id, company: hiringName(job.employer, job.company) });
    const downloadUrl = `/jobs/${job.id}/copy/file`;
    updateRun(run.id, { resumeName: copy.resumeName, subtitle: t('copy.save.scoring', { note }) });
    // The copy's own comparison, as a draft of the resume it came from: the Tailor page opens it to go on.
    const match = await matchResumeToJob({ ...resume, text: copy.text }, postingForPrompt(job), { draft: true, onError: noteReason });
    if (match) await setTailoredCopyMatch(job.id, match.id);
    updateRun(run.id, match
      ? {
          stage: 'done',
          // `saved` names the comparison the edits were typed on: the page drops its
          // browser draft, which is this copy now — it used to stay as "Unsaved changes" (#770).
          resultUrl: `/jobs/${job.id}/target?match=${match.id}${Number.isFinite(editedOn) ? `&saved=${editedOn}` : ''}`,
          flash: t('copy.save.checked', { note, score: match.matchScore }),
          downloadUrl,
        }
      : {
          stage: 'error',
          error: runFailure(t('copy.save.compareFailed', { note }), reason, t('copy.save.compareFailedNext')),
        });
  });
  return c.redirect(`/target/runs/${run.id}`, 303);
});

/** The copy kept for a posting, as the file it was saved as (ADR 0066) — here a month later, whatever the resume has become. */
resumesRoute.get('/jobs/:id/copy/file', async (c) => {
  const jobId = idParam(c.req.param('id'));
  if (!Number.isFinite(jobId)) return c.text(t('http.badId'), 400);
  const copy = await getTailoredCopyFile(jobId);
  if (!copy) return c.text(t('http.notFound'), 404);
  return fileResponse(copy.file, copy.fileName, copy.mimeType);
});

/**
 * "Make this my base resume": the one way a copy becomes the resume — what
 * Save as vN used to do on every press. The copy's file becomes the next
 * version of the resume it was tailored from, and the scan runs again.
 */
resumesRoute.post('/jobs/:id/copy/promote', async (c) => {
  const jobId = idParam(c.req.param('id'));
  if (!Number.isFinite(jobId)) return c.text(t('http.badId'), 400);
  const copy = await getTailoredCopyFile(jobId);
  if (!copy) return c.text(t('http.notFound'), 404);
  const current = await getResume(copy.resumeId);
  // The resume it came from was deleted since: the copy stays downloadable, and there is nothing to make it the version of.
  if (!current || current.hidden) return flashRedirect(jobHref(jobId, 'match'), 'err', t('copy.flash.resumeGone'));
  const ext = copy.fileName.split('.').pop() ?? 'docx';
  const resume = await replaceResumeFile(
    current.id,
    { sourceFilename: versionFileName(current.name, current.version + 1, ext), mimeType: copy.mimeType, original: Buffer.from(copy.file), text: copy.text },
    true,
  );
  beginScan(resume, {
    subtitle: t('resume.run.rescanSubtitle', { name: resume.name, version: resume.version }),
    onScanned: (scan) => t('resume.flash.scanned', { skills: scan.skills.length, issues: scan.issues.length }),
    onFailed: t('resume.flash.scanFailed'),
  }, scanResume);
  return flashRedirect(`/resumes/${resume.id}`, 'ok', t('copy.flash.promoted', { name: resume.name, version: resume.version }));
});

function isDocx(filename: string): boolean {
  return /\.docx$/i.test(filename);
}

/** What the editor's text becomes as a file: the bytes, the text they hold, and how they were made. */
interface EditedFile {
  current: ResumeSummary;
  payload: { sourceFilename: string; mimeType: string; original: Buffer; text: string };
  note: string;
  document: CopyDocument;
}

/**
 * The editor's text as a document, never as a Markdown file when one can be
 * made. When the file is a .docx the template check allows, the user's own
 * file is patched with the edits (ADR 0038); otherwise it is the clean .docx
 * the Tailor page's document pane drew, in the typeface read off the file it
 * comes from (ADR 0039), and `note` says why. Text alone is left only for a
 * clean file that would drop a line. Nothing is written here: the caller
 * keeps it as the copy for a posting, or as the resume's next version.
 */
async function editedFile(
  id: number,
  text: string,
  base: Pick<DraftInput, 'baseText' | 'draft'>,
  fileName: (current: ResumeSummary, ext: string) => string,
): Promise<EditedFile> {
  const [current, row] = await Promise.all([getResume(id), getResumeOriginal(id)]);
  if (!current) throw new Error(`resume ${id} is gone`);
  let file: EditedFile['payload'] | null = null;
  let document: CopyDocument = 'text';
  let why = row && /\.pdf$/i.test(row.sourceFilename) ? t('resume.save.why.pdf') : t('resume.save.why.text');
  if (row && isDocx(row.sourceFilename)) {
    const original = Buffer.from(row.original);
    if (!base.baseText) why = t('resume.save.why.noBase');
    else if (docxStructure(original).kind === 'unsupported') why = t('resume.save.why.unsupported');
    else {
      const patched = await patchDocx(original, patchBase(original, { ...base, text }), text);
      if (patched.ok) {
        const r = patched.report;
        file = { sourceFilename: fileName(current, 'docx'), mimeType: DOCX_MIME, original: patched.docx, text: patched.text };
        document = 'own';
        why = t('resume.save.why.patched', { changed: r.changed, added: r.added, removed: r.removed });
        logger.info({ id, ...r, bytes: patched.docx.length }, 'resume: docx patched');
      } else {
        why = t('resume.save.why.refused', { reason: patched.shown });
        logger.info({ id, reason: patched.reason, skipped: patched.report?.skipped }, 'resume: docx patch refused');
      }
    }
  }
  let note = why;
  if (!file) {
    const style = row ? await resumeStyle(current, row) : undefined;
    const clean = await cleanDocx(text, knobsFrom(style), style?.layout ?? null);
    if (clean.missing.length === 0) {
      file = { sourceFilename: fileName(current, 'docx'), mimeType: DOCX_MIME, original: clean.docx, text: clean.text };
      document = 'clean';
      note = t('resume.save.note.clean', { why });
    } else {
      note = t('resume.save.note.text', { why, n: clean.missing.length });
      logger.info({ id, missing: clean.missing.slice(0, 3) }, 'resume: clean save would drop lines');
    }
  }
  const payload = file ?? { sourceFilename: fileName(current, 'md'), mimeType: 'text/markdown', original: Buffer.from(text, 'utf8'), text };
  return { current, payload, note, document };
}

/** The resume's own page: the editor's text as the next version of the resume. */
async function saveEdited(
  id: number,
  text: string,
  base: Pick<DraftInput, 'baseText' | 'draft'>,
): Promise<{ resume: ResumeSummary; note: string; document: boolean }> {
  const edited = await editedFile(id, text, base, (current, ext) => versionFileName(current.name, current.version + 1, ext));
  // Written here, so the file the person uploaded stays downloadable beside it (#590).
  return { resume: await replaceResumeFile(id, edited.payload, true), note: edited.note, document: edited.document !== 'text' };
}

/**
 * The Tailor page's Save (ADR 0066): the editor's text kept as the copy for
 * this posting. The resume — its version, its scan, the search that hunts
 * with it — is not written to, so the next posting starts from the person's
 * own resume and not from this one's wording (#641).
 */
async function saveCopy(
  id: number,
  text: string,
  base: Pick<DraftInput, 'baseText' | 'draft'>,
  job: { id: number; company: string | null },
): Promise<{ resume: ResumeSummary; copy: TailoredCopy; note: string }> {
  const edited = await editedFile(id, text, base, (current, ext) => copyFileName(current.name, job.company, ext));
  const copy = await saveTailoredCopy({
    jobId: job.id,
    resumeId: id,
    resumeName: copyName(edited.current.name, job.company),
    baseVersion: edited.current.version,
    text: edited.payload.text,
    file: edited.payload.original,
    fileName: edited.payload.sourceFilename,
    mimeType: edited.payload.mimeType,
    document: edited.document,
  });
  return { resume: edited.current, copy, note: edited.note };
}

/**
 * "Fix document properties": the template author's name and title out, the
 * candidate's in, bytes only — the words, the version and the scan stay.
 * Offered on click with the current values shown, never done silently.
 */
resumesRoute.post('/resumes/:id/props', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const [resume, row] = await Promise.all([getResume(id), getResumeOriginal(id)]);
  if (!resume || !row) return c.text(t('http.notFound'), 404);
  if (!isDocx(row.sourceFilename)) return flashRedirect(`/resumes/${id}`, 'err', t('resume.flash.propsOnlyDocx'));
  const candidate = propsCandidate(resume.text, resume.name);
  const fixed = await withProps(Buffer.from(row.original), { title: `${candidate} — Resume`, creator: candidate, lastModifiedBy: candidate });
  await replaceResumeBytes(id, fixed);
  return flashRedirect(`/resumes/${id}`, 'ok', t('resume.flash.propsFixed', { candidate }));
});

/**
 * "Create a search from this resume" — the card above the button already
 * showed exactly what this writes, so one press is enough (ADR 0015).
 */
resumesRoute.post('/resumes/:id/profile', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const resume = await getResume(id);
  if (!resume || resume.hidden) return c.text(t('http.notFound'), 404);
  if (!resume.scannedAt) {
    return flashRedirect(`/resumes/${id}`, 'err', t('resume.flash.scanFirst'));
  }
  const profile = await createProfileFromResume(resume);
  logger.info({ profileId: profile.id, resumeId: id }, 'profile: created from resume');
  return flashRedirect(
    `/settings?tab=profile&profile=${profile.id}`,
    'ok',
    t('resume.flash.searchCreated', { search: profile.name, resume: resume.name }),
  );
});

resumesRoute.post('/resumes/:id/rescan', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const resume = await getResume(id);
  if (!resume) return c.text(t('http.notFound'), 404);
  return startScanRun(c, resume, {
    subtitle: t('resume.run.scanSubtitle', { name: resume.name }),
    onScanned: (scan) => t('resume.flash.scanned', { skills: scan.skills.length, issues: scan.issues.length }),
    onFailed: t('resume.flash.scanFailed'),
  });
});

/** A stored review as the delta reads it; null passes straight through. */
function snapshotOf(review: ResumeReview | null): ReviewSnapshot | null {
  if (!review) return null;
  return {
    score: review.reviewScore,
    version: review.resumeVersion,
    promptVersion: readReviewPromptVersion(review.breakdown),
    grades: readReviewGrades(review.grades).map((g) => ({ dimension: g.dimension, grade: g.grade })),
  };
}

/** What moved between two runs of one resume — null unless both exist. */
function deltaFor(current: ResumeReview | null, previous: ResumeReview | null): ReviewDelta | null {
  const now = snapshotOf(current);
  return now ? reviewDelta(snapshotOf(previous), now) : null;
}

/**
 * "Run strength review" — one AI call, on demand only (resumes-plan §B.1). The
 * run registry shows the rubric being walked instead of a spinner; nothing
 * about the resume changes, so a failure costs the user nothing but the wait.
 */
resumesRoute.post('/resumes/:id/review', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const resume = await getResume(id);
  if (!resume) return c.text(t('http.notFound'), 404);
  const { text, version, roleTypes, answers } = resume;
  const answered = readAnswers(answers);

  // Two tabs used to start two reviews of the same version and store both
  // (PR #86's follow-up); the second POST now joins the first. The answers are
  // part of the key, hashed rather than counted: correcting a figure leaves the
  // count alone but is a different review, and must not join the run that
  // predates it.
  const { run, joined } = claimRun(`review:${id}:v${version}:${hashShortId(JSON.stringify(answered))}`, {
    steps: ['review'],
    jobTitle: '',
    resumeName: resume.name,
    heading: { running: t('review.run.running'), failed: t('review.run.failed') },
    subtitle: t('review.run.subtitle'),
    backUrl: `/resumes/${id}`,
    backLabel: t('resume.backToResume'),
  });
  if (joined) return c.redirect(`/target/runs/${run.id}`, 303);
  startRun(run.id, async () => {
    const row = await reviewResume({ id, text, version, roleTypes, answers });
    const delta = deltaFor(row, row ? await getPreviousReview(id, row.id) : null);
    updateRun(run.id, row
      ? {
          stage: 'done',
          resultUrl: `/resumes/${id}`,
          flash: delta
            ? deltaSentence(delta)
            : t('review.flash.done', { score: row.reviewScore, headline: row.headline }),
        }
      : { stage: 'error', error: t('review.run.error') });
  });
  return c.redirect(`/target/runs/${run.id}`, 303);
});

/**
 * One answer to one of the review's questions (ADR 0030 phase 3). No AI call
 * and no re-run: the answer is stored, and the NEXT review reads it. Saying so
 * in the flash matters — this is a button that spends nothing, and the user
 * should know which button does.
 */
resumesRoute.post('/resumes/:id/answers', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const question = typeof form.question === 'string' ? form.question : '';
  const answer = typeof form.answer === 'string' ? form.answer : '';
  if (question.trim().length === 0) return c.text(t('http.badAnswer'), 400);

  const saved = await saveReviewAnswer(id, question, answer);
  if (saved === null) return c.text(t('http.notFound'), 404);
  const open = unansweredAsks(
    readReviewAdvice((await getLatestReviewForResume(id))?.advice).map((a) => a.ask),
    saved,
  ).length;
  const cleared = answer.trim().length === 0;
  logger.info({ resumeId: id, answers: saved.length, open, cleared }, 'resume: review answer saved');
  return flashRedirect(
    `/resumes/${id}#resume-strength`,
    'ok',
    cleared ? t('review.flash.answerRemoved') : t('review.flash.answerSaved', { open }),
  );
});

/**
 * Rename a resume (§12 quick win). The name is what every picker, flash and
 * "applied with" line says, and until now it was whatever the uploaded file
 * happened to be called — `nameFromFilename` on a download from a job board
 * produces things like "Alex Doe Senior Backend Resume (3)".
 */
resumesRoute.post('/resumes/:id/rename', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const form = await c.req.parseBody();
  const name = (typeof form.name === 'string' ? form.name : '').trim().slice(0, MAX_RESUME_NAME_CHARS);
  if (name.length === 0) {
    return flashRedirect(`/resumes/${id}`, 'err', t('resume.flash.needsName'));
  }
  const renamed = await renameResume(id, name);
  if (!renamed) return c.text(t('http.notFound'), 404);
  return flashRedirect(`/resumes/${id}`, 'ok', t('resume.flash.renamed', { name }));
});

resumesRoute.post('/resumes/:id/default', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  if (!(await getResume(id))) return c.text(t('http.notFound'), 404);
  await setDefaultResume(id);
  return flashRedirect(`/resumes/${id}`, 'ok', t('resume.flash.defaultUpdated'));
});

resumesRoute.post('/resumes/:id/delete', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  // A row that was not there is not a deletion. Saying it was sent a user
  // looking for a resume they still have back to a list that still shows it.
  const deleted = await deleteResume(id);
  if (!deleted) {
    return flashRedirect('/resumes', 'warn', t('resume.flash.deleteMissing'));
  }
  logger.info({ id }, 'resume: deleted');
  return flashRedirect('/resumes', 'ok', t('resume.flash.deleted'));
});

/**
 * Upload, replace and rescan all end in the same ~60 s call to the resume
 * model. Awaiting it inline froze the browser on a live form: the submit
 * button stayed enabled, so a second click created a duplicate resume *and*
 * a second AI call. The run registry — already carrying /target and
 * /jobs/:id/match — returns the POST immediately and shows real progress.
 * The clean version's "Save as a new resume" goes through it too.
 */
export function startScanRun(c: Context, resume: ResumeSummary, copy: ScanCopy): Response {
  const { run } = beginScan(resume, copy, scanResume);
  return c.redirect(`/target/runs/${run.id}`, 303);
}

/** "Alex_Doe_Senior_Backend_Resume.docx" → "Alex Doe Senior Backend Resume". */
