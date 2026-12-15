/* v0.0.4: affiliate referral links (https://…/join?ref=RWABC123). The code is kept on the phone until
   sign-up, where it is filled in for the new user. */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const KEY = 'rw-ref';

export const saveReferral = (code: string) => {
  const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  if (c) try { localStorage.setItem(KEY, c); } catch { /* private mode */ }
};
export const savedReferral = () => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
export const clearReferral = () => { try { localStorage.removeItem(KEY); } catch { /* private mode */ } };

/* Any page opened with ?ref=CODE remembers the code */
export const ReferralCapture = () => {
  const { search } = useLocation();
  useEffect(() => {
    const ref = new URLSearchParams(search).get('ref');
    if (ref) saveReferral(ref);
  }, [search]);
  return null;
};
