/* Back navigation that never drops the user out of the app by surprise.
   Order on the Android back button: close an open sheet/dialog → go to the previous screen →
   when there is no history (opened from a notification or after a redirect) go to the screen's parent →
   on a home tab, press twice to exit. The on-screen ← button uses the same rules. */
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

type Handler = () => void;
const overlayStack: Handler[] = [];

/* Sheets and dialogs register here while open, so back closes them first */
export const useBackClose = (open: boolean, close: Handler) => {
  const ref = useRef(close);
  useEffect(() => { ref.current = close; });
  useEffect(() => {
    if (!open) return;
    const h: Handler = () => ref.current();
    overlayStack.push(h);
    return () => {
      const i = overlayStack.lastIndexOf(h);
      if (i >= 0) overlayStack.splice(i, 1);
    };
  }, [open]);
};

/* Screens where back means "leave the app" */
const EXIT_ROOTS = ['/', '/login', '/driver', '/fleet', '/staff', '/admin/drivers'];

/* Where to go when there is no history to go back to */
const LIST_SCREENS = ['/driver/jobs', '/driver/trips', '/driver/documents', '/driver/alerts', '/driver/profile',
  '/fleet/drivers', '/fleet/jobs', '/fleet/trips', '/fleet/alerts', '/fleet/profile', '/fleet/subscription'];

export const parentOf = (path: string): string => {
  const p = path.replace(/\/+$/, '') || '/';
  if (p.startsWith('/signup')) return '/login';
  // The owner's books (/fleet/manage/...) and the staff app (/staff/...): a detail goes to its list, a list to the books home
  for (const base of ['/fleet/manage', '/staff']) {
    if (!p.startsWith(base + '/')) continue;
    const parts = p.slice(base.length).split('/').filter(Boolean);
    return parts.length > 1 ? `${base}/${parts[0]}` : base;
  }
  for (const app of ['/driver', '/fleet']) {
    if (!p.startsWith(app + '/')) continue;
    const list = p.split('/').slice(0, 3).join('/'); // e.g. /driver/trips/abc -> /driver/trips
    return list !== p && LIST_SCREENS.includes(list) ? list : app;
  }
  if (p.startsWith('/admin/')) return '/admin/drivers';
  return '/';
};

const hasHistory = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

export const useSmartBack = () => {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    if (hasHistory()) navigate(-1);
    else navigate(parentOf(location.pathname), { replace: true });
  }, [navigate, location.pathname]);
};

/* Mounted once inside the router */
export const useHardwareBack = (onExitHint: () => void) => {
  const navigate = useNavigate();
  const location = useLocation();
  const pathRef = useRef(location.pathname);
  useEffect(() => { pathRef.current = location.pathname; }, [location.pathname]);
  const lastPress = useRef(0);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const sub = CapApp.addListener('backButton', () => {
      const top = overlayStack[overlayStack.length - 1];
      if (top) { top(); return; }
      const path = pathRef.current.replace(/\/+$/, '') || '/';
      if (EXIT_ROOTS.includes(path)) {
        if (Date.now() - lastPress.current < 2000) { void CapApp.exitApp(); return; }
        lastPress.current = Date.now();
        onExitHint();
        return;
      }
      if (hasHistory()) navigate(-1);
      else navigate(parentOf(path), { replace: true });
    });
    return () => { void sub.then((s) => s.remove()); };
  }, [navigate, onExitHint]);
};
