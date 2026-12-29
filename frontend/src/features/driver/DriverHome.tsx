import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Award, BadgeCheck, Building2, CheckCircle2, ChevronRight, Clock3, FileText, HeartPulse, House, IdCard, MapPin, Navigation, Route, Send, Star, Truck, XCircle } from 'lucide-react';
import { Btn, Card, Chip, ListRow, Spinner } from '../../components/app/ui';
import { ModeSwitch } from '../app/AppLayout';
import { SteeringWheel } from '../../components/app/Brand';
import { useToast } from '../../components/ui/Toast';
import { useT } from '../../i18n';
import { driverService, apiError, fileUrl } from '../../services/api';
import { shareLocationThrottled } from '../../lib/device';
import { useAuthStore } from '../../store/authStore';
import { ROUTE_TYPES, vehicleEmoji, vehicleKey } from '../../config/vehicles';
import { cn } from '../../lib/utils';
import { driverTasks, extraTasks, useDriver, type TaskId } from './useDriver';
import type { DriverBooking } from './DriverTrips';
import { PostAlertSheet, RoadAlertCard, RouteNote, useRoadFeed } from './RoadAlerts';
import type { RoadAlert } from '../../services/api';

const TASK_ICON: Record<TaskId, typeof House> = {
  address: House, licence: IdCard, documents: FileText, vehicle: Truck, experience: Route, emergency: HeartPulse,
  routes: Navigation, badge: Award, employment: Building2,
};

export const Avatar = ({ url, name, className }: { url?: string | null; name: string; className?: string }) => (
  url
    ? <img src={fileUrl(url)} alt="" className={cn('rounded-full object-cover ring-2 ring-white/70', className)} />
    : <span className={cn('grid place-items-center rounded-full bg-brand-orange font-bold text-white ring-2 ring-white/70', className)}>{name.trim().charAt(0).toUpperCase() || '?'}</span>
);

export const DriverHome = () => {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const setProfile = useAuthStore((s) => s.setProfile);
  const { data: d, isLoading, isError, refetch } = useDriver();
  const [locationOk, setLocationOk] = useState<boolean | null>(null);
  const [posting, setPosting] = useState(false);
  const { data: feed } = useRoadFeed();

  // Share location in the background so fleet owners nearby can find this driver
  const shareLocation = () =>
    shareLocationThrottled((lat, lng) => driverService.updateLocation(lat, lng))
      .then(() => setLocationOk(true), () => setLocationOk(false));
  useEffect(() => { void shareLocation(); }, []);

  const availability = useMutation({
    mutationFn: (on: boolean) => driverService.setAvailability(on),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['driver-me'] }),
    onError: (e) => toast.error(apiError(e)),
  });

  const setRoute = useMutation({
    mutationFn: (route: string | null) => driverService.setCurrentRoute(route),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['driver-me'] }),
    onError: (e) => toast.error(apiError(e)),
  });

  // Booking requests and the running trip, refreshed while the home screen is open
  const { data: trips = [] } = useQuery<DriverBooking[]>({
    queryKey: ['driver-trips'],
    queryFn: () => driverService.bookings().then((r) => r.data.data),
    refetchInterval: 30_000,
  });
  const activeTrip = trips.find((b) => ['ACCEPTED', 'REPORTED', 'HANDOVER_APPROVED', 'IN_TRIP'].includes(b.status));
  const newRequests = trips.filter((b) => b.status === 'REQUESTED');

  const submit = useMutation({
    mutationFn: () => driverService.submit(),
    onSuccess: (res) => {
      setProfile({ verificationStatus: res.data.data.verificationStatus });
      qc.invalidateQueries({ queryKey: ['driver-me'] });
      toast.success(t('sent_title'), t('sent_sub'));
    },
    onError: (e) => toast.error(apiError(e)),
  });

  if (isLoading) return <Spinner className="flex-1" />;
  if (isError || !d) return <div className="p-6"><Btn onClick={() => refetch()}>{t('retry')}</Btn></div>;

  const tasks = driverTasks(d);
  const required = tasks.filter((x) => x.required);
  const doneCount = required.filter((x) => x.done).length;
  const allDone = doneCount === required.length;
  const status = d.verificationStatus;
  const canSubmit = allDone && (status === 'PROFILE_INCOMPLETE' || status === 'RESUBMISSION_REQUIRED');
  const firstName = d.firstName || d.fullName.split(' ')[0];
  const online = d.isAvailable;
  const toFix = d.documents.filter((x) => x.verificationStatus === 'RESUBMISSION_REQUIRED' || x.verificationStatus === 'REJECTED');

  const goTask = (id: TaskId) => navigate(id === 'documents' ? '/driver/documents' : `/driver/task/${id}`);

  return (
    <div className="pb-6">
      {/* Header */}
      <header className="relative overflow-hidden rounded-b-[32px] bg-gradient-to-br from-brand-navy via-brand-deep to-brand-ink px-5 pb-16 text-white" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 18px)' }}>
        <SteeringWheel className="pointer-events-none absolute -right-10 -top-6 h-48 w-48 opacity-[0.07]" rim="#fff" />
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] text-white/60">{t('hello')} 👋</p>
            <h1 className="flex items-center gap-1.5 truncate font-display text-[24px] font-bold">{firstName}{status === 'APPROVED' && <BadgeCheck className="h-5 w-5 shrink-0 text-emerald-400" aria-label={t('approved_title')} />}</h1>
            <p className="mt-0.5 flex items-center gap-2 text-[12px] text-white/50">
              <span>{t('registration_id')}: {d.registrationId}</span>
              {d.ratingCount > 0 && <span className="inline-flex items-center gap-0.5 font-semibold text-amber-300"><Star className="h-3 w-3 fill-amber-300" /> {d.ratingAvg.toFixed(1)}</span>}
            </p>
            <ModeSwitch className="mt-2" />
          </div>
          <button onClick={() => navigate('/driver/profile')} aria-label={t('nav_profile')}>
            <Avatar url={d.profilePhotoUrl} name={d.fullName} className="h-12 w-12 text-[18px]" />
          </button>
        </div>

        {/* Online / offline, like a captain app */}
        <button
          onClick={() => availability.mutate(!online)}
          disabled={availability.isPending}
          className={cn('pressable mt-5 flex w-full items-center gap-3 rounded-2xl p-3 text-left transition-colors', online ? 'bg-emerald-500/15 ring-1 ring-emerald-400/40' : 'bg-white/10 ring-1 ring-white/15')}
        >
          <span className={cn('relative h-8 w-14 shrink-0 rounded-full transition-colors', online ? 'bg-emerald-500' : 'bg-white/25')}>
            <span className={cn('absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all', online ? 'left-7' : 'left-1')} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold">{online ? t('online') : t('offline')}</span>
            <span className="block truncate text-[12.5px] text-white/60">{online ? t('online_sub') : t('offline_sub')}</span>
          </span>
          {online && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400" />}
        </button>
      </header>

      <div className="relative z-10 -mt-10 space-y-4 px-4">
        {activeTrip && (
          <button onClick={() => navigate(`/driver/trips/${activeTrip.id}`)} className="pressable flex w-full items-center gap-4 rounded-3xl bg-gradient-to-r from-brand-orange to-brand-ember p-4 text-left text-white shadow-gold">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/20"><Truck className="h-6 w-6" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-bold">{t(`booking_status_${activeTrip.status}` as never)}</span>
              <span className="block truncate text-[13px] text-white/85">{activeTrip.owner.name} · {activeTrip.pickupLocation}</span>
            </span>
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
        {!activeTrip && newRequests.length > 0 && (
          <button onClick={() => navigate(`/driver/trips/${newRequests[0].id}`)} className="pressable flex w-full items-center gap-4 rounded-3xl bg-brand-navy p-4 text-left text-white shadow-card">
            <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/10">
              <Route className="h-6 w-6" />
              <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-brand-orange px-1 text-[11px] font-bold">{newRequests.length}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-bold">{t('booking_status_REQUESTED')}</span>
              <span className="block truncate text-[13px] text-white/70">{newRequests[0].owner.name} · {newRequests[0].pickupLocation}</span>
            </span>
            <ChevronRight className="h-6 w-6" />
          </button>
        )}


        {/* Most-used shortcuts that are not already in the bottom bar */}
        <div className="stagger grid grid-cols-4 gap-2.5">
          {([
            status === 'APPROVED'
              ? { key: 'report', emoji: '📸', label: t('ra_report'), tone: 'from-brand-orange to-brand-ember', onClick: () => setPosting(true) }
              : { key: 'docs', emoji: '📄', label: t('nav_documents'), tone: 'from-sky-500 to-indigo-500', onClick: () => navigate('/driver/documents') },
            { key: 'road', emoji: '🚨', label: t('road_alerts'), tone: 'from-red-500 to-rose-600', onClick: () => navigate('/driver/alerts?tab=road'), n: feed?.alerts.length },
            status === 'APPROVED'
              ? { key: 'pay', emoji: '💰', label: t('my_account'), tone: 'from-emerald-500 to-teal-600', onClick: () => navigate('/driver/account') }
              : { key: 'places', emoji: '🍛', label: t('ra_tab_places'), tone: 'from-emerald-500 to-teal-600', onClick: () => navigate('/driver/alerts?tab=road&view=places') },
            status === 'APPROVED'
              ? { key: 'docs', emoji: '📄', label: t('nav_documents'), tone: 'from-sky-500 to-indigo-500', onClick: () => navigate('/driver/documents') }
              : { key: 'notes', emoji: '🔔', label: t('my_notifications'), tone: 'from-violet-500 to-purple-600', onClick: () => navigate('/driver/alerts?tab=notifications') },
          ] as { key: string; emoji: string; label: string; tone: string; onClick: () => void; n?: number }[]).map((q) => (
            <button key={q.key} onClick={q.onClick} className="pressable glass glass-edge relative flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 shadow-glass-sm">
              <span className={cn('grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br text-[22px] shadow-sm', q.tone)} aria-hidden>{q.emoji}</span>
              <span className="line-clamp-2 text-center text-[11.5px] font-bold leading-tight text-brand-navy">{q.label}</span>
              {!!q.n && <span className="absolute right-1.5 top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[11px] font-bold text-white">{q.n}</span>}
            </button>
          ))}
        </div>

        {/* Road alerts on the route of the current trip */}
        {feed && (
          <section>
            <SectionHead title={t('ra_on_route')} onMore={() => navigate('/driver/alerts?tab=road')} />
            {feed.alerts.length > 0
              ? <AlertRow list={feed.alerts} />
              : <Card className="flex items-center gap-3 py-3.5"><span className="text-[26px]" aria-hidden>🛣️</span><div className="min-w-0 flex-1"><p className="text-[14px] font-bold text-brand-navy">{t('ra_empty_route')}</p><RouteNote feed={feed} /></div></Card>}
          </section>
        )}

        {status === 'APPROVED' && (
          <Card>
            <p className="text-[15px] font-bold text-brand-navy">{t('current_route')}</p>
            <p className="mb-3 text-[13px] text-slate-500">{t('current_route_sub')}</p>
            <div className="flex flex-wrap gap-2">
              {ROUTE_TYPES.map(({ code, key }) => (
                <Chip key={code} selected={d.currentRoute === code} onClick={() => setRoute.mutate(d.currentRoute === code ? null : code)}>{t(key)}</Chip>
              ))}
            </div>
          </Card>
        )}

        {locationOk === false && (
          <Card className="flex items-center gap-3 bg-amber-50 shadow-none ring-1 ring-amber-200">
            <MapPin className="h-5 w-5 shrink-0 text-amber-600" />
            <p className="flex-1 text-[13.5px] text-amber-900">{t('location_off')}</p>
            <Btn size="sm" variant="dark" onClick={() => { sessionStorage.removeItem('rw-loc-sent'); void shareLocation(); }}>{t('turn_on')}</Btn>
          </Card>
        )}

        {status !== 'APPROVED' && <StatusCard status={status} doneCount={doneCount} total={required.length} />}

        {toFix.length > 0 && (
          <Card className="ring-1 ring-red-200">
            <p className="mb-2 flex items-center gap-2 text-[15px] font-bold text-red-600"><AlertTriangle className="h-5 w-5" /> {t('fix_title')}</p>
            <ul className="space-y-1.5">
              {toFix.map((doc) => (
                <li key={doc.id} className="text-[13.5px] text-slate-700">
                  <b>{t(`doc_${doc.documentType}` as never)}</b>{doc.rejectionReason ? `: ${doc.rejectionReason}` : ''}
                </li>
              ))}
            </ul>
            <Btn size="md" variant="dark" className="mt-3 w-full" onClick={() => navigate('/driver/documents')}>{t('reupload')}</Btn>
          </Card>
        )}

        {status !== 'APPROVED' && (
          <section className="overflow-hidden rounded-3xl glass glass-edge shadow-card">
            <div className="flex items-center justify-between px-4 pb-1 pt-4">
              <h2 className="text-[17px] font-bold text-brand-navy">{t('finish_profile')}</h2>
              <span className="text-[13px] font-semibold text-slate-500">{t('steps_done', { n: doneCount, t: required.length })}</span>
            </div>
            <div className="mx-4 mb-1 mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-gradient-to-r from-brand-orange to-brand-ember transition-all" style={{ width: `${(doneCount / required.length) * 100}%` }} />
            </div>
            <div className="divide-y divide-slate-100">
              {tasks.map((task) => {
                const Icon = TASK_ICON[task.id];
                return (
                  <ListRow
                    key={task.id}
                    icon={<Icon className="h-5 w-5" />}
                    tone={task.warn ? 'warn' : task.done ? 'done' : 'default'}
                    title={t(task.label)}
                    sub={!task.required ? t('optional') : task.progress ? `${task.progress[0]} / ${task.progress[1]}` : undefined}
                    onClick={() => goTask(task.id)}
                    right={task.done && !task.warn ? <CheckCircle2 className="h-6 w-6 text-emerald-500" /> : undefined}
                  />
                );
              })}
            </div>
          </section>
        )}

        {canSubmit && (
          <Btn onClick={() => submit.mutate()} loading={submit.isPending}><Send className="h-5 w-5" /> {t('send_for_verification')}</Btn>
        )}

        {feed && feed.places.length > 0 && (
          <section>
            <SectionHead title={t('ra_places_on_route')} onMore={() => navigate('/driver/alerts?tab=road&view=places')} />
            <AlertRow list={feed.places} />
          </section>
        )}

        <section className="overflow-hidden rounded-3xl glass glass-edge shadow-card">
          <div className="px-4 pb-1 pt-4">
            <h2 className="text-[17px] font-bold text-brand-navy">{t('more_work_title')}</h2>
            <p className="text-[13px] text-slate-500">{t('more_work_sub')}</p>
          </div>
          <div className="divide-y divide-slate-100">
            {extraTasks(d).map((task) => {
              const Icon = TASK_ICON[task.id];
              return (
                <ListRow key={task.id} icon={<Icon className="h-5 w-5" />} tone={task.done ? 'done' : 'default'} title={t(task.label)}
                  sub={task.id === 'routes' && task.done ? d.preferredRoutes.map((r) => t(`route_${r}` as never)).join(' · ') : task.id === 'employment' && task.done ? `${d.employments.length}` : undefined}
                  onClick={() => goTask(task.id)} right={task.done ? <CheckCircle2 className="h-6 w-6 text-emerald-500" /> : undefined} />
              );
            })}
          </div>
        </section>

        {d.vehicleTypes.length > 0 && (
          <Card>
            <p className="mb-2.5 text-[13px] font-semibold text-slate-500">{t('fleet_title')}</p>
            <div className="flex flex-wrap gap-2">
              {d.vehicleTypes.map((v) => (
                <span key={v} className="rounded-full bg-brand-navy/5 px-3 py-1.5 text-[13px] font-semibold text-brand-navy"><span aria-hidden>{vehicleEmoji(v)}</span> {t(vehicleKey(v))}</span>
              ))}
            </div>
          </Card>
        )}
      </div>
      <PostAlertSheet open={posting} onClose={() => setPosting(false)} />
    </div>
  );
};

const SectionHead = ({ title, onMore }: { title: string; onMore: () => void }) => {
  const t = useT();
  return (
    <div className="mb-2 flex items-center justify-between px-1">
      <h2 className="text-[16px] font-bold text-brand-navy">{title}</h2>
      <button onClick={onMore} className="pressable inline-flex items-center text-[13px] font-semibold text-brand-orange">{t('see_all')} <ChevronRight className="h-4 w-4" /></button>
    </div>
  );
};

/* Horizontal swipe row; data-noswipe keeps the tab swipe from taking over */
const AlertRow = ({ list }: { list: RoadAlert[] }) => (
  <div data-noswipe className="snap-row -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
    {list.slice(0, 8).map((a) => <div key={a.id} className="snap-start"><RoadAlertCard a={a} compact /></div>)}
  </div>
);

const StatusCard = ({ status, doneCount, total }: { status: string; doneCount: number; total: number }) => {
  const t = useT();
  const view = {
    PROFILE_INCOMPLETE: doneCount === total
      ? { icon: Send, tone: 'text-brand-orange bg-brand-orange/10', title: t('send_for_verification'), sub: t('steps_done', { n: doneCount, t: total }) }
      : { icon: Clock3, tone: 'text-amber-600 bg-amber-50', title: t('status_PROFILE_INCOMPLETE'), sub: t('steps_done', { n: doneCount, t: total }) },
    SUBMITTED: { icon: Clock3, tone: 'text-sky-600 bg-sky-50', title: t('sent_title'), sub: t('sent_sub') },
    UNDER_REVIEW: { icon: Clock3, tone: 'text-indigo-600 bg-indigo-50', title: t('status_UNDER_REVIEW'), sub: t('sent_sub') },
    APPROVED: { icon: BadgeCheck, tone: 'text-emerald-600 bg-emerald-50', title: t('approved_title'), sub: t('approved_sub') },
    RESUBMISSION_REQUIRED: { icon: AlertTriangle, tone: 'text-red-600 bg-red-50', title: t('status_RESUBMISSION_REQUIRED'), sub: t('fix_sub') },
    REJECTED: { icon: XCircle, tone: 'text-red-600 bg-red-50', title: t('status_REJECTED'), sub: t('rejected_sub') },
  }[status] ?? { icon: Clock3, tone: 'text-slate-600 bg-slate-50', title: status, sub: '' };
  const Icon = view.icon;
  return (
    <Card className="flex items-center gap-4 p-5">
      <span className={cn('grid h-14 w-14 shrink-0 place-items-center rounded-2xl', view.tone)}><Icon className="h-7 w-7" /></span>
      <div className="min-w-0">
        <p className="text-[17px] font-bold text-brand-navy">{view.title}</p>
        <p className="mt-0.5 text-[13.5px] leading-snug text-slate-500">{view.sub}</p>
      </div>
    </Card>
  );
};
