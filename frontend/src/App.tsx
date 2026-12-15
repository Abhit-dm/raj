import { useCallback, useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Capacitor } from '@capacitor/core';
import { ToastProvider, useToast } from './components/ui/Toast';
import { useHardwareBack } from './lib/backNav';
import { useT } from './i18n';
import { AppRoutes } from './routes/AppRoutes';
import { BrandStyles } from './components/app/Brand';
import { SplashIntro } from './components/app/SplashIntro';
import { usePushNotifications } from './lib/push';
import { ReferralCapture } from './lib/referral';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 1000 * 60, retry: 1, refetchOnWindowFocus: false } },
});

/* The truck intro plays every time the app opens, and once per visit on the website's app pages
   (not on the marketing home page or the admin panel). */
const shouldShowSplash = () => {
  if (Capacitor.isNativePlatform()) return true;
  const path = window.location.pathname;
  if (path === '/' || path.startsWith('/admin')) return false;
  try {
    if (sessionStorage.getItem('rw-splash-seen')) return false;
    sessionStorage.setItem('rw-splash-seen', '1');
  } catch { /* private mode */ }
  return true;
};

/* Android back button: closes sheets, goes back a screen, and asks twice before leaving the app */
const BackButton = () => {
  const toast = useToast();
  const t = useT();
  const hint = useCallback(() => toast.info(t('back_exit')), [toast, t]);
  useHardwareBack(hint);
  return null;
};

/* Phone push notifications (off until Firebase is set up, see lib/push.ts) */
const PushSetup = () => {
  usePushNotifications();
  return null;
};

function App() {
  const [splash, setSplash] = useState(shouldShowSplash);
  const done = useCallback(() => setSplash(false), []);
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrandStyles />
        {/* Animations follow the phone's "reduce motion" setting */}
        <MotionConfig reducedMotion="user">
          <BrowserRouter>
            <BackButton />
            <PushSetup />
            <ReferralCapture />
            <AppRoutes />
          </BrowserRouter>
        </MotionConfig>
        {splash && <SplashIntro onDone={done} />}
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
