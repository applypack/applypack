-- ADR 0070: the answers a person practises on a posting's prepared questions, one row an attempt.
CREATE TABLE "practice_answer" (
    "id" SERIAL NOT NULL,
    "jobId" INTEGER NOT NULL,
    "questionKey" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "marks" JSONB,
    "model" TEXT,
    "promptVersion" INTEGER,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "practice_answer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "practice_answer_jobId_questionKey_idx" ON "practice_answer"("jobId", "questionKey");

ALTER TABLE "practice_answer" ADD CONSTRAINT "practice_answer_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
