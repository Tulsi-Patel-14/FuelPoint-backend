-- CreateEnum
CREATE TYPE "DevicePlatform" AS ENUM ('ANDROID', 'IOS', 'WEB');

-- CreateEnum
CREATE TYPE "AppType" AS ENUM ('CUSTOMER', 'WORKER', 'ADMIN');

-- CreateEnum
CREATE TYPE "NotificationAudience" AS ENUM ('USER', 'CUSTOMER', 'WORKER', 'ALL', 'ADMIN');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('PENDING', 'SCHEDULED', 'PROCESSING', 'SENT', 'PARTIAL', 'FAILED');

-- CreateTable
CREATE TABLE "DeviceToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" "DevicePlatform" NOT NULL DEFAULT 'ANDROID',
    "appType" "AppType" NOT NULL,
    "deviceInfo" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeviceToken_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Notification"
    ADD COLUMN "audience" "NotificationAudience" NOT NULL DEFAULT 'USER',
    ADD COLUMN "data" JSONB,
    ADD COLUMN "deliveryStatus" "NotificationDeliveryStatus" NOT NULL DEFAULT 'SENT',
    ADD COLUMN "scheduledAt" TIMESTAMP(3),
    ADD COLUMN "sentAt" TIMESTAMP(3),
    ADD COLUMN "failureReason" TEXT,
    ADD COLUMN "campaignId" TEXT,
    ADD COLUMN "totalTargets" INTEGER,
    ADD COLUMN "successCount" INTEGER,
    ADD COLUMN "failureCount" INTEGER,
    ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill existing admin/system notifications (where userId IS NULL) to ADMIN audience
UPDATE "Notification" SET "audience" = 'ADMIN' WHERE "userId" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "DeviceToken_token_key" ON "DeviceToken"("token");

-- CreateIndex
CREATE INDEX "DeviceToken_userId_active_idx" ON "DeviceToken"("userId", "active");

-- CreateIndex
CREATE INDEX "DeviceToken_appType_active_idx" ON "DeviceToken"("appType", "active");

-- CreateIndex
CREATE INDEX "Notification_userId_read_createdAt_idx" ON "Notification"("userId", "read", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_audience_createdAt_idx" ON "Notification"("audience", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_deliveryStatus_scheduledAt_idx" ON "Notification"("deliveryStatus", "scheduledAt");

-- CreateIndex
CREATE INDEX "Notification_campaignId_idx" ON "Notification"("campaignId");

-- AddForeignKey
ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
