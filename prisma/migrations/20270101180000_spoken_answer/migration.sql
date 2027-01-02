-- ADR 0071: a spoken practice answer keeps what the speech model wrote and when the person was speaking.
ALTER TABLE "practice_answer" ADD COLUMN "heard" TEXT;
ALTER TABLE "practice_answer" ADD COLUMN "speech" JSONB;
