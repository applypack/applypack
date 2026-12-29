-- Pastes that name no company share one MANUAL row, "Unknown company"
-- (employer.ts:UNNAMED_COMPANY). Its name was given an employer key, so a mute
-- on one of them hid them all (#798): the key goes, and so does such a mute.
UPDATE "job" SET "employerKey" = NULL
WHERE "employerKey" = 'unknown company'
  AND "companyId" IN (SELECT "id" FROM "company" WHERE "atsType" = 'MANUAL' AND lower(trim("name")) = 'unknown company');

DELETE FROM "company_mute" WHERE "key" = 'unknown company';
