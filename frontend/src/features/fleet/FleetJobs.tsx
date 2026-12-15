/* Fleet owner jobs: list of posts, post a job (needs the subscription), and applicants (hiring is free) */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, BriefcaseBusiness, Plus } from 'lucide-react';
import { BottomAction, Btn, Chip, EmptyState, Field, ScreenTitle, Spinner, StatusPill, TopBar } from '../../components/app/ui';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { fleetService, apiError, fileUrl, needsSubscription } from '../../services/api';
import { ROUTE_TYPES, VEHICLE_TYPES, routeKey } from '../../config/vehicles';
import { cn } from '../../lib/utils';
import { JobCard, type Job } from '../driver/DriverJobs';
import { PaywallSheet, useSubscription } from './SubscriptionPage';
import { CallButton, Stars } from './FleetBooking';

type MyJob = Job & { pendingApplicants: number; hired: number };

export const FleetJobs = () => {
  const t = useT();
  const navigate = useNavigate();
  const [paywall, setPaywall] = useState(false);
  const { data: sub } = useSubscription();
  const { data = [], isLoading } = useQuery<MyJob[]>({ queryKey: ['fleet-jobs'], queryFn: () => fleetService.myJobs().then((r) => r.data.data) });

  const post = () => (sub?.active ? navigate('/fleet/jobs/new') : setPaywall(true));

  return (
    <div className="pb-6" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className="flex items-end justify-between pr-4">
        <ScreenTitle title={t('my_jobs')} />
        <Btn size="md" variant="dark" onClick={post}><Plus className="h-4 w-4" /> {t('post_job')}</Btn>
      </div>
      <div className="space-y-3 px-4">
        {isLoading ? <Spinner /> : data.length === 0 ? (
          <EmptyState icon={<BriefcaseBusiness className="h-9 w-9" />} title={t('no_jobs_posted')} action={<Btn size="md" onClick={post}><Plus className="h-4 w-4" /> {t('post_job')}</Btn>} />
        ) : data.map((job) => (
          <JobCard key={job.id} job={job} onClick={() => navigate(`/fleet/jobs/${job.id}`)}
            right={
              <div className="flex flex-col items-end gap-1.5">
                <StatusPill status={job.status === 'OPEN' ? 'APPROVED' : 'EXPIRED'} label={t(`job_status_${job.status}` as TranslationKey)} />
                {job.pendingApplicants > 0 && <span className="rounded-full bg-brand-orange px-2 py-0.5 text-[11.5px] font-bold text-white">{t('applicants_count', { n: job.pendingApplicants })}</span>}
                {job.hired > 0 && <span className="text-[11.5px] font-semibold text-emerald-600">{t('hired_count', { n: job.hired })}</span>}
              </div>
            } />
        ))}
      </div>
      <PaywallSheet open={paywall} onClose={() => setPaywall(false)} />
    </div>
  );
};

const PAY_TYPES = ['PER_TRIP', 'PER_DAY', 'PER_MONTH'] as const;

export const FleetJobForm = () => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ title: '', vehicleType: '', routeType: '', fromLocation: '', toLocation: '', startDate: today, durationDays: '', payAmount: '', payType: 'PER_TRIP', driversNeeded: '1', description: '' });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));

  const errors = {
    title: f.title.trim().length < 4 ? t('required') : '',
    vehicleType: !f.vehicleType ? t('required') : '',
    routeType: !f.routeType ? t('required') : '',
    fromLocation: f.fromLocation.trim().length < 2 ? t('required') : '',
    toLocation: f.routeType && f.routeType !== 'LOCAL' && !f.toLocation.trim() ? t('required') : '',
    startDate: !f.startDate || f.startDate < today ? t('required') : '',
    payAmount: !(Number(f.payAmount) >= 100) ? t('required') : '',
    driversNeeded: !(Number(f.driversNeeded) >= 1 && Number(f.driversNeeded) <= 100) ? t('something_wrong') : '',
    durationDays: f.durationDays && !(Number(f.durationDays) >= 1 && Number(f.durationDays) <= 365) ? t('something_wrong') : '',
  };

  const submit = async () => {
    setTouched(true);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    try {
      await fleetService.postJob({
        ...f, payAmount: Number(f.payAmount), driversNeeded: Number(f.driversNeeded),
        durationDays: f.durationDays ? Number(f.durationDays) : undefined, toLocation: f.toLocation || undefined, description: f.description || undefined,
      });
      qc.invalidateQueries({ queryKey: ['fleet-jobs'] });
      toast.success(t('saved'));
      navigate('/fleet/jobs', { replace: true });
    } catch (e) {
      if (needsSubscription(e)) setPaywall(true);
      else toast.error(apiError(e, t('something_wrong')));
    } finally {
      setBusy(false);
    }
  };

  const err = (k: keyof typeof errors) => (touched ? errors[k] : '');

  return (
    <>
      <TopBar />
      <ScreenTitle title={t('post_job')} className="pt-1" />
      <div className="space-y-4 px-5 pb-4">
        <Field label={t('job_title')} placeholder="Hyderabad → Pune, 25T load" value={f.title} onChange={(e) => set('title', e.target.value)} error={err('title')} maxLength={80} />
        <div>
          <p className="mb-2 text-[13px] font-semibold text-slate-600">{t('vehicle_type')}</p>
          <div className="flex flex-wrap gap-2">{VEHICLE_TYPES.map(({ code, key, emoji }) => <Chip key={code} selected={f.vehicleType === code} onClick={() => set('vehicleType', code)} icon={<span className="text-[17px] leading-none" aria-hidden>{emoji}</span>}>{t(key)}</Chip>)}</div>
          {err('vehicleType') && <p className="mt-1.5 text-[13px] text-red-500">{err('vehicleType')}</p>}
        </div>
        <div>
          <p className="mb-2 text-[13px] font-semibold text-slate-600">{t('route_type')}</p>
          <div className="flex flex-wrap gap-2">{ROUTE_TYPES.map(({ code, key }) => <Chip key={code} selected={f.routeType === code} onClick={() => set('routeType', code)}>{t(key)}</Chip>)}</div>
          {err('routeType') && <p className="mt-1.5 text-[13px] text-red-500">{err('routeType')}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('from_location')} value={f.fromLocation} onChange={(e) => set('fromLocation', e.target.value)} error={err('fromLocation')} />
          <Field label={t('to_location')} value={f.toLocation} onChange={(e) => set('toLocation', e.target.value)} error={err('toLocation')} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('start_date')} type="date" min={today} value={f.startDate} onChange={(e) => set('startDate', e.target.value)} error={err('startDate')} />
          <Field label={t('duration_days')} inputMode="numeric" value={f.durationDays} onChange={(e) => set('durationDays', e.target.value.replace(/\D/g, ''))} error={err('durationDays')} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pay_amount')} lead="₹" inputMode="numeric" value={f.payAmount} onChange={(e) => set('payAmount', e.target.value.replace(/\D/g, ''))} error={err('payAmount')} />
          <Field label={t('drivers_needed')} inputMode="numeric" value={f.driversNeeded} onChange={(e) => set('driversNeeded', e.target.value.replace(/\D/g, ''))} error={err('driversNeeded')} />
        </div>
        <div>
          <p className="mb-2 text-[13px] font-semibold text-slate-600">{t('pay_type')}</p>
          <div className="grid grid-cols-3 rounded-2xl bg-slate-200/70 p-1">
            {PAY_TYPES.map((p) => (
              <button key={p} onClick={() => set('payType', p)} className={cn('rounded-xl py-2.5 text-[13.5px] font-bold', f.payType === p ? 'bg-white text-brand-navy shadow-sm' : 'text-slate-500')}>{t(`pay_${p}` as TranslationKey)}</button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-[13px] font-semibold text-slate-600">{t('description')}</label>
          <textarea rows={3} value={f.description} onChange={(e) => set('description', e.target.value.slice(0, 1000))} className="w-full rounded-2xl border-2 border-slate-200 bg-white p-3 text-[15px] text-brand-navy outline-none focus:border-brand-orange" />
        </div>
      </div>
      <BottomAction><Btn loading={busy} onClick={submit}>{t('post_job')}</Btn></BottomAction>
      <PaywallSheet open={paywall} onClose={() => setPaywall(false)} />
    </>
  );
};

type Applicant = {
  id: string; status: string; note?: string | null; appliedAt: string;
  driver: { id: string; name: string; photoUrl?: string | null; verified: boolean; ratingAvg: number; ratingCount: number; experienceYears: number | null; vehicleTypes: string[]; preferredRoutes: string[]; phone: string };
};

export const FleetJobApplicants = () => {
  const { id = '' } = useParams();
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [paywall, setPaywall] = useState(false);
  const { data, isLoading } = useQuery<{ job: Job; subscribed: boolean; applicants: Applicant[] }>({
    queryKey: ['job-applicants', id],
    queryFn: () => fleetService.applicants(id).then((r) => r.data.data),
  });
  const decide = useMutation({
    mutationFn: ({ appId, decision }: { appId: string; decision: 'ACCEPT' | 'REJECT' }) => fleetService.decideApplicant(appId, decision),
    onSuccess: (res, v) => {
      qc.invalidateQueries({ queryKey: ['job-applicants', id] });
      qc.invalidateQueries({ queryKey: ['fleet-jobs'] });
      qc.invalidateQueries({ queryKey: ['fleet-trips'] });
      if (v.decision === 'ACCEPT' && res.data.data.bookingId) navigate(`/fleet/trips/${res.data.data.bookingId}`);
    },
    onError: (e) => toast.error(apiError(e)),
  });
  const toggle = useMutation({
    mutationFn: (status: 'OPEN' | 'CLOSED') => fleetService.setJobStatus(id, status),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['job-applicants', id] }); qc.invalidateQueries({ queryKey: ['fleet-jobs'] }); },
    onError: (e) => (needsSubscription(e) ? setPaywall(true) : toast.error(apiError(e))),
  });

  if (isLoading || !data) return <><TopBar /><Spinner /></>;
  const { job, applicants, subscribed } = data;

  return (
    <>
      <TopBar right={<Btn size="sm" variant="outline" loading={toggle.isPending} onClick={() => toggle.mutate(job.status === 'OPEN' ? 'CLOSED' : 'OPEN')}>{job.status === 'OPEN' ? t('close_job') : t('reopen_job')}</Btn>} />
      <div className="space-y-4 px-4 pb-8">
        <JobCard job={job} right={<StatusPill status={job.status === 'OPEN' ? 'APPROVED' : 'EXPIRED'} label={t(`job_status_${job.status}` as TranslationKey)} />} />
        <p className="px-1 text-[17px] font-bold text-brand-navy">{t('applicants')} ({applicants.length})</p>
        {applicants.length === 0 ? <EmptyState icon={<BriefcaseBusiness className="h-9 w-9" />} title={t('no_applicants')} /> : applicants.map((a) => (
          <div key={a.id} className="rounded-3xl glass glass-edge p-4 shadow-card">
            <button onClick={() => navigate(`/fleet/drivers/${a.driver.id}`)} className="flex w-full items-center gap-3 text-left">
              {a.driver.photoUrl ? <img src={fileUrl(a.driver.photoUrl)} alt="" className="h-14 w-14 rounded-2xl object-cover" />
                : <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-navy text-[20px] font-bold text-white">{a.driver.name.charAt(0)}</span>}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-[16px] font-bold text-brand-navy">{a.driver.name}{a.driver.verified && <BadgeCheck className="h-4 w-4 text-brand-orange" />}</span>
                <Stars avg={a.driver.ratingAvg} count={a.driver.ratingCount} />
                <span className="block text-[12.5px] text-slate-500">{a.driver.experienceYears != null ? t('years_exp', { n: a.driver.experienceYears }) : ''}{a.driver.preferredRoutes.length ? ` · ${a.driver.preferredRoutes.map((r) => t(routeKey(r))).join(', ')}` : ''}</span>
              </span>
            </button>
            {a.note && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-[13.5px] text-slate-600">“{a.note}”</p>}
            <div className="mt-3 flex items-center gap-2">
              <CallButton phone={a.driver.phone} masked={!subscribed} onLocked={() => setPaywall(true)} />
              <span className="flex-1" />
              {a.status === 'APPLIED' ? (
                <>
                  <Btn size="md" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ appId: a.id, decision: 'REJECT' })}>{t('reject')}</Btn>
                  <Btn size="md" disabled={decide.isPending || job.status !== 'OPEN'} onClick={() => decide.mutate({ appId: a.id, decision: 'ACCEPT' })}>{t('hire')}</Btn>
                </>
              ) : (
                <StatusPill status={a.status === 'ACCEPTED' ? 'APPROVED' : 'REJECTED'} label={t(`app_status_${a.status}` as TranslationKey)} />
              )}
            </div>
          </div>
        ))}
      </div>
      <PaywallSheet open={paywall} onClose={() => setPaywall(false)} />
    </>
  );
};
