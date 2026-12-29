import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BadgeCheck, Bell, ChevronRight, Clock3, Crown, MapPin, Plus, Send, Trash2, Truck, Users } from 'lucide-react';
import { format } from 'date-fns';
import { ModeSwitch, useUnreadCount } from '../app/AppLayout';
import { Btn, Card, EmptyState, Sheet, Spinner, StatusPill } from '../../components/app/ui';
import { SteeringWheel } from '../../components/app/Brand';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { fleetService, apiError, fileUrl } from '../../services/api';
import { shareLocationThrottled } from '../../lib/device';
import { useAuthStore } from '../../store/authStore';
import { vehicleEmoji, vehicleKey } from '../../config/vehicles';
import { BookingStatusPill, ENGAGED } from '../driver/DriverTrips';
import type { OwnerBooking } from './FleetTrips';
import { JourneyCard, useJourney } from './FleetJourney';
import { cn } from '../../lib/utils';
import { useOverview } from '../manage/ManagePages';
import { inr } from '../manage/shared';

export type FleetVehicle = {
  id: string; vehicleType: string; registrationNumber: string; manufacturer: string; model: string;
  manufacturingYear?: number | null; capacity?: string | null; photos: string[]; rcUrl?: string | null; verificationStatus: string;
};
export type FleetOwner = {
  id: string; firstName: string; lastName: string; mobileNumber: string; companyName?: string | null; city?: string | null;
  verificationStatus: string; rejectionReason?: string | null; latitude?: number | null; longitude?: number | null; vehicles: FleetVehicle[];
  subscription: { active: boolean; endsAt: string | null };
};

export const useFleet = () =>
  useQuery<FleetOwner>({ queryKey: ['fleet-me'], queryFn: () => fleetService.getMe().then((r) => r.data.data), staleTime: 30_000 });

export const FleetHome = () => {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const setProfile = useAuthStore((s) => s.setProfile);
  const role = useAuthStore((s) => s.user?.role);
  const { data: unread = 0 } = useUnreadCount();
  const { data: f, isLoading } = useFleet();
  const [removing, setRemoving] = useState<FleetVehicle | null>(null);
  // Same queries as the Trips and Jobs tabs, so the data is shared and stays fresh
  const { data: trips = [] } = useQuery<OwnerBooking[]>({ queryKey: ['fleet-trips'], queryFn: () => fleetService.bookings().then((r) => r.data.data), refetchInterval: 30_000 });
  const { data: jobs = [] } = useQuery<{ id: string; title: string; pendingApplicants: number }[]>({ queryKey: ['fleet-jobs'], queryFn: () => fleetService.myJobs().then((r) => r.data.data) });
  const { data: journey } = useJourney();
  const { data: ov } = useOverview();

  useEffect(() => {
    shareLocationThrottled((lat, lng) => fleetService.updateLocation(lat, lng)).catch(() => {});
  }, []);

  const submit = useMutation({
    mutationFn: () => fleetService.submit(),
    onSuccess: (res) => {
      if (role === 'FLEET_OWNER') setProfile({ verificationStatus: res.data.data.verificationStatus });
      qc.invalidateQueries({ queryKey: ['fleet-me'] });
      toast.success(t('sent_title'), t('sent_sub'));
    },
    onError: (e) => toast.error(apiError(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => fleetService.deleteVehicle(id),
    onSuccess: () => { setRemoving(null); qc.invalidateQueries({ queryKey: ['fleet-me'] }); },
    onError: (e) => toast.error(apiError(e)),
  });

  if (isLoading || !f) return <Spinner className="flex-1" />;
  const status = f.verificationStatus;
  const canSubmit = f.vehicles.length > 0 && (status === 'PROFILE_INCOMPLETE' || status === 'RESUBMISSION_REQUIRED' || status === 'REJECTED');
  const active = trips.filter((b) => ENGAGED.includes(b.status));
  const requests = trips.filter((b) => b.status === 'REQUESTED');
  const applicants = jobs.reduce((n, j) => n + j.pendingApplicants, 0);
  const jobWithApplicants = jobs.find((j) => j.pendingApplicants > 0);

  return (
    <div className="pb-6">
      <header className="relative overflow-hidden rounded-b-[32px] bg-gradient-to-br from-brand-navy via-brand-deep to-brand-ink px-5 pb-16 text-white" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 18px)' }}>
        <SteeringWheel className="pointer-events-none absolute -right-10 -top-6 h-48 w-48 opacity-[0.07]" rim="#fff" />
        <p className="text-[14px] text-white/60">{t('hello')} 👋</p>
        <h1 className="truncate font-display text-[24px] font-bold">{f.firstName}</h1>
        <p className="mt-0.5 text-[13px] text-white/60">{f.companyName || t('fleet_hello_sub')}</p>
        <ModeSwitch className="mt-2" />
        <button onClick={() => navigate('/fleet/alerts')} aria-label={t('notifications')} className="pressable absolute right-4 grid h-11 w-11 place-items-center rounded-full bg-white/10" style={{ top: 'calc(env(safe-area-inset-top) + 16px)' }}>
          <Bell className="h-5 w-5" />
          {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-500 px-1 text-[10.5px] font-bold">{unread > 9 ? '9+' : unread}</span>}
        </button>
      </header>

      <div className="relative z-10 -mt-10 space-y-4 px-4">
        {/* Running trips first: these need the owner's attention most often */}
        {active.map((b) => (
          <button key={b.id} onClick={() => navigate(`/fleet/trips/${b.id}`)} className={cn('pressable flex w-full items-center gap-3 rounded-3xl glass-strong glass-edge p-4 text-left shadow-card', b.status === 'REPORTED' && 'ring-2 ring-brand-orange')}>
            {b.driver.photoUrl ? <img src={fileUrl(b.driver.photoUrl)} alt="" className="h-12 w-12 shrink-0 rounded-2xl object-cover" />
              : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-navy text-[18px] font-bold text-white">{b.driver.name.charAt(0)}</span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15.5px] font-bold text-brand-navy">{b.driver.name}</span>
              <span className="block truncate text-[13px] text-slate-500">{b.job?.title ?? b.pickupLocation}</span>
            </span>
            <BookingStatusPill status={b.status} />
          </button>
        ))}

        {/* My business: bills to approve, what is owed to drivers and this month's spend */}
        <section className="rounded-3xl glass-strong glass-edge p-3 shadow-card">
          <button onClick={() => navigate('/fleet/manage')} className="pressable mb-2 flex w-full items-center gap-2 px-1 text-left">
            <span className="text-[18px]" aria-hidden>📒</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15.5px] font-bold text-brand-navy">{t('manage_title')}</span>
              <span className="block truncate text-[12px] text-slate-500">{t('manage_sub')}</span>
            </span>
            <ChevronRight className="h-5 w-5 text-slate-400" />
          </button>
          <div className="grid grid-cols-3 gap-2">
            {[
              { key: 'bills', label: t('m_bills_to_approve'), value: String(ov?.pendingBills ?? 0), to: '/fleet/manage/bills', hot: (ov?.pendingBills ?? 0) > 0 },
              { key: 'ledger', label: t('m_ledger'), value: inr(ov?.owedPaise ?? 0), to: '/fleet/manage/drivers', hot: false },
              { key: 'month', label: t('m_this_month'), value: inr(ov?.monthSpentPaise ?? 0), to: '/fleet/manage', hot: false },
            ].map((x) => (
              <button key={x.key} onClick={() => navigate(x.to)} className={cn('pressable rounded-2xl bg-white/70 p-2.5 text-left', x.hot && 'ring-2 ring-brand-orange')}>
                <span className="block truncate text-[16px] font-bold text-brand-navy">{x.value}</span>
                <span className="line-clamp-2 block text-[11px] font-semibold leading-tight text-slate-500">{x.label}</span>
              </button>
            ))}
          </div>
          {!!ov?.papers.length && (
            <button onClick={() => navigate(`/fleet/manage/vehicles/${ov.papers[0].vehicleId}`)} className="pressable mt-2 flex w-full items-center gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-left text-[12.5px] font-semibold text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t('m_papers_due')}: {ov.papers.length} · {ov.papers[0].registrationNumber}</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </section>

        {/* Find drivers: the main action, like a ride-hailing home screen */}
        <button onClick={() => navigate('/fleet/drivers')} className="pressable shine relative flex w-full items-center gap-4 overflow-hidden rounded-3xl bg-gradient-to-r from-brand-orange to-brand-ember p-5 text-left text-white shadow-gold">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/20"><MapPin className="h-7 w-7" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[18px] font-bold">{t('find_drivers')}</span>
            <span className="block text-[13.5px] text-white/85">{t('find_drivers_sub')}</span>
          </span>
          <ChevronRight className="h-6 w-6" />
        </button>

        <div className="stagger grid grid-cols-4 gap-2.5">
          {[
            { key: 'job', emoji: '📝', label: t('post_job'), tone: 'from-sky-500 to-indigo-500', to: '/fleet/jobs/new' },
            { key: 'vehicle', emoji: '🚛', label: t('add_vehicle'), tone: 'from-emerald-500 to-teal-600', to: '/fleet/vehicles/new' },
            { key: 'plan', emoji: '👑', label: t('subscription'), tone: 'from-amber-400 to-orange-500', to: '/fleet/subscription' },
            { key: 'journey', emoji: '🏆', label: t('journey_title'), tone: 'from-violet-500 to-purple-600', to: '/fleet/journey' },
          ].map((q) => (
            <button key={q.key} onClick={() => navigate(q.to)} className="pressable glass glass-edge flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 shadow-glass-sm">
              <span className={cn('grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br text-[22px] shadow-sm', q.tone)} aria-hidden>{q.emoji}</span>
              <span className="line-clamp-2 text-center text-[11.5px] font-bold leading-tight text-brand-navy">{q.label}</span>
            </button>
          ))}
        </div>

        {/* Waiting on the owner: booking requests sent and job applicants to review */}
        {(requests.length > 0 || applicants > 0) && (
          <div className="grid grid-cols-2 gap-2.5">
            {requests.length > 0 && (
              <button onClick={() => navigate('/fleet/trips')} className="pressable glass glass-edge flex items-center gap-2.5 rounded-2xl p-3 text-left shadow-glass-sm">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-100 text-sky-600"><Clock3 className="h-5 w-5" /></span>
                <span className="min-w-0"><span className="block text-[18px] font-bold leading-none text-brand-navy">{requests.length}</span><span className="block truncate text-[12px] text-slate-500">{t('trips_requests')}</span></span>
              </button>
            )}
            {applicants > 0 && (
              <button onClick={() => navigate(jobWithApplicants ? `/fleet/jobs/${jobWithApplicants.id}` : '/fleet/jobs')} className="pressable glass glass-edge flex items-center gap-2.5 rounded-2xl p-3 text-left shadow-glass-sm ring-1 ring-brand-orange/40">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-100 text-brand-orange"><Users className="h-5 w-5" /></span>
                <span className="min-w-0"><span className="block text-[18px] font-bold leading-none text-brand-navy">{applicants}</span><span className="block truncate text-[12px] text-slate-500">{t('applicants')}</span></span>
              </button>
            )}
          </div>
        )}

        <FleetStatus status={status} reason={f.rejectionReason} />

        {journey && <JourneyCard j={journey} onClick={() => navigate('/fleet/journey')} />}

        <button onClick={() => navigate('/fleet/subscription')} className={cn('pressable flex w-full items-center gap-3 rounded-3xl p-4 text-left shadow-card', f.subscription.active ? 'glass glass-edge' : 'bg-brand-navy text-white')}>
          <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-2xl', f.subscription.active ? 'bg-emerald-50 text-emerald-600' : 'bg-white/10 text-orange-300')}><Crown className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className={cn('block text-[15px] font-bold', f.subscription.active ? 'text-brand-navy' : 'text-white')}>{t('sub_title')}</span>
            <span className={cn('block text-[13px]', f.subscription.active ? 'text-emerald-700' : 'text-white/70')}>
              {f.subscription.active && f.subscription.endsAt ? t('sub_active', { d: format(new Date(f.subscription.endsAt), 'd MMM yyyy') }) : t('sub_sub')}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 opacity-60" />
        </button>


        <section>
          <div className="mb-3 flex items-center justify-between px-1">
            <div>
              <h2 className="text-[18px] font-bold text-brand-navy">{t('my_fleet')}</h2>
              <p className="text-[13px] text-slate-500">{t('vehicles_count', { n: f.vehicles.length })}</p>
            </div>
            <Btn size="md" variant="dark" onClick={() => navigate('/fleet/vehicles/new')}><Plus className="h-4 w-4" /> {t('add_vehicle')}</Btn>
          </div>

          {f.vehicles.length === 0 ? (
            <Card>
              <EmptyState icon={<Truck className="h-9 w-9" />} title={t('no_vehicles')} sub={t('no_vehicles_sub')}
                action={<Btn size="md" onClick={() => navigate('/fleet/vehicles/new')}><Plus className="h-4 w-4" /> {t('add_vehicle')}</Btn>} />
            </Card>
          ) : (
            <div className="space-y-3">
              {f.vehicles.map((v) => (
                <div key={v.id} className="overflow-hidden rounded-3xl glass glass-edge shadow-card">
                  <div className="flex snap-x gap-1 overflow-x-auto no-scrollbar">
                    {v.photos.map((p) => (
                      <img key={p} src={fileUrl(p)} alt="" className="h-40 w-full shrink-0 snap-center object-cover" style={{ width: v.photos.length > 1 ? '85%' : '100%' }} />
                    ))}
                  </div>
                  <div className="flex items-center gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-[16px] font-bold text-brand-navy">{v.registrationNumber}</p>
                      <p className="truncate text-[13px] text-slate-500">
                        {vehicleEmoji(v.vehicleType)} {t(vehicleKey(v.vehicleType))} · {v.manufacturer} {v.model}{v.manufacturingYear ? ` · ${v.manufacturingYear}` : ''}{v.capacity ? ` · ${v.capacity}` : ''}
                      </p>
                    </div>
                    <StatusPill status={v.verificationStatus} label={t(`doc_status_${v.verificationStatus}` as TranslationKey)} />
                    <button aria-label={t('remove')} onClick={() => setRemoving(v)} className="pressable grid h-9 w-9 place-items-center rounded-full bg-red-50 text-red-500">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {canSubmit && <Btn onClick={() => submit.mutate()} loading={submit.isPending}><Send className="h-5 w-5" /> {t('fleet_send')}</Btn>}
      </div>

      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={t('delete_confirm')}>
        <p className="mb-5 text-[15px] text-slate-600">{removing?.registrationNumber} · {removing?.manufacturer} {removing?.model}</p>
        <div className="grid grid-cols-2 gap-3">
          <Btn variant="outline" onClick={() => setRemoving(null)}>{t('cancel')}</Btn>
          <Btn variant="danger" loading={remove.isPending} onClick={() => removing && remove.mutate(removing.id)}>{t('remove')}</Btn>
        </div>
      </Sheet>
    </div>
  );
};

const FleetStatus = ({ status, reason }: { status: string; reason?: string | null }) => {
  const t = useT();
  if (status === 'PROFILE_INCOMPLETE') return null;
  const view = {
    SUBMITTED: { icon: Clock3, tone: 'bg-sky-50 text-sky-600', title: t('sent_title'), sub: t('sent_sub') },
    UNDER_REVIEW: { icon: Clock3, tone: 'bg-indigo-50 text-indigo-600', title: t('status_UNDER_REVIEW'), sub: t('sent_sub') },
    APPROVED: { icon: BadgeCheck, tone: 'bg-emerald-50 text-emerald-600', title: t('status_APPROVED'), sub: t('fleet_hello_sub') },
    RESUBMISSION_REQUIRED: { icon: AlertTriangle, tone: 'bg-red-50 text-red-600', title: t('status_RESUBMISSION_REQUIRED'), sub: reason ?? '' },
    REJECTED: { icon: AlertTriangle, tone: 'bg-red-50 text-red-600', title: t('status_REJECTED'), sub: reason ?? t('rejected_sub') },
  }[status];
  if (!view) return null;
  const Icon = view.icon;
  return (
    <Card className="flex items-center gap-4">
      <span className={cn('grid h-12 w-12 shrink-0 place-items-center rounded-2xl', view.tone)}><Icon className="h-6 w-6" /></span>
      <div className="min-w-0">
        <p className="text-[16px] font-bold text-brand-navy">{view.title}</p>
        <p className="text-[13px] leading-snug text-slate-500">{view.sub}</p>
      </div>
    </Card>
  );
};
