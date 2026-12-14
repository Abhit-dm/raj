/* Push notifications in the Android app (Firebase Cloud Messaging).
   Only active in an APK built with VITE_PUSH_ENABLED=true AND android/app/google-services.json in place: without
   the Firebase file, registering would crash the app, so the flag stays off until Firebase is set up. */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { pushService } from '../services/api';
import { useAuthStore } from '../store/authStore';

export const pushEnabled = () => Capacitor.isNativePlatform() && import.meta.env.VITE_PUSH_ENABLED === 'true';

const TOKEN_KEY = 'rw-push-token';
const savedToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };

/* Call before signing out, while the login token still works */
export const unregisterPush = async () => {
  const token = savedToken();
  if (!pushEnabled() || !token) return;
  try { await pushService.unregister(token); } catch { /* server forgets dead tokens anyway */ }
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
};

/* Mounted once inside the router: registers after sign-in and opens the right screen when an alert is tapped */
export const usePushNotifications = () => {
  const navigate = useNavigate();
  const signedIn = useAuthStore((s) => s.isAuthenticated); // drivers and fleet owners (admins use a separate login)

  useEffect(() => {
    if (!pushEnabled()) return;
    const subs = [
      PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
        const link = a.notification.data?.link;
        if (typeof link === 'string' && link.startsWith('/')) navigate(link);
      }),
    ];
    return () => { subs.forEach((s) => void s.then((h) => h.remove())); };
  }, [navigate]);

  useEffect(() => {
    if (!pushEnabled() || !signedIn) return;
    let cancelled = false;
    const subs = [
      PushNotifications.addListener('registration', async ({ value }) => {
        if (cancelled) return;
        try {
          await pushService.register(value, Capacitor.getPlatform());
          localStorage.setItem(TOKEN_KEY, value);
        } catch { /* try again next start */ }
      }),
      PushNotifications.addListener('registrationError', (e) => console.warn('Push registration failed', e.error)),
    ];
    (async () => {
      try {
        // Android 8+: alerts need a channel (the server sends to "rajworthman_alerts")
        await PushNotifications.createChannel({ id: 'rajworthman_alerts', name: 'Alerts', description: 'Bookings, jobs and payments', importance: 4, visibility: 1 });
        let perm = await PushNotifications.checkPermissions();
        if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await PushNotifications.requestPermissions();
        if (perm.receive === 'granted' && !cancelled) await PushNotifications.register();
      } catch (e) {
        console.warn('Push setup failed', e);
      }
    })();
    return () => { cancelled = true; subs.forEach((s) => void s.then((h) => h.remove())); };
  }, [signedIn]);
};
