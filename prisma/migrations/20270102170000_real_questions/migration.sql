-- CreateTable
CREATE TABLE "real_question" (
    "id" SERIAL NOT NULL,
    "jobId" INTEGER NOT NULL,
    "questionKey" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "real_question_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "real_question_jobId_questionKey_key" ON "real_question"("jobId", "questionKey");

-- AddForeignKey
ALTER TABLE "real_question" ADD CONSTRAINT "real_question_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "job" ADD COLUMN "practiceRemindedAt" TIMESTAMP(3);
