-- Safe idempotent sync migration for schema additions that were previously applied via `prisma db push`
-- without migration files. Works safely on both fresh databases and existing databases (e.g. NayaraEnergy).

-- CreateEnum: PaymentMode
DO $$ BEGIN
    CREATE TYPE "PaymentMode" AS ENUM ('Cash', 'UPI', 'Card');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateEnum: AdDisplayFormat
DO $$ BEGIN
    CREATE TYPE "AdDisplayFormat" AS ENUM ('CIRCLE', 'SQUARE', 'RECTANGLE', 'FULL_PAGE', 'BOTTOM_LARGE_SQUARE');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateEnum: AdScheduleType
DO $$ BEGIN
    CREATE TYPE "AdScheduleType" AS ENUM ('ALWAYS', 'DAILY', 'WEEKLY', 'MONTHLY');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- AlterTable: AdminProfile
ALTER TABLE "AdminProfile"
    ADD COLUMN IF NOT EXISTS "profilePhoto" TEXT;

-- AlterTable: Advertisement
ALTER TABLE "Advertisement"
    ADD COLUMN IF NOT EXISTS "displayFormat" "AdDisplayFormat" NOT NULL DEFAULT 'RECTANGLE',
    ADD COLUMN IF NOT EXISTS "linkUrl" TEXT,
    ADD COLUMN IF NOT EXISTS "maxViewsPerDay" INTEGER,
    ADD COLUMN IF NOT EXISTS "maxViewsPerMonth" INTEGER,
    ADD COLUMN IF NOT EXISTS "maxViewsPerWeek" INTEGER,
    ADD COLUMN IF NOT EXISTS "scheduleDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    ADD COLUMN IF NOT EXISTS "scheduleType" "AdScheduleType" NOT NULL DEFAULT 'ALWAYS';

-- AlterTable: CustomerProfile
ALTER TABLE "CustomerProfile"
    ADD COLUMN IF NOT EXISTS "customId" TEXT;

-- AlterTable: Group
ALTER TABLE "Group"
    ADD COLUMN IF NOT EXISTS "isDeleted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable: Transaction
ALTER TABLE "Transaction"
    ADD COLUMN IF NOT EXISTS "customId" TEXT,
    ADD COLUMN IF NOT EXISTS "paymentMode" "PaymentMode" NOT NULL DEFAULT 'Cash';

-- AlterTable: WorkerProfile
ALTER TABLE "WorkerProfile"
    ADD COLUMN IF NOT EXISTS "customId" TEXT;

-- CreateTable: Shift
CREATE TABLE IF NOT EXISTS "Shift" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Shift_key_key" ON "Shift"("key");
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerProfile_customId_key" ON "CustomerProfile"("customId");
CREATE UNIQUE INDEX IF NOT EXISTS "Transaction_customId_key" ON "Transaction"("customId");
CREATE UNIQUE INDEX IF NOT EXISTS "WorkerProfile_customId_key" ON "WorkerProfile"("customId");
