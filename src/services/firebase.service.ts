import * as admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /**
   * When true, omits the FCM `notification` block and sends title/message inside `data` only.
   * Required for Android actionable pushes so Notifee renders action buttons in background/killed states
   * without the OS auto-displaying a duplicate plain notification.
   */
  dataOnly?: boolean;
}

export interface MulticastPushResult {
  configured: boolean;
  successCount: number;
  failureCount: number;
  invalidTokens: string[];
  failureReason?: string;
}

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
]);

const FCM_BATCH_SIZE = 500;

let messagingInstance: admin.messaging.Messaging | null = null;
let initialized = false;
let warnedUnconfigured = false;

/**
 * Lazily initializes Firebase Admin SDK from environment variables.
 * Never throws or crashes the API server if credentials are missing or invalid.
 *
 * Supported configuration:
 *   1. FIREBASE_SERVICE_ACCOUNT_PATH (path to local service account JSON, kept outside git)
 *   2. FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
 */
export const initFirebase = (): admin.messaging.Messaging | null => {
  if (initialized) return messagingInstance;
  initialized = true;

  try {
    if (admin.apps.length > 0) {
      messagingInstance = admin.messaging();
      return messagingInstance;
    }

    const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
    const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
    const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY;

    let credential: admin.credential.Credential | null = null;

    if (serviceAccountPath) {
      const resolved = path.isAbsolute(serviceAccountPath)
        ? serviceAccountPath
        : path.resolve(process.cwd(), serviceAccountPath);
      if (fs.existsSync(resolved)) {
        const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        credential = admin.credential.cert(raw);
      } else {
        console.warn(`[Firebase] FIREBASE_SERVICE_ACCOUNT_PATH not found at: ${resolved}`);
      }
    } else if (projectId && clientEmail && privateKeyRaw) {
      const privateKey = privateKeyRaw.replace(/\\n/g, '\n');
      credential = admin.credential.cert({ projectId, clientEmail, privateKey });
    }

    if (!credential) {
      if (!warnedUnconfigured) {
        warnedUnconfigured = true;
        console.warn(
          '[Firebase] Push notifications disabled: Firebase Admin credentials not configured. ' +
            'Set FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY.',
        );
      }
      return null;
    }

    admin.initializeApp({ credential });
    messagingInstance = admin.messaging();
    console.log('✅ [Firebase] Admin SDK initialized.');
    return messagingInstance;
  } catch (error: any) {
    console.error('[Firebase] Initialization failed (push disabled):', error?.message || error);
    messagingInstance = null;
    return null;
  }
};

export const isFirebaseConfigured = (): boolean => initFirebase() !== null;

/** FCM data payloads must contain only string values. */
const serializeData = (data?: Record<string, unknown>): Record<string, string> | undefined => {
  if (!data || typeof data !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

/** Send a push notification to a single FCM token. */
export const sendPushToToken = async (
  token: string,
  payload: PushPayload,
): Promise<MulticastPushResult> => sendPushToTokens([token], payload);

/**
 * Send a push notification to one or many FCM tokens in batches of 500.
 * Never throws; returns counts and any invalid/unregistered tokens to deactivate.
 */
export const sendPushToTokens = async (
  tokens: string[],
  payload: PushPayload,
): Promise<MulticastPushResult> => {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => t.trim()).filter(Boolean)));
  if (uniqueTokens.length === 0) {
    return { configured: isFirebaseConfigured(), successCount: 0, failureCount: 0, invalidTokens: [] };
  }

  const messaging = initFirebase();
  if (!messaging) {
    return {
      configured: false,
      successCount: 0,
      failureCount: uniqueTokens.length,
      invalidTokens: [],
      failureReason: 'Firebase Admin SDK is not configured.',
    };
  }

  const dataPayload = payload.dataOnly
    ? { title: payload.title, message: payload.body, ...(payload.data ?? {}) }
    : payload.data;
  const data = serializeData(dataPayload);
  let successCount = 0;
  let failureCount = 0;
  const invalidTokens: string[] = [];
  const errorMessages = new Set<string>();

  for (let i = 0; i < uniqueTokens.length; i += FCM_BATCH_SIZE) {
    const batch = uniqueTokens.slice(i, i + FCM_BATCH_SIZE);
    try {
      const multicastMessage: admin.messaging.MulticastMessage = payload.dataOnly
        ? {
            tokens: batch,
            data,
            android: {
              priority: 'high',
            },
          }
        : {
            tokens: batch,
            notification: {
              title: payload.title,
              body: payload.body,
            },
            data,
            android: {
              priority: 'high',
              notification: {
                // Omit `icon` so Android FCM uses each app's own default_notification_icon from AndroidManifest.xml
                color: '#0B96CD',
                sound: 'default',
              },
            },
          };

      const response = await messaging.sendEachForMulticast(multicastMessage);

      successCount += response.successCount;
      failureCount += response.failureCount;

      response.responses.forEach((res, idx) => {
        if (!res.success && res.error) {
          const code = res.error.code || '';
          if (INVALID_TOKEN_CODES.has(code)) {
            invalidTokens.push(batch[idx]);
          } else {
            errorMessages.add(code || res.error.message || 'FCM error');
          }
        }
      });
    } catch (err: any) {
      failureCount += batch.length;
      errorMessages.add(err?.message || 'FCM multicast request failed');
      console.error('[Firebase] Multicast batch error:', err?.message || err);
    }
  }

  return {
    configured: true,
    successCount,
    failureCount,
    invalidTokens,
    failureReason: errorMessages.size > 0 ? Array.from(errorMessages).slice(0, 3).join('; ') : undefined,
  };
};
