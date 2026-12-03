-- The release whose "What's new" the person last opened; NULL = never.
ALTER TABLE "app_settings" ADD COLUMN "seenVersion" TEXT;
