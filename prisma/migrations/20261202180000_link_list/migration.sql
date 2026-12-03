-- ADR 0069: the optional list of known phishing hosts, downloaded weekly and checked locally.
ALTER TABLE "app_settings" ADD COLUMN "linkList" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "link_list" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "hosts" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "etag" TEXT,
    "lastModified" TEXT,

    CONSTRAINT "link_list_pkey" PRIMARY KEY ("id")
);
