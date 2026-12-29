import { useEffect, useRef, type TouchEvent } from 'react';
import { Navigate, NavLink, useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Bell, BriefcaseBusiness, House, Route, UserRound, Users } from 'lucide-react';
import { AppShell } from '../../components/app/ui';
import { UpdatePrompt } from '../../components/app/UpdatePrompt';
import { canDrive, canFleet, homePathFor, useAuthStore, type Mode } from '../../store/authStore';
import { useLangStore, useT, type TranslationKey } from '../../i18n';
import { authService, notificationService } from '../../services/api';
import { cn } from '../../lib/utils';

export type NavItem = { to: string; icon: typeof House; label: TranslationKey; end?: boolean; badge?: 'alerts' };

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
export const useUnreadCount = (enabled = true) =>
  useQuery<number>({
    queryKey: ['unread-count'],
    queryFn: () => notificationService.unreadCount().then((r) => r.data.data.count),
    refetchInterval: 60_000,
    enabled,
  });

export const BottomNav = ({ mode }: { mode: Mode }) => <Dock items={NAV[mode]} id={mode} />;

/* Floating glass dock; the orange highlight slides to the open tab */
export const Dock = ({ items, id, unreadBadge = true }: { items: NavItem[]; id: string; unreadBadge?: boolean }) => {
  const t = useT();
  const { data: unread = 0 } = useUnreadCount(unreadBadge);
  return (
    <nav className="sticky bottom-0 z-30 mt-auto px-3 pb-3 pt-1 safe-bottom">
      <div className="glass-strong flex rounded-[26px] p-1.5 shadow-dock ring-1 ring-white/70">
        {items.map(({ to, icon: Icon, label, end, badge }) => (
          <NavLink key={to} to={to} end={end} className="pressable relative flex flex-1 flex-col items-center gap-0.5 rounded-[20px] pb-1.5 pt-2">
            {({ isActive }) => (
              <>
                {isActive && (
                  <motion.span layoutId={`nav-pill-${id}`} className="absolute inset-0 rounded-[20px] bg-gradient-to-b from-brand-orange/15 to-brand-orange/5 ring-1 ring-brand-orange/20"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }} />
                )}
                <span className={cn('relative grid h-7 w-10 place-items-center transition-colors', isActive ? 'text-brand-orange' : 'text-slate-400')}>
                  <motion.span animate={{ scale: isActive ? 1.12 : 1, y: isActive ? -1 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 26 }}>
                    <Icon className="h-[22px] w-[22px]" strokeWidth={isActive ? 2.4 : 2} />
                  </motion.span>
                  {badge && unread > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] animate-pop place-items-center rounded-full bg-red-500 px-1 text-[10.5px] font-bold text-white ring-2 ring-white">
                      {unread > 9 ? '9+' : unread}
                    </span>
                  )}
                </span>
                <span className={cn('relative text-[11px] font-semibold', isActive ? 'text-brand-orange' : 'text-slate-500')}>{t(label)}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
};

/* Swiping sideways on a tab screen moves to the next or previous tab. Maps, sliders, inputs and rows that
   scroll sideways keep their own swipe. */
const ownsSwipe = (el: EventTarget | null) => {
  for (let n = el instanceof Element ? el : null; n && n !== document.body; n = n.parentElement) {
    if (n.matches('[data-noswipe], .leaflet-container, input, textarea, select, [role="slider"], [role="dialog"]')) return true;
    const st = getComputedStyle(n);
    if ((st.overflowX === 'auto' || st.overflowX === 'scroll') && n.scrollWidth > n.clientWidth + 4) return true;
  }
  return false;
};

const useTabSwipe = (tabs: string[], path: string) => {
  const navigate = useNavigate();
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const index = tabs.indexOf(path);
  return {
    onTouchStart: (e: TouchEvent) => {
      start.current = index >= 0 && e.touches.length === 1 && !ownsSwipe(e.target) ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
    },
    onTouchEnd: (e: TouchEvent) => {
      const s = start.current; start.current = null;
      if (!s) return;
      const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
      if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2 || Date.now() - s.t > 700) return;
      const next = index + (dx < 0 ? 1 : -1);
      if (next >= 0 && next < tabs.length) navigate(tabs[next], { replace: true, state: { swipe: dx < 0 ? 1 : -1 } });
    },
  };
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

  return <AppFrame items={NAV[app]} id={app} />;
};

/* Screen area: the open screen slides in from the side it came from */
export const AppFrame = ({ items, id, unreadBadge = true }: { items: NavItem[]; id: string; unreadBadge?: boolean }) => {
  const location = useLocation();
  const outlet = useOutlet();
  const path = location.pathname.replace(/\/$/, '');
  const tabRoots = items.map((n) => n.to);
  const showNav = tabRoots.includes(path);
  const swipe = useTabSwipe(tabRoots, path);
  const last = useRef(path);
  const tabIndex = tabRoots.indexOf(path), lastIndex = tabRoots.indexOf(last.current);
  const from = (location.state as { swipe?: number } | null)?.swipe ?? (tabIndex >= 0 && lastIndex >= 0 ? Math.sign(tabIndex - lastIndex) : 1);
  useEffect(() => { last.current = path; }, [path]);

  return (
    <AppShell>
      <motion.div key={path} className="flex flex-1 flex-col" {...swipe}
        initial={{ opacity: 0, x: from * 28 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}>
        {outlet}
      </motion.div>
      {showNav && <Dock items={items} id={id} unreadBadge={unreadBadge} />}
      <UpdatePrompt />
    </AppShell>
  );
};
