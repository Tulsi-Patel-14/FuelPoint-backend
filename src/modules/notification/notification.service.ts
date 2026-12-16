import {
  AppType,
  DevicePlatform,
  NotificationAudience,
  NotificationDeliveryStatus,
  Prisma,
  Role,
} from '@prisma/client';
import prisma from '../../utils/prisma';
import { sendPushToTokens } from '../../services/firebase.service';

// ---------------------------------------------------------------------------
// Supported Actionable Notification Types (mapped strictly to existing modules)
// ---------------------------------------------------------------------------

export type SupportedNotificationActionType =
  | 'VIEW_TRANSACTION'
  | 'VIEW_INVOICE'
  | 'VIEW_DETAILS'
  | 'OPEN_LINK'
  | 'ACKNOWLEDGE'
  | 'APPROVE_USER'
  | 'REJECT_USER';

export interface NotificationActionItem {
  id: SupportedNotificationActionType;
  label: string;
  actionType: SupportedNotificationActionType;
}

export const SUPPORTED_ACTION_TYPES = new Set<SupportedNotificationActionType>([
  'VIEW_TRANSACTION',
  'VIEW_INVOICE',
  'VIEW_DETAILS',
  'OPEN_LINK',
  'ACKNOWLEDGE',
  'APPROVE_USER',
  'REJECT_USER',
]);

const DEFAULT_LABELS: Record<SupportedNotificationActionType, string> = {
  VIEW_TRANSACTION: 'View Transaction',
  VIEW_INVOICE: 'View Invoice',
  VIEW_DETAILS: 'View Details',
  OPEN_LINK: 'Open Link',
  ACKNOWLEDGE: 'Got It',
  APPROVE_USER: 'Approve',
  REJECT_USER: 'Reject',
};

const ROLE_ALLOWED_ACTIONS: Record<string, Set<SupportedNotificationActionType>> = {
  [Role.CUSTOMER]: new Set(['VIEW_TRANSACTION', 'VIEW_INVOICE', 'VIEW_DETAILS', 'OPEN_LINK', 'ACKNOWLEDGE']),
  [Role.WORKER]: new Set(['VIEW_DETAILS', 'OPEN_LINK', 'ACKNOWLEDGE']),
  [Role.ADMIN]: new Set(['VIEW_DETAILS', 'OPEN_LINK', 'ACKNOWLEDGE', 'APPROVE_USER', 'REJECT_USER']),
  [Role.SUPER_ADMIN]: new Set(['VIEW_DETAILS', 'OPEN_LINK', 'ACKNOWLEDGE', 'APPROVE_USER', 'REJECT_USER']),
};

/**
 * Validates and builds structured action items from `actionType` and optional explicit `actions[]`.
 * Only existing supported action types are accepted.
 */
export const buildNotificationActions = (
  actionType?: string | null,
  explicitActions?: unknown,
): { actionType: SupportedNotificationActionType | null; actions: NotificationActionItem[]; error?: string } => {
  let normalizedType: SupportedNotificationActionType | null = null;
  if (actionType !== undefined && actionType !== null && String(actionType).trim() !== '' && String(actionType).trim().toUpperCase() !== 'NONE') {
    const upper = String(actionType).trim().toUpperCase() as SupportedNotificationActionType;
    if (!SUPPORTED_ACTION_TYPES.has(upper)) {
      return {
        actionType: null,
        actions: [],
        error: `Unsupported actionType "${actionType}". Allowed: VIEW_TRANSACTION, VIEW_INVOICE, VIEW_DETAILS, APPROVE_USER, REJECT_USER.`,
      };
    }
    normalizedType = upper;
  }

  if (Array.isArray(explicitActions) && explicitActions.length > 0) {
    const items: NotificationActionItem[] = [];
    const seen = new Set<string>();
    for (const raw of explicitActions.slice(0, 3)) {
      const candidate = String((raw as any)?.actionType || (raw as any)?.id || '')
        .trim()
        .toUpperCase() as SupportedNotificationActionType;
      if (!SUPPORTED_ACTION_TYPES.has(candidate)) {
        return { actionType: null, actions: [], error: `Unsupported action "${candidate}".` };
      }
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      const label =
        typeof (raw as any)?.label === 'string' && (raw as any).label.trim()
          ? (raw as any).label.trim().slice(0, 40)
          : DEFAULT_LABELS[candidate];
      items.push({ id: candidate, label, actionType: candidate });
    }
    return { actionType: normalizedType || items[0]?.actionType || null, actions: items };
  }

  if (!normalizedType) {
    return { actionType: null, actions: [] };
  }

  if (normalizedType === 'VIEW_TRANSACTION') {
    return {
      actionType: 'VIEW_TRANSACTION',
      actions: [
        { id: 'VIEW_TRANSACTION', label: DEFAULT_LABELS.VIEW_TRANSACTION, actionType: 'VIEW_TRANSACTION' },
        { id: 'VIEW_INVOICE', label: DEFAULT_LABELS.VIEW_INVOICE, actionType: 'VIEW_INVOICE' },
      ],
    };
  }

  return {
    actionType: normalizedType,
    actions: [{ id: normalizedType, label: DEFAULT_LABELS[normalizedType], actionType: normalizedType }],
  };
};

// ---------------------------------------------------------------------------
// Admin scoping filter (used so Admin inbox never sees or marks Customer/Worker rows)
// ---------------------------------------------------------------------------

export const ADMIN_INBOX_WHERE: Prisma.NotificationWhereInput = {
  userId: null,
  campaignId: null,
};

// ---------------------------------------------------------------------------
// Device Token Management
// ---------------------------------------------------------------------------

export interface RegisterTokenInput {
  userId: string;
  token: string;
  platform: DevicePlatform;
  appType: AppType;
  deviceInfo?: string | null;
}

const DEVICE_PUBLIC_SELECT = {
  id: true,
  platform: true,
  appType: true,
  deviceInfo: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const registerDeviceToken = async (input: RegisterTokenInput) => {
  const token = input.token.trim();
  const deviceInfo = input.deviceInfo ? input.deviceInfo.trim().slice(0, 255) : null;

  return prisma.deviceToken.upsert({
    where: { token },
    update: {
      userId: input.userId,
      platform: input.platform,
      appType: input.appType,
      deviceInfo,
      active: true,
    },
    create: {
      userId: input.userId,
      token,
      platform: input.platform,
      appType: input.appType,
      deviceInfo,
      active: true,
    },
    select: DEVICE_PUBLIC_SELECT,
  });
};

export const refreshDeviceToken = async (params: {
  userId: string;
  oldToken?: string;
  newToken: string;
  platform: DevicePlatform;
  appType: AppType;
  deviceInfo?: string | null;
}) => {
  if (params.oldToken && params.oldToken.trim() !== params.newToken.trim()) {
    await prisma.deviceToken.updateMany({
      where: { userId: params.userId, token: params.oldToken.trim() },
      data: { active: false },
    });
  }

  return registerDeviceToken({
    userId: params.userId,
    token: params.newToken,
    platform: params.platform,
    appType: params.appType,
    deviceInfo: params.deviceInfo,
  });
};

export const unregisterDeviceToken = async (userId: string, token: string) => {
  const result = await prisma.deviceToken.updateMany({
    where: { userId, token: token.trim(), active: true },
    data: { active: false },
  });
  return result.count;
};

export const getUserDevices = async (userId: string, appType?: AppType) => {
  return prisma.deviceToken.findMany({
    where: { userId, active: true, ...(appType ? { appType } : {}) },
    orderBy: { updatedAt: 'desc' },
    select: DEVICE_PUBLIC_SELECT,
  });
};

const deactivateInvalidTokens = async (tokens: string[]) => {
  if (tokens.length === 0) return;
  await prisma.deviceToken.updateMany({
    where: { token: { in: tokens } },
    data: { active: false },
  });
};

// ---------------------------------------------------------------------------
// Direct / Automatic Notification Delivery (reusable across business flows)
// ---------------------------------------------------------------------------

export interface SendToUserInput {
  userId: string;
  type: string;
  title: string;
  message: string;
  data?: Record<string, unknown>;
  actionType?: SupportedNotificationActionType | null;
  actions?: NotificationActionItem[];
  appTypes?: AppType[];
}

export const sendNotificationToUser = async (input: SendToUserInput) => {
  const built = buildNotificationActions(input.actionType, input.actions);
  const actions = built.actions;
  const actionType = built.actionType;

  const notif = await prisma.notification.create({
    data: {
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      audience: NotificationAudience.USER,
      data: (input.data ?? undefined) as Prisma.InputJsonValue | undefined,
      actionType,
      actions: actions.length > 0 ? (actions as unknown as Prisma.InputJsonValue) : undefined,
      deliveryStatus: NotificationDeliveryStatus.PENDING,
    },
  });

  const deviceTokens = await prisma.deviceToken.findMany({
    where: {
      userId: input.userId,
      active: true,
      ...(input.appTypes?.length ? { appType: { in: input.appTypes } } : {}),
    },
    select: { token: true },
  });

  if (deviceTokens.length === 0) {
    return prisma.notification.update({
      where: { id: notif.id },
      data: {
        deliveryStatus: NotificationDeliveryStatus.SENT,
        sentAt: new Date(),
        totalTargets: 0,
        successCount: 0,
        failureCount: 0,
      },
    });
  }

  const push = await sendPushToTokens(
    deviceTokens.map((d) => d.token),
    {
      title: input.title,
      body: input.message,
      dataOnly: false,
      data: {
        notificationId: notif.id,
        type: input.type,
        ...(actionType ? { actionType } : {}),
        ...(actions.length > 0 ? { actions } : {}),
        ...(input.data ?? {}),
      },
    },
  );

  await deactivateInvalidTokens(push.invalidTokens);

  const status: NotificationDeliveryStatus = !push.configured
    ? NotificationDeliveryStatus.FAILED
    : push.successCount > 0 && push.failureCount === 0
      ? NotificationDeliveryStatus.SENT
      : push.successCount > 0
        ? NotificationDeliveryStatus.PARTIAL
        : NotificationDeliveryStatus.FAILED;

  return prisma.notification.update({
    where: { id: notif.id },
    data: {
      deliveryStatus: status,
      sentAt: push.successCount > 0 ? new Date() : null,
      totalTargets: deviceTokens.length,
      successCount: push.successCount,
      failureCount: push.failureCount,
      failureReason:
        push.failureReason ?? (push.invalidTokens.length ? 'Unregistered device tokens deactivated.' : null),
    },
  });
};

export const notifyAdmins = async (params: {
  type: string;
  title: string;
  message: string;
  data?: Record<string, unknown>;
  actionType?: SupportedNotificationActionType | null;
  actions?: NotificationActionItem[];
}) => {
  const built = buildNotificationActions(params.actionType, params.actions);

  const notif = await prisma.notification.create({
    data: {
      userId: null,
      audience: NotificationAudience.ADMIN,
      type: params.type,
      title: params.title,
      message: params.message,
      data: (params.data ?? undefined) as Prisma.InputJsonValue | undefined,
      actionType: built.actionType,
      actions: built.actions.length > 0 ? (built.actions as unknown as Prisma.InputJsonValue) : undefined,
      deliveryStatus: NotificationDeliveryStatus.SENT,
      sentAt: new Date(),
    },
  });

  const adminTokens = await prisma.deviceToken.findMany({
    where: { appType: AppType.ADMIN, active: true },
    select: { token: true },
  });

  if (adminTokens.length > 0) {
    const push = await sendPushToTokens(
      adminTokens.map((t) => t.token),
      {
        title: params.title,
        body: params.message,
        data: {
          notificationId: notif.id,
          type: params.type,
          ...(built.actionType ? { actionType: built.actionType } : {}),
          ...(params.data ?? {}),
        },
      },
    );
    await deactivateInvalidTokens(push.invalidTokens);
  }

  return notif;
};

// ---------------------------------------------------------------------------
// Admin Broadcast & Scheduled Campaigns
// ---------------------------------------------------------------------------

export interface AdminNotificationInput {
  title: string;
  message: string;
  type?: string;
  audience: NotificationAudience;
  targetUserId?: string;
  data?: Record<string, unknown>;
  actionType?: SupportedNotificationActionType | null;
  actions?: NotificationActionItem[];
  scheduledAt?: Date | null;
}

export const createAdminNotificationCampaign = async (input: AdminNotificationInput) => {
  const isScheduled = Boolean(input.scheduledAt && input.scheduledAt.getTime() > Date.now());
  const actions = input.actions ?? [];

  const campaign = await prisma.notification.create({
    data: {
      userId: input.audience === NotificationAudience.USER ? input.targetUserId ?? null : null,
      type: input.type || 'announcement',
      title: input.title,
      message: input.message,
      audience: input.audience,
      data: (input.data ?? undefined) as Prisma.InputJsonValue | undefined,
      actionType: input.actionType ?? null,
      actions: actions.length > 0 ? (actions as unknown as Prisma.InputJsonValue) : undefined,
      deliveryStatus: isScheduled
        ? NotificationDeliveryStatus.SCHEDULED
        : NotificationDeliveryStatus.PENDING,
      scheduledAt: isScheduled ? input.scheduledAt : null,
    },
  });

  if (isScheduled) {
    return campaign;
  }

  return dispatchNotificationCampaign(campaign.id);
};

export const dispatchNotificationCampaign = async (campaignId: string) => {
  const claimed = await prisma.notification.updateMany({
    where: {
      id: campaignId,
      deliveryStatus: {
        in: [NotificationDeliveryStatus.PENDING, NotificationDeliveryStatus.SCHEDULED],
      },
    },
    data: { deliveryStatus: NotificationDeliveryStatus.PROCESSING },
  });

  if (claimed.count === 0) {
    return prisma.notification.findUnique({ where: { id: campaignId } });
  }

  const campaign = await prisma.notification.findUnique({ where: { id: campaignId } });
  if (!campaign) return null;

  try {
    let targetUserIds: string[] = [];
    let appTypes: AppType[] = [];

    if (campaign.audience === NotificationAudience.USER) {
      if (campaign.userId) {
        const user = await prisma.user.findUnique({
          where: { id: campaign.userId },
          select: { id: true, role: true, status: true },
        });
        if (user) {
          targetUserIds = [user.id];
          if (user.role === Role.CUSTOMER) appTypes = [AppType.CUSTOMER];
          else if (user.role === Role.WORKER) appTypes = [AppType.WORKER];
          else appTypes = [AppType.ADMIN];
        }
      }
    } else {
      const roles: Role[] =
        campaign.audience === NotificationAudience.CUSTOMER
          ? [Role.CUSTOMER]
          : campaign.audience === NotificationAudience.WORKER
            ? [Role.WORKER]
            : [Role.CUSTOMER, Role.WORKER];

      appTypes =
        campaign.audience === NotificationAudience.CUSTOMER
          ? [AppType.CUSTOMER]
          : campaign.audience === NotificationAudience.WORKER
            ? [AppType.WORKER]
            : [AppType.CUSTOMER, AppType.WORKER];

      const users = await prisma.user.findMany({
        where: { role: { in: roles }, status: 'ACTIVE' },
        select: { id: true },
      });
      targetUserIds = users.map((u) => u.id);

      if (targetUserIds.length > 0) {
        await prisma.notification.createMany({
          data: targetUserIds.map((uid) => ({
            userId: uid,
            type: campaign.type,
            title: campaign.title,
            message: campaign.message,
            audience: NotificationAudience.USER,
            data: (campaign.data ?? undefined) as Prisma.InputJsonValue | undefined,
            actionType: campaign.actionType,
            actions: (campaign.actions ?? undefined) as Prisma.InputJsonValue | undefined,
            deliveryStatus: NotificationDeliveryStatus.SENT,
            sentAt: new Date(),
            campaignId: campaign.id,
          })),
        });
      }
    }

    const deviceTokens =
      targetUserIds.length > 0
        ? await prisma.deviceToken.findMany({
            where: {
              userId: { in: targetUserIds },
              active: true,
              ...(appTypes.length ? { appType: { in: appTypes } } : {}),
            },
            select: { token: true },
          })
        : [];

    if (deviceTokens.length === 0) {
      return prisma.notification.update({
        where: { id: campaign.id },
        data: {
          deliveryStatus: NotificationDeliveryStatus.SENT,
          sentAt: new Date(),
          totalTargets: targetUserIds.length,
          successCount: 0,
          failureCount: 0,
          failureReason:
            targetUserIds.length === 0
              ? 'No active users found for target audience.'
              : 'Inbox notification saved; no active FCM device tokens registered.',
        },
      });
    }

    const hasActions = Array.isArray(campaign.actions) && campaign.actions.length > 0;

    const push = await sendPushToTokens(
      deviceTokens.map((d) => d.token),
      {
        title: campaign.title,
        body: campaign.message,
        dataOnly: false,
        data: {
          notificationId: campaign.id,
          type: campaign.type,
          ...(campaign.actionType ? { actionType: campaign.actionType } : {}),
          ...(hasActions ? { actions: campaign.actions } : {}),
          ...((campaign.data as Record<string, unknown>) ?? {}),
        },
      },
    );

    await deactivateInvalidTokens(push.invalidTokens);

    const status: NotificationDeliveryStatus = !push.configured
      ? NotificationDeliveryStatus.FAILED
      : push.successCount > 0 && push.failureCount === 0
        ? NotificationDeliveryStatus.SENT
        : push.successCount > 0
          ? NotificationDeliveryStatus.PARTIAL
          : NotificationDeliveryStatus.FAILED;

    return prisma.notification.update({
      where: { id: campaign.id },
      data: {
        deliveryStatus: status,
        sentAt: push.successCount > 0 ? new Date() : null,
        totalTargets: deviceTokens.length,
        successCount: push.successCount,
        failureCount: push.failureCount,
        failureReason:
          push.failureReason ??
          (push.invalidTokens.length > 0
            ? `${push.invalidTokens.length} invalid/unregistered token(s) deactivated.`
            : null),
      },
    });
  } catch (err: any) {
    console.error(`[NotificationCampaign] Failed for ${campaign.id}:`, err);
    return prisma.notification.update({
      where: { id: campaign.id },
      data: {
        deliveryStatus: NotificationDeliveryStatus.FAILED,
        failureReason: err?.message || 'Unexpected error during delivery.',
      },
    });
  }
};

// ---------------------------------------------------------------------------
// Secure Notification Action Execution (with role, ownership & idempotency checks)
// ---------------------------------------------------------------------------

export interface ExecuteActionResult {
  statusCode: number;
  success: boolean;
  message: string;
  data?: Record<string, unknown>;
}

export const executeNotificationAction = async (params: {
  notificationId: string;
  userId: string;
  role: string;
  actionId: string;
}): Promise<ExecuteActionResult> => {
  const action = String(params.actionId || '').trim().toUpperCase() as SupportedNotificationActionType;
  if (!SUPPORTED_ACTION_TYPES.has(action)) {
    return { statusCode: 400, success: false, message: `Unsupported action "${params.actionId}".` };
  }

  const allowedForRole = ROLE_ALLOWED_ACTIONS[params.role];
  if (!allowedForRole || !allowedForRole.has(action)) {
    return { statusCode: 403, success: false, message: 'You are not authorized to perform this action.' };
  }

  const isAdmin = params.role === Role.ADMIN || params.role === Role.SUPER_ADMIN;

  // Locate either the direct notification or, for broadcast campaigns, the user's inbox copy
  let notif = await prisma.notification.findUnique({ where: { id: params.notificationId } });
  if (notif && !isAdmin && notif.userId !== params.userId) {
    // Mobile push from a broadcast carries the campaignId; resolve the user's own inbox row
    const userCopy = await prisma.notification.findFirst({
      where: { campaignId: notif.id, userId: params.userId },
    });
    if (userCopy) {
      notif = userCopy;
    } else {
      return { statusCode: 403, success: false, message: 'Forbidden: notification belongs to another user.' };
    }
  }

  if (!notif) {
    return { statusCode: 404, success: false, message: 'Notification not found.' };
  }

  if (isAdmin && (notif.userId !== null || notif.audience !== NotificationAudience.ADMIN)) {
    return { statusCode: 403, success: false, message: 'Forbidden: not an admin notification.' };
  }

  // Verify the requested action is actually configured on this notification (VIEW_DETAILS is always allowed)
  const configuredActions = Array.isArray(notif.actions)
    ? (notif.actions as unknown as NotificationActionItem[]).map((a) => a.actionType)
    : [];
  if (
    action !== 'VIEW_DETAILS' &&
    notif.actionType !== action &&
    !configuredActions.includes(action)
  ) {
    return { statusCode: 400, success: false, message: `Action "${action}" is not enabled for this notification.` };
  }

  // Prevent duplicate action execution atomically
  const nextActionStatus =
    action === 'APPROVE_USER'
      ? 'APPROVED'
      : action === 'REJECT_USER'
        ? 'REJECTED'
        : action === 'ACKNOWLEDGE'
          ? 'ACKNOWLEDGED'
          : 'EXECUTED';

  const claimed = await prisma.notification.updateMany({
    where: { id: notif.id, actionStatus: null },
    data: {
      actionStatus: nextActionStatus,
      actedAt: new Date(),
      actedBy: params.userId,
      read: true,
    },
  });

  if (claimed.count === 0) {
    return {
      statusCode: 409,
      success: false,
      message: 'Action has already been executed on this notification.',
      data: {
        notificationId: notif.id,
        actionStatus: notif.actionStatus,
        actedAt: notif.actedAt,
      },
    };
  }

  const meta = (notif.data as Record<string, any>) ?? {};

  // Admin account approval / suspension using existing User.status
  if (isAdmin && (action === 'APPROVE_USER' || action === 'REJECT_USER')) {
    const targetUserId = typeof meta.targetUserId === 'string' ? meta.targetUserId : null;
    if (!targetUserId) {
      return { statusCode: 400, success: false, message: 'Notification does not reference a targetUserId.' };
    }
    const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!targetUser) {
      return { statusCode: 404, success: false, message: 'Target user not found.' };
    }
    await prisma.user.update({
      where: { id: targetUserId },
      data: { status: action === 'APPROVE_USER' ? 'ACTIVE' : 'SUSPENDED' },
    });
  }

  const updated = await prisma.notification.findUnique({ where: { id: notif.id } });

  return {
    statusCode: 200,
    success: true,
    message: 'Notification action executed.',
    data: {
      notification: updated,
      actionId: action,
      payload: meta,
    },
  };
};
