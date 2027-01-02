import { logger } from '../logger';
import { prisma } from '../db';
import { idsFromArgs, missingIds } from '../id-args';
import { scanResume } from '../resume/scan';

/*
 * Scan every stored resume again — the way a new upload is scanned — so a
 * field the scan learned later (ADR 0046: `industries`) is filled on the
 * resumes that predate it. One AI call per resume, the row updated in place,
 * nothing else touched; the hidden scratch resume of /target is skipped.
 *
 * Usage: node dist/scripts/rescan-resumes.js [--only <id>]
 */

async function main(): Promise<void> {
  const only = idsFromArgs(process.argv, '--only');
  const resumes = await prisma.resume.findMany({
    where: only ? { id: { in: only } } : { hidden: false },
    select: { id: true, name: true, text: true },
    orderBy: { id: 'asc' },
  });
  const missing = only ? missingIds(only, resumes.map((r) => r.id)) : [];
  if (missing.length > 0) throw new Error(`No such resume: ${missing.join(', ')}`);
  for (const resume of resumes) {
    const scan = await scanResume(resume);
    logger.info(
      { id: resume.id, name: resume.name, industries: scan?.industries ?? null, ok: scan !== null },
      'rescan-resumes: scanned',
    );
  }
  logger.info({ resumes: resumes.length }, 'rescan-resumes: done');
}

main()
  .catch((err) => {
    logger.error({ err }, 'rescan-resumes: failed');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
