-- job.nc (New Caledonia's job board) as a source: one Company row, read from
-- the /offres listing (src/fetchers/jobnc.ts). The row is seeded inactive.
ALTER TYPE "AtsType" ADD VALUE 'JOBNC';
