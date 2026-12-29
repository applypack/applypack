import { AtsType, JobStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma, retryOnUniqueViolation } from '../db';
import { decodeHtmlEntities } from '../http';
import { parseLocation } from '../location';
import { logger } from '../logger';
import { hashShortId, normalizeUrlKey, storableText, urlKeyNeedle } from '../text-utils';
import { classifyExistingJob, type ClassifiableJob } from './classify-existing';
import { employerKey, freePastedToken, hiringName, pastedCompanyToken } from '../employer';
import { findCrossListing, pastedRole, simhash64 } from '../fingerprint';
import { loadRecentFingerprints } from './process-jobs';

/*
 * Pasted postings (the /jobs/new form and the /target compare page) become
 * normal jobs under an inactive MANUAL company. Deduped by a hash of
 * title + description so re-pasting the same posting reuses the row.
 */

export const MIN_DESCRIPTION_CHARS = 200;
/** The most a pasted or replaced posting may run to — the model reads 30 k of it (posting-url.ts caps a fetched page there too). */
export const MAX_POSTING_CHARS = 60_000;
export const MAX_FIELD_CHARS = 200;

/** '' and absent both mean "no salary" — hidden form fields post empty strings. */
const SalaryField = z.preprocess(
  (v) => (v === '' || v == null ? undefined : Number(v)),
  z.number().int().positive().max(5_000_000).optional(),
);

export const ManualJobSchema = z.object({
  companyName: z.string().trim().min(1).max(MAX_FIELD_CHARS),
  title: z.string().trim().min(1).max(MAX_FIELD_CHARS),
  url: z.string().trim().max(2000).default(''),
  location: z.string().trim().max(MAX_FIELD_CHARS).default(''),
  description: z.string().trim().min(MIN_DESCRIPTION_CHARS).max(MAX_POSTING_CHARS),
  salaryMin: SalaryField,
  salaryMax: SalaryField,
});

export type ManualJobInput = z.infer<typeof ManualJobSchema>;

export type ManualJobResult =
  | { kind: 'existing'; job: ClassifiableJob }
  | { kind: 'created'; job: ClassifiableJob; classified: boolean };

/**
 * `classify: false` skips the fit-score call — the cover-letter path never
 * reads the score and the user is waiting on the letter (F8.3). Re-classify
 * from the job page whenever the number is actually wanted.
 */
export async function createManualJob(
  input: ManualJobInput,
  opts: { classify?: boolean; forScreening?: boolean } = {},
): Promise<ManualJobResult> {
  // A paste out of a PDF can carry a NUL, which Postgres refuses: the insert was a 500.
  const f = {
    ...input,
    companyName: storableText(input.companyName),
    title: storableText(input.title),
    url: storableText(input.url),
    location: storableText(input.location),
  };
  // Pastes copied from rendered pages occasionally carry literal entities
  // ("&nbsp;", "&amp;") — decode them so the stored text reads clean.
  const description = storableText(decodeHtmlEntities(input.description)).trim();
  const externalId = `manual-${hashShortId(`${f.title}\n${description}`)}`;
  // A pasted posting has no structured fields: the parser reads the string
  // the user typed (ADR 0031), and nothing here rewrites that string.
  const place = parseLocation(f.location);
  const jobInclude = { company: { select: { name: true, atsType: true, sourceConfig: true } } } as const;
  // One transaction: the company row and the job row appear together or not
  // at all, and the same paste from two tabs at once (/jobs/new and
  // /screen/new both land here) is settled by the unique key, not by a read
  // that the other tab can outrun (audit 2026-09-10, DATA-10). The loser of
  // that race is answered by a SECOND attempt, whose own read finds the row —
  // reading on the aborted `tx` was a 500 in the user's face.
  const found = await retryOnUniqueViolation(() =>
    prisma.$transaction(async (tx) => {
      // By its name first: a row stored while the token kept only Latin letters is the same company still (#798).
      let company = await tx.company.findFirst({ where: { atsType: AtsType.MANUAL, name: f.companyName }, orderBy: { id: 'asc' } });
      if (!company) {
        const holder = await tx.company.findUnique({ where: { atsType_atsToken: { atsType: AtsType.MANUAL, atsToken: pastedCompanyToken(f.companyName) } } });
        const atsToken = freePastedToken(f.companyName, holder?.name ?? null);
        company = await tx.company.upsert({
          where: { atsType_atsToken: { atsType: AtsType.MANUAL, atsToken } },
          update: {},
          create: { name: f.companyName, atsType: AtsType.MANUAL, atsToken, active: false },
        });
      }
      const where = { companyId_externalId: { companyId: company.id, externalId } };
      const existing = await tx.job.findUnique({ where, include: jobInclude });
      if (existing) {
        // Pasted for a screening first and for the search now: it is the user's job from here on (#567).
        const job =
          existing.forScreening && !opts.forScreening
            ? await tx.job.update({ where: { id: existing.id }, data: { forScreening: false }, include: jobInclude })
            : existing;
        return { kind: 'existing' as const, job, company };
      }
      const job = await tx.job.create({
        data: {
          companyId: company.id,
          externalId,
          // A pasted posting's company row IS the employer (ADR 0056), unless it is the one that names nobody.
          employerKey: employerKey(hiringName(null, company) ?? ''),
          title: f.title,
          url: f.url,
          location: f.location,
          workplace: place.workplace,
          countries: place.countries,
          regions: place.regions,
          locationSource: place.source,
          description,
          salaryMin: f.salaryMin ?? null,
          salaryMax: f.salaryMax ?? null,
          // A paste carries no date: this is when it was first seen (#458).
          postedAt: new Date(),
          postedAtKnown: false,
          status: JobStatus.SAVED,
          forScreening: opts.forScreening === true,
        },
        include: jobInclude,
      });
      return { kind: 'created' as const, job, company };
    }),
  );
  if (found.kind === 'existing') return { kind: 'existing', job: found.job };
  const { job, company } = found;
  const classified =
    opts.classify === false ? false : (await classifyExistingJob(job, { keepStatus: true })).kind === 'scored';
  logger.info({ jobId: job.id, company: company.name, classified }, 'web: manual job saved');
  return { kind: 'created', job, classified };
}

/**
 * A stored job a posting's link already belongs to (#579): the same link once
 * tracking parameters, case and a trailing slash are set aside, as a feed's
 * row key reads it (`normalizeUrlKey`). The oldest such row, or null.
 */
export async function findJobByUrl(url: string): Promise<{ id: number; title: string } | null> {
  const key = normalizeUrlKey(url);
  const needle = urlKeyNeedle(url);
  if (key === null || needle === null) return null;
  const rows = await prisma.job.findMany({
    where: { url: { contains: needle, mode: 'insensitive' } },
    select: { id: true, title: true, url: true },
    orderBy: { id: 'asc' },
  });
  const found = rows.find((r) => normalizeUrlKey(r.url) === key);
  return found ? { id: found.id, title: found.title } : null;
}

/** No stored row is skipped as "the same company's": a posting the user brings has no company row yet. */
const NO_COMPANY = -1;

/**
 * A stored job whose description is this text near enough (#579) and whose
 * role it names (#604): the fingerprint the tick marks a cross-listing with
 * (ADR 0018), over the same window. `title` is what the person typed, if
 * anything. Null for a text too short to fingerprint, or no such job.
 */
export async function findJobByText(text: string, title = ''): Promise<number | null> {
  const fingerprint = simhash64(text);
  if (fingerprint === null) return null;
  return findCrossListing(fingerprint, NO_COMPANY, pastedRole(text, title), await loadRecentFingerprints())?.job.id ?? null;
}
