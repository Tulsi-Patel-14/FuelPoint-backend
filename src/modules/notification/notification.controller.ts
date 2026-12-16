import { Response, NextFunction } from 'express';
import {
  AppType,
  DevicePlatform,
  NotificationAudience,
  NotificationDeliveryStatus,
} from '@prisma/client';
import prisma from '../../utils/prisma';
import { AuthRequest } from '../../middlewares/auth.middleware';
import {
  buildNotificationActions,
  createAdminNotificationCampaign,
  executeNotificationAction,
  getUserDevices,
  refreshDeviceToken,
  registerDeviceToken,
  unregisterDeviceToken,
} from './notification.service';

const VALID_PLATFORMS = new Set<DevicePlatform>(['ANDROID', 'IOS', 'WEB']);
const VALID_SEND_AUDIENCES = new Set<NotificationAudience>(['CUSTOMER', 'WORKER', 'ALL', 'USER']);

const parsePlatform = (raw: unknown, fallback: DevicePlatform): DevicePlatform | null => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const upper = String(raw).trim().toUpperCase() as DevicePlatform;
  return VALID_PLATFORMS.has(upper) ? upper : null;
};

// ---------------------------------------------------------------------------
// Device Token Endpoints (reusable per appType so Customer / Worker / Admin stay separated)
// ---------------------------------------------------------------------------

export const registerDeviceTokenHandler =
  (appType: AppType) => async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.userId;
      if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized' });

      const { token, platform, deviceInfo } = req.body ?? {};
      if (!token || typeof token !== 'string' || token.trim().length < 10) {
        return res.status(400).json({ success: false, message: 'Valid FCM device token is required.' });
      }

      const defaultPlatform = appType === AppType.ADMIN ? DevicePlatform.WEB : DevicePlatform.ANDROID;
      const parsedPlatform = parsePlatform(platform, defaultPlatform);
      if (!parsedPlatform) {
        return res.status(400).json({ success: false, message: 'Platform must be ANDROID, IOS, or WEB.' });
      }

      const device = await registerDeviceToken({
        userId,
        token,
        platform: parsedPlatform,
        appType,
        deviceInfo: typeof deviceInfo === 'string' ? deviceInfo : null,
      });

      res.status(200).json({
        success: true,
        message: 'Device token registered successfully.',
        data: device,
      });
    } catch (error) {
      next(error);
    }
  };

export const refreshDeviceTokenHandler =
  (appType: AppType) => async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.userId;
      if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized' });

      const { oldToken, newToken, token, platform, deviceInfo } = req.body ?? {};
      const nextToken = newToken || token;
      if (!nextToken || typeof nextToken !== 'string' || nextToken.trim().length < 10) {
        return res.status(400).json({ success: false, message: 'Valid new FCM token is required.' });
      }

      const defaultPlatform = appType === AppType.ADMIN ? DevicePlatform.WEB : DevicePlatform.ANDROID;
      const parsedPlatform = parsePlatform(platform, defaultPlatform);
      if (!parsedPlatform) {
        return res.status(400).json({ success: false, message: 'Platform must be ANDROID, IOS, or WEB.' });
      }

      const device = await refreshDeviceToken({
        userId,
        oldToken: typeof oldToken === 'string' ? oldToken : undefined,
        newToken: nextToken,
        platform: parsedPlatform,
        appType,
        deviceInfo: typeof deviceInfo === 'string' ? deviceInfo : null,
      });

      res.status(200).json({
        success: true,
        message: 'Device token refreshed successfully.',
        data: device,
      });
    } catch (error) {
      next(error);
    }
  };

export const unregisterDeviceTokenHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized' });

    const token = req.body?.token;
    if (!token || typeof token !== 'string' || !token.trim()) {
      return res.status(400).json({ success: false, message: 'Device token is required.' });
    }

    const removed = await unregisterDeviceToken(userId, token);
    res.status(200).json({
      success: true,
      message: removed > 0 ? 'Device token unregistered.' : 'Device token was already inactive.',
    });
  } catch (error) {
    next(error);
  }
};

export const listUserDevicesHandler =
  (appType: AppType) => async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user?.userId;
      if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized' });

      const devices = await getUserDevices(userId, appType);
      res.status(200).json({ success: true, data: devices });
    } catch (error) {
      next(error);
    }
  };

// ---------------------------------------------------------------------------
// User-scoped Notification Inbox (used by Worker routes; mirrors Customer pattern)
// ---------------------------------------------------------------------------

export const getUserNotifications = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized' });

    const notifications = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    res.status(200).json({ success: true, data: notifications });
  } catch (error) {
    next(error);
  }
};

export const markUserNotificationRead = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.userId;
    const id = String(req.params.id);
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized' });

    const notif = await prisma.notification.findUnique({ where: { id } });
    if (!notif) return res.status(404).json({ success: false, message: 'Notification not found' });
    if (notif.userId !== userId) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const updated = await prisma.notification.update({
      where: { id },
      data: { read: true },
    });

    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
};

export const markAllUserNotificationsRead = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized' });

    await prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });

    res.status(200).json({ success: true, message: 'All notifications marked as read' });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Admin Push Notification Management (Send, Schedule, History, Delivery Status)
// ---------------------------------------------------------------------------

const validateAdminNotificationPayload = (body: any, requireSchedule: boolean) => {
  const errors: string[] = [];

  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!title) errors.push('Title is required.');
  if (title.length > 120) errors.push('Title must be 120 characters or fewer.');
  if (!message) errors.push('Message is required.');
  if (message.length > 500) errors.push('Message must be 500 characters or fewer.');

  const rawAudience = String(body?.audience ?? '').trim().toUpperCase() as NotificationAudience;
  if (!VALID_SEND_AUDIENCES.has(rawAudience)) {
    errors.push('Audience must be CUSTOMER, WORKER, ALL, or USER.');
  }

  const targetUserId =
    typeof body?.targetUserId === 'string' && body.targetUserId.trim()
      ? body.targetUserId.trim()
      : undefined;

  if (rawAudience === NotificationAudience.USER && !targetUserId) {
    errors.push('targetUserId is required when audience is USER.');
  }

  let scheduledAt: Date | null = null;
  if (body?.scheduledAt !== undefined && body?.scheduledAt !== null && body?.scheduledAt !== '') {
    const d = new Date(String(body.scheduledAt));
    if (isNaN(d.getTime())) {
      errors.push('Invalid scheduledAt date.');
    } else if (d.getTime() <= Date.now()) {
      errors.push('scheduledAt must be in the future.');
    } else {
      scheduledAt = d;
    }
  } else if (requireSchedule) {
    errors.push('scheduledAt is required for scheduled notifications.');
  }

  const data =
    body?.data && typeof body.data === 'object' && !Array.isArray(body.data)
      ? (body.data as Record<string, unknown>)
      : undefined;

  const type =
    typeof body?.type === 'string' && body.type.trim() ? body.type.trim().slice(0, 50) : 'announcement';

  const builtActions = buildNotificationActions(body?.actionType, body?.actions);
  if (builtActions.error) {
    errors.push(builtActions.error);
  }

  // Audience-level action safety checks (do not allow Customer-only transaction actions for Workers)
  if (
    (builtActions.actionType === 'VIEW_TRANSACTION' || builtActions.actionType === 'VIEW_INVOICE') &&
    rawAudience === NotificationAudience.WORKER
  ) {
    errors.push('VIEW_TRANSACTION and VIEW_INVOICE actions are only supported for CUSTOMER notifications.');
  }
  if (builtActions.actionType === 'APPROVE_USER' || builtActions.actionType === 'REJECT_USER') {
    errors.push('APPROVE_USER and REJECT_USER are admin-only inbox actions and cannot be broadcast to mobile apps.');
  }

  const mergedData: Record<string, unknown> = { ...(data ?? {}) };
  if (typeof body?.transactionId === 'string' && body.transactionId.trim()) {
    mergedData.transactionId = body.transactionId.trim();
  }
  const hasOpenLinkAction =
    builtActions.actionType === 'OPEN_LINK' ||
    builtActions.actions.some((a) => a.actionType === 'OPEN_LINK');

  const rawLinkUrl = typeof body?.linkUrl === 'string' ? body.linkUrl.trim() : '';
  if (rawLinkUrl) {
    if (rawLinkUrl.length > 500) {
      errors.push('Link URL must be 500 characters or fewer.');
    } else {
      try {
        const parsedUrl = new URL(rawLinkUrl);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          errors.push('Link URL must start with http:// or https://.');
        } else {
          mergedData.linkUrl = rawLinkUrl;
        }
      } catch {
        errors.push('Link URL must be a valid URL (e.g. https://example.com).');
      }
    }
  } else if (hasOpenLinkAction) {
    errors.push('Link URL is required when Open Link action is selected.');
  }

  return {
    errors,
    title,
    message,
    type,
    audience: rawAudience,
    targetUserId,
    scheduledAt,
    data: Object.keys(mergedData).length > 0 ? mergedData : undefined,
    actionType: builtActions.actionType,
    actions: builtActions.actions,
  };
};

export const sendAdminNotification = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const parsed = validateAdminNotificationPayload(req.body, false);
    if (parsed.errors.length > 0) {
      return res.status(400).json({ success: false, message: parsed.errors.join(' ') });
    }

    if (parsed.audience === NotificationAudience.USER && parsed.targetUserId) {
      const user = await prisma.user.findUnique({
        where: { id: parsed.targetUserId },
        select: { id: true },
      });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Target user not found.' });
      }
    }

    const result = await createAdminNotificationCampaign({
      title: parsed.title,
      message: parsed.message,
      type: parsed.type,
      audience: parsed.audience,
      targetUserId: parsed.targetUserId,
      data: parsed.data,
      actionType: parsed.actionType,
      actions: parsed.actions,
      scheduledAt: parsed.scheduledAt,
    });

    res.status(201).json({
      success: true,
      message:
        result?.deliveryStatus === NotificationDeliveryStatus.SCHEDULED
          ? 'Notification scheduled successfully.'
          : 'Notification processed.',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const scheduleAdminNotification = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const parsed = validateAdminNotificationPayload(req.body, true);
    if (parsed.errors.length > 0) {
      return res.status(400).json({ success: false, message: parsed.errors.join(' ') });
    }

    if (parsed.audience === NotificationAudience.USER && parsed.targetUserId) {
      const user = await prisma.user.findUnique({
        where: { id: parsed.targetUserId },
        select: { id: true },
      });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Target user not found.' });
      }
    }

    const result = await createAdminNotificationCampaign({
      title: parsed.title,
      message: parsed.message,
      type: parsed.type,
      audience: parsed.audience,
      targetUserId: parsed.targetUserId,
      data: parsed.data,
      actionType: parsed.actionType,
      actions: parsed.actions,
      scheduledAt: parsed.scheduledAt,
    });

    res.status(201).json({
      success: true,
      message: 'Notification scheduled successfully.',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getAdminNotificationHistory = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const statusParam = req.query.status
      ? (String(req.query.status).toUpperCase() as NotificationDeliveryStatus)
      : undefined;
    const audienceParam = req.query.audience
      ? (String(req.query.audience).toUpperCase() as NotificationAudience)
      : undefined;

    const where = {
      campaignId: null,
      audience: { in: [NotificationAudience.CUSTOMER, NotificationAudience.WORKER, NotificationAudience.ALL, NotificationAudience.USER] },
      ...(audienceParam ? { audience: audienceParam } : {}),
      ...(statusParam ? { deliveryStatus: statusParam } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          userId: true,
          type: true,
          title: true,
          message: true,
          audience: true,
          data: true,
          deliveryStatus: true,
          scheduledAt: true,
          sentAt: true,
          totalTargets: true,
          successCount: true,
          failureCount: true,
          failureReason: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.notification.count({ where }),
    ]);

    res.status(200).json({
      success: true,
      data: items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    next(error);
  }
};

export const getAdminNotificationStatus = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = String(req.params.id);
    const notif = await prisma.notification.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        type: true,
        title: true,
        message: true,
        audience: true,
        deliveryStatus: true,
        scheduledAt: true,
        sentAt: true,
        totalTargets: true,
        successCount: true,
        failureCount: true,
        failureReason: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!notif) {
      return res.status(404).json({ success: false, message: 'Notification not found.' });
    }

    res.status(200).json({ success: true, data: notif });
  } catch (error) {
    next(error);
  }
};

export const executeNotificationActionHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.userId;
    const role = req.user?.role;
    if (!userId || !role) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const notificationId = String(req.params.id || '').trim();
    const actionId = String(req.body?.actionId || req.body?.actionType || '').trim();
    if (!notificationId || !actionId) {
      return res.status(400).json({ success: false, message: 'notificationId and actionId are required.' });
    }

    const result = await executeNotificationAction({
      notificationId,
      userId,
      role,
      actionId,
    });

    return res.status(result.statusCode).json({
      success: result.success,
      message: result.message,
      ...(result.data !== undefined ? { data: result.data } : {}),
    });
  } catch (error) {
    next(error);
  }
};
