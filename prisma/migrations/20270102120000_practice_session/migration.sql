-- ADR 0072: a practice round, and the answers given in it.
CREATE TABLE "practice_session" (
    "id" SERIAL NOT NULL,
    "jobId" INTEGER NOT NULL,
    "round" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "questions" JSONB NOT NULL,
    "topic" INTEGER NOT NULL DEFAULT 0,
    "seconds" INTEGER NOT NULL DEFAULT 0,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "practice_session_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "practice_session_jobId_idx" ON "practice_session"("jobId");
ALTER TABLE "practice_session" ADD CONSTRAINT "practice_session_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "practice_answer" ADD COLUMN "sessionId" INTEGER;
ALTER TABLE "practice_answer" ADD COLUMN "turns" JSONB;
CREATE INDEX "practice_answer_sessionId_idx" ON "practice_answer"("sessionId");
ALTER TABLE "practice_answer" ADD CONSTRAINT "practice_answer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "practice_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
