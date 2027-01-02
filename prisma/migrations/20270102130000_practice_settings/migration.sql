-- ADR 0073: how the interviewer of a practice round sounds. NULL = the best voice already here.
ALTER TABLE "app_settings" ADD COLUMN "practice" JSONB;
