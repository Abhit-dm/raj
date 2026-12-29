/* The app for a company's manager or accountant (FLEET_STAFF): the owner's books only, with their own tab bar */
import { Navigate, useNavigate } from 'react-router-dom';
import { House, LogOut, Receipt, Truck, UserRound, Users, Globe } from 'lucide-react';
import { useState } from 'react';
import { AppFrame, type NavItem } from '../app/AppLayout';
import { ListRow, ScreenTitle, Sheet } from '../../components/app/ui';
import { useAuthStore } from '../../store/authStore';
import { LANGUAGES, useLangStore, useT, type TranslationKey } from '../../i18n';
import { authService } from '../../services/api';
import { useManageMe } from './shared';

const STAFF_NAV: NavItem[] = [
  { to: '/staff', icon: House, label: 'nav_home', end: true },
  { to: '/staff/bills', icon: Receipt, label: 'm_bills' },
  { to: '/staff/drivers', icon: Users, label: 'm_drivers' },
  { to: '/staff/vehicles', icon: Truck, label: 'm_vehicles' },
  { to: '/staff/profile', icon: UserRound, label: 'nav_profile' },
];

export const StaffLayout = () => {
  const { isAuthenticated, user, mode } = useAuthStore();
  if (!isAuthenticated || !user) return <Navigate to="/login" replace />;
  if (user.role !== 'FLEET_STAFF') return <Navigate to={mode === 'fleet' || user.role === 'FLEET_OWNER' ? '/fleet/manage' : '/'} replace />;
  return <AppFrame items={STAFF_NAV} id="staff" unreadBadge={false} />;
};

export const StaffProfile = () => {
  const t = useT();
  const navigate = useNavigate();
  const { data: me } = useManageMe();
  const profile = useAuthStore((s) => s.profile);
  const logout = useAuthStore((s) => s.logout);
  const { lang, setLang } = useLangStore();
  const [langOpen, setLangOpen] = useState(false);
  const signOut = async () => {
    await authService.logout().catch(() => {});
    logout();
    navigate('/login', { replace: true });
  };
  return (
    <div className="pb-6" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <ScreenTitle title={profile?.fullName ?? me?.name ?? t('staff_label')} sub={`${me ? t(`m_role_${me.actor}` as TranslationKey) : t('staff_label')} · ${t('staff_for', { b: me?.business ?? profile?.business ?? '' })}`} />
      <div className="mx-4 divide-y divide-slate-100 overflow-hidden rounded-3xl glass glass-edge shadow-card">
        <ListRow icon={<Globe className="h-5 w-5" />} title={t('language')} sub={LANGUAGES.find((l) => l.code === lang)?.native} onClick={() => setLangOpen(true)} />
        <ListRow icon={<LogOut className="h-5 w-5" />} tone="warn" title={<span className="text-red-600">{t('logout')}</span>} onClick={() => void signOut()} right={<span />} />
      </div>
      <Sheet open={langOpen} onClose={() => setLangOpen(false)} title={t('language')}>
        <div className="grid grid-cols-2 gap-2">
          {LANGUAGES.map((l) => (
            <button key={l.code} onClick={() => { setLang(l.code); void authService.setLanguage(l.code).catch(() => {}); setLangOpen(false); }}
              className={`pressable rounded-2xl border-2 px-3 py-3 text-[15px] font-bold ${lang === l.code ? 'border-brand-orange bg-brand-orange/10 text-brand-navy' : 'border-slate-200 bg-white/70 text-slate-600'}`}>{l.native}</button>
          ))}
        </div>
      </Sheet>
    </div>
  );
};
