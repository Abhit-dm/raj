import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { BadgeCheck, Bell, BriefcaseBusiness, ChevronRight, FileWarning, Info, IndianRupee, Route, TriangleAlert } from 'lucide-react';
import { RoadAlertsPanel, useRoadFeed } from '../driver/RoadAlerts';
import { EmptyState, ScreenTitle, Spinner, TopBar } from '../../components/app/ui';
import { useT } from '../../i18n';
import { notificationService } from '../../services/api';
import { cn } from '../../lib/utils';

type Notice = { id: string; title: string; message: string; type: string; isRead: boolean; createdAt: string; link?: string | null };

const ICONS: Record<string, { icon: typeof Bell; tone: string }> = {
  APPROVAL: { icon: BadgeCheck, tone: 'bg-emerald-50 text-emerald-600' },
  REJECTION: { icon: FileWarning, tone: 'bg-red-50 text-red-500' },
  DOCUMENT: { icon: FileWarning, tone: 'bg-amber-50 text-amber-600' },
  JOB: { icon: BriefcaseBusiness, tone: 'bg-indigo-50 text-indigo-600' },
  BOOKING: { icon: Route, tone: 'bg-brand-orange/10 text-brand-orange' },
  PAYMENT: { icon: IndianRupee, tone: 'bg-emerald-50 text-emerald-600' },
  ROAD_ALERT: { icon: TriangleAlert, tone: 'bg-amber-50 text-amber-600' },
};

/* Drivers' Alerts tab: road alerts from other drivers, and their own notifications */
export const DriverAlertsPage = () => {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'notifications' ? 'notifications' : 'road';
  const { data: feed } = useRoadFeed();
  const { data: unread = 0 } = useQuery<number>({ queryKey: ['unread-count'], queryFn: () => notificationService.unreadCount().then((r) => r.data.data.count) });
  return (
    <div className="pb-6" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <ScreenTitle title={t('nav_alerts')} className="pb-3" />
      <div className="glass glass-edge mx-4 mb-4 flex rounded-2xl p-1 shadow-glass-sm">
        {([['road', 'road_alerts', feed?.alerts.length ?? 0], ['notifications', 'my_notifications', unread]] as const).map(([k, key, n]) => (
          <button key={k} onClick={() => setParams(k === 'road' ? {} : { tab: k }, { replace: true })}
            className={cn('pressable relative flex-1 rounded-xl py-2.5 text-[14px] font-bold transition-colors', tab === k ? 'bg-gradient-to-r from-brand-orange to-brand-ember text-white shadow-gold' : 'text-slate-600')}>
            {t(key)}
            {n > 0 && <span className={cn('ml-1.5 rounded-full px-1.5 py-0.5 text-[11px]', tab === k ? 'bg-white/25' : 'bg-red-500 text-white')}>{n > 9 ? '9+' : n}</span>}
          </button>
        ))}
      </div>
      {tab === 'road' ? <RoadAlertsPanel /> : <NotificationList embedded />}
    </div>
  );
};

/* Notifications for drivers and fleet owners. Tapping one opens the trip, job or payment it is about. */
export const AlertsPage = () => <NotificationList />;

const NotificationList = ({ embedded }: { embedded?: boolean }) => {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const inFleet = window.location.pathname.startsWith('/fleet');
  const { data = [], isLoading } = useQuery<Notice[]>({
    queryKey: ['notifications'],
    queryFn: () => notificationService.getAll().then((r) => r.data.data),
    refetchInterval: 30_000,
  });

  // Opening the screen marks everything as read
  useEffect(() => {
    if (data.some((n) => !n.isRead)) {
      notificationService.markAllRead().then(() => {
        qc.invalidateQueries({ queryKey: ['unread-count'] });
      }).catch(() => {});
    }
  }, [data, qc]);

  return (
    <div className="pb-6" style={{ paddingTop: inFleet || embedded ? undefined : 'env(safe-area-inset-top)' }}>
      {inFleet && <TopBar />}
      {!embedded && <ScreenTitle title={t('notifications')} className={inFleet ? 'pt-1' : undefined} />}
      {isLoading ? <Spinner /> : data.length === 0 ? (
        <EmptyState icon={<Bell className="h-9 w-9" />} title={t('no_notifications')} />
      ) : (
        <div className="stagger space-y-2.5 px-4">
          {data.map((n) => {
            const { icon: Icon, tone } = ICONS[n.type] ?? { icon: Info, tone: 'bg-sky-50 text-sky-600' };
            const Tag = n.link ? 'button' : 'div';
            return (
              <Tag
                key={n.id}
                onClick={n.link ? () => navigate(n.link!) : undefined}
                className={cn('flex w-full gap-3.5 rounded-3xl glass glass-edge p-4 text-left shadow-card', !n.isRead && 'ring-2 ring-brand-orange/30', n.link && 'pressable')}
              >
                <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-2xl', tone)}><Icon className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-brand-navy">{n.title}</span>
                  <span className="mt-0.5 block text-[13.5px] leading-snug text-slate-600">{n.message}</span>
                  <span className="mt-1.5 block text-[12px] text-slate-400">{formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}</span>
                </span>
                {n.link && <ChevronRight className="mt-3 h-5 w-5 shrink-0 text-slate-300" />}
              </Tag>
            );
          })}
        </div>
      )}
    </div>
  );
};
