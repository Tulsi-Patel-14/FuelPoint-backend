import { NotificationDeliveryStatus } from '@prisma/client';
import prisma from '../../utils/prisma';
import { dispatchNotificationCampaign } from './notification.service';

const POLL_INTERVAL_MS = 30_000;

let intervalHandle: NodeJS.Timeout | null = null;
let isRunning = false;

/**
 * Checks for SCHEDULED notifications whose scheduledAt <= now and dispatches them.
 * Duplicate sends are prevented both by the local in-flight guard and by the
 * atomic PENDING/SCHEDULED -> PROCESSING claim in dispatchNotificationCampaign.
 */
export const processDueScheduledNotifications = async (): Promise<void> => {
  if (isRunning) return;
  isRunning = true;

  try {
    const due = await prisma.notification.findMany({
      where: {
        deliveryStatus: NotificationDeliveryStatus.SCHEDULED,
        scheduledAt: { lte: new Date() },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 25,
      select: { id: true },
    });

    for (const item of due) {
      await dispatchNotificationCampaign(item.id);
    }
  } catch (err: any) {
    console.error('[NotificationScheduler] Poll error:', err?.message || err);
  } finally {
    isRunning = false;
  }
};

export const startNotificationScheduler = (): void => {
  if (intervalHandle) return;
  intervalHandle = setInterval(() => {
    void processDueScheduledNotifications();
  }, POLL_INTERVAL_MS);
  intervalHandle.unref();
  console.log(`✅ [NotificationScheduler] Started (polling every ${POLL_INTERVAL_MS / 1000}s).`);
};

export const stopNotificationScheduler = (): void => {
  if (!intervalHandle) return;
  clearInterval(intervalHandle);
  intervalHandle = null;
};
