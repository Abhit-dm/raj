/* Phone push notifications through Firebase Cloud Messaging. Switched off until a Firebase service account is set:
   FIREBASE_SERVICE_ACCOUNT_FILE=/path/to/service-account.json  (or FIREBASE_SERVICE_ACCOUNT_JSON='{...}') */
import fs from 'fs';
import type { App } from 'firebase-admin/app';
import { prisma } from './prisma';

let app: App | null | undefined;

const loadCredentials = (): Record<string, string> | null => {
  try {
    const file = process.env.FIREBASE_SERVICE_ACCOUNT_FILE;
    const raw = file ? fs.readFileSync(file, 'utf8') : process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    console.error('Push: could not read the Firebase service account', (e as Error).message);
    return null;
  }
};

const firebase = async () => {
  if (app !== undefined) return app;
  const creds = loadCredentials();
  if (!creds?.project_id) { app = null; return app; }
  const { initializeApp, cert } = await import('firebase-admin/app');
  app = initializeApp({ credential: cert(creds as Parameters<typeof cert>[0]) }, 'rajworthman');
  console.log(`Push notifications on (Firebase project ${creds.project_id})`);
  return app;
};

export const pushConfigured = () => !!(process.env.FIREBASE_SERVICE_ACCOUNT_FILE || process.env.FIREBASE_SERVICE_ACCOUNT_JSON);

/* Sends to every phone the user is signed in on. Never throws: a failed push must not fail the request. */
export const pushToUser = async (userId: string, title: string, body: string, link?: string | null) => {
  try {
    const fb = await firebase();
    if (!fb) return;
    const tokens = await prisma.deviceToken.findMany({ where: { userId }, select: { token: true } });
    if (tokens.length === 0) return;
    const { getMessaging } = await import('firebase-admin/messaging');
    const result = await getMessaging(fb).sendEachForMulticast({
      tokens: tokens.map((t) => t.token),
      notification: { title, body },
      data: link ? { link } : {},
      android: { priority: 'high', notification: { channelId: 'rajworthman_alerts', sound: 'default' } },
    });
    // Forget tokens of uninstalled apps
    const dead = result.responses
      .map((r, i) => (!r.success && /registration-token-not-registered|invalid-registration-token|invalid-argument/.test(r.error?.code ?? '') ? tokens[i].token : null))
      .filter((t): t is string => !!t);
    if (dead.length) await prisma.deviceToken.deleteMany({ where: { token: { in: dead } } });
  } catch (e) {
    console.error('Push failed', (e as Error).message);
  }
};
