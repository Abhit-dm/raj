import { useEffect } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Bell, BriefcaseBusiness, House, Route, UserRound, Users } from 'lucide-react';
import { AppShell } from '../../components/app/ui';
import { canDrive, canFleet, homePathFor, useAuthStore, type Mode } from '../../store/authStore';
import { useLangStore, useT, type TranslationKey } from '../../i18n';
import { authService, notificationService } from '../../services/api';
import { cn } from '../../lib/utils';

type NavItem = { to: string; icon: typeof House; label: TranslationKey; end?: boolean; badge?: 'alerts' };

const NAV: Record<Mode, NavItem[]> = {
  driver: [
    { to: '/driver', icon: House, label: 'nav_home', end: true },
    { to: '/driver/jobs', icon: BriefcaseBusiness, label: 'nav_jobs' },
    { to: '/driver/trips', icon: Route, label: 'nav_trips' },
    { to: '/driver/alerts', icon: Bell, label: 'nav_alerts', badge: 'alerts' },
    { to: '/driver/profile', icon: UserRound, label: 'nav_profile' },
  ],
  fleet: [
    { to: '/fleet', icon: House, label: 'nav_home', end: true },
    { to: '/fleet/drivers', icon: Users, label: 'nav_find_drivers' },
    { to: '/fleet/jobs', icon: BriefcaseBusiness, label: 'nav_jobs' },
    { to: '/fleet/trips', icon: Route, label: 'nav_trips' },
    { to: '/fleet/profile', icon: UserRound, label: 'nav_profile' },
  ],
};

/* Unread notifications, refreshed every minute while the app is open */
export const useUnreadCount = () =>
  useQuery<number>({
    queryKey: ['unread-count'],
    queryFn: () => notificationService.unreadCount().then((r) => r.data.data.count),
    refetchInterval: 60_000,
  });

export const BottomNav = ({ mode }: { mode: Mode }) => {
  const t = useT();
  const { data: unread = 0 } = useUnreadCount();
  return (
    <nav className="sticky bottom-0 z-30 mt-auto border-t border-slate-100 bg-white/95 backdrop-blur safe-bottom">
      <div className="flex">
        {NAV[mode].map(({ to, icon: Icon, label, end, badge }) => (
          <NavLink key={to} to={to} end={end} className="pressable flex flex-1 flex-col items-center gap-1 pb-2 pt-2.5">
            {({ isActive }) => (
              <>
                <span className={cn('relative grid h-8 w-12 place-items-center rounded-full transition-colors', isActive ? 'bg-brand-orange/10 text-brand-orange' : 'text-slate-400')}>
                  <Icon className="h-[22px] w-[22px]" strokeWidth={isActive ? 2.4 : 2} />
                  {badge && unread > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-500 px-1 text-[10.5px] font-bold text-white ring-2 ring-white">
                      {unread > 9 ? '9+' : unread}
                    </span>
                  )}
                </span>
                <span className={cn('text-[11px] font-semibold', isActive ? 'text-brand-orange' : 'text-slate-500')}>{t(label)}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
};

/* Pill for "driver with fleet" accounts to jump between the two apps */
export const ModeSwitch = ({ className, dark = true }: { className?: string; dark?: boolean }) => {
  const t = useT();
  const navigate = useNavigate();
  const { user, mode, setMode } = useAuthStore();
  if (user?.role !== 'DRIVER_FLEET') return null;
  const next: Mode = mode === 'driver' ? 'fleet' : 'driver';
  return (
    <button
      onClick={() => { setMode(next); navigate(next === 'fleet' ? '/fleet' : '/driver', { replace: true }); }}
      className={cn('pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold',
        dark ? 'bg-white/10 text-white ring-1 ring-white/20' : 'bg-brand-navy/5 text-brand-navy', className)}
    >
      <ArrowLeftRight className="h-3.5 w-3.5" /> {next === 'fleet' ? t('switch_to_fleet') : t('switch_to_driver')}
    </button>
  );
};

/* Signed-in area for one app (driver or fleet). The tab bar shows only on the tab screens. */
export const AppLayout = ({ app }: { app: Mode }) => {
  const { isAuthenticated, user, mode, setMode } = useAuthStore();
  const setLang = useLangStore((s) => s.setLang);
  const location = useLocation();

  // Refresh the session's user (language, status) once per app start
  useEffect(() => {
    if (!isAuthenticated) return;
    authService.me().then((res) => {
      const { user: u, profile, fleetProfile } = res.data.data;
      useAuthStore.setState({ user: u, profile, fleetProfile: fleetProfile ?? null });
      if (u.language) setLang(u.language);
    }).catch(() => { /* the API interceptor handles expired sessions */ });
  }, [isAuthenticated, setLang]);

  // A "driver with fleet" account opening a link into the other app switches mode
  const allowed = app === 'driver' ? canDrive(user?.role) : canFleet(user?.role);
  useEffect(() => {
    if (allowed && user?.role === 'DRIVER_FLEET' && mode !== app) setMode(app);
  }, [allowed, user?.role, mode, app, setMode]);

  if (!isAuthenticated || !user) return <Navigate to="/login" replace />;
  if (!allowed) return <Navigate to={homePathFor(user.role, mode)} replace />;

  const tabRoots = NAV[app].map((n) => n.to);
  const showNav = tabRoots.includes(location.pathname.replace(/\/$/, ''));

  return (
    <AppShell>
      <div className="flex flex-1 flex-col">
        <Outlet />
      </div>
      {showNav && <BottomNav mode={app} />}
    </AppShell>
  );
};
