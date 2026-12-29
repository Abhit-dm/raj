/* v0.0.6: asks Android users to install the newest app. The server says which version is out and which is the
   oldest that still works. Below that the app can't be used until it is updated; otherwise a card can be closed
   (it comes back for the next version). The website is always current, so it never shows there. */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Capacitor } from '@capacitor/core';
import { Download, X } from 'lucide-react';
import { Btn } from './ui';
import { useT } from '../../i18n';
import { appService, fileUrl } from '../../services/api';
import { APP_VERSION } from '../../config/site';
import { openLink } from '../../lib/openLink';

type VersionInfo = { latest: string; minSupported: string; apkUrl: string; sizeMb: number | null };

export const compareVersions = (a: string, b: string) => {
  const x = a.split('.').map((n) => Number(n) || 0), y = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

const DISMISS_KEY = 'rw-update-dismissed';

export const UpdatePrompt = () => {
  const t = useT();
  const native = Capacitor.isNativePlatform();
  const { data } = useQuery<VersionInfo>({
    queryKey: ['app-version'],
    queryFn: () => appService.version().then((r) => r.data.data),
    enabled: native, staleTime: 6 * 3600e3, retry: false,
  });
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY));
  if (!native || !data) return null;

  const mustUpdate = compareVersions(APP_VERSION, data.minSupported) < 0;
  const canUpdate = compareVersions(APP_VERSION, data.latest) < 0;
  if (!mustUpdate && (!canUpdate || dismissed === data.latest)) return null;

  const download = () => void openLink(fileUrl(data.apkUrl));
  const size = data.sizeMb ? ` · ${data.sizeMb} MB` : '';

  if (mustUpdate) {
    return (
      <div className="fixed inset-0 z-[80] grid place-items-center bg-brand-ink/80 p-6 backdrop-blur-sm" role="dialog" aria-modal="true">
        <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-3xl bg-orange-100 text-[30px]" aria-hidden>⬆️</span>
          <h2 className="mt-4 font-display text-[22px] font-bold text-brand-navy">{t('update_needed')}</h2>
          <p className="mt-2 text-[14.5px] text-slate-600">{t('update_needed_sub', { v: data.latest })}</p>
          <Btn className="mt-5 w-full" onClick={download}><Download className="h-5 w-5" /> {t('update_download')}{size}</Btn>
          <p className="mt-3 text-[12.5px] text-slate-400">{t('update_how')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 z-[60] mx-auto flex max-w-[480px] justify-center px-3" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 92px)' }}>
      <div className="pointer-events-auto flex w-full items-center gap-3 rounded-2xl bg-brand-navy p-3 text-white shadow-2xl">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10 text-[20px]" aria-hidden>⬆️</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-bold">{t('update_ready', { v: data.latest })}</span>
          <span className="block truncate text-[12px] text-white/70">{t('update_ready_sub')}</span>
        </span>
        <button onClick={download} className="pressable rounded-xl bg-brand-orange px-3 py-2 text-[13px] font-bold">{t('update_now')}</button>
        <button aria-label={t('close')} onClick={() => { localStorage.setItem(DISMISS_KEY, data.latest); setDismissed(data.latest); }} className="pressable grid h-8 w-8 place-items-center rounded-full text-white/70"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
};
