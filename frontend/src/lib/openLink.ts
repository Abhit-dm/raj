/* Opens a link that has to be fetched first (invoice PDFs). On the website a tab is opened straight away, while
   the click still counts, so the popup blocker doesn't stop it; in the Android app the link opens in the phone's
   browser, which saves the PDF to Downloads. */
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

export const openFetchedLink = async (getUrl: () => Promise<string>, opts: { download?: boolean } = {}) => {
  if (Capacitor.isNativePlatform()) {
    const url = await getUrl();
    await Browser.open({ url: opts.download ? `${url}${url.includes('?') ? '&' : '?'}download=1` : url });
    return;
  }
  const tab = window.open('', '_blank');
  try {
    const url = await getUrl();
    if (tab) tab.location.href = url;
    else window.location.href = url;
  } catch (e) {
    tab?.close();
    throw e;
  }
};

/* An ordinary outside link (WhatsApp share, maps): the phone's browser or app in the APK, a new tab on the web */
export const openLink = async (url: string) => {
  if (Capacitor.isNativePlatform()) { await Browser.open({ url }); return; }
  window.open(url, '_blank', 'noopener');
};
