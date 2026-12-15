-- AlterTable
ALTER TABLE "Notification"
    ADD COLUMN "actionType" TEXT,
    ADD COLUMN "actions" JSONB,
    ADD COLUMN "actionStatus" TEXT,
    ADD COLUMN "actedAt" TIMESTAMP(3),
    ADD COLUMN "actedBy" TEXT;
