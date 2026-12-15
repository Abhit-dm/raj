import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { BadgeCheck, BriefcaseBusiness, CalendarDays, MapPin, Users } from 'lucide-react';
import { Btn, Chip, EmptyState, ScreenTitle, Sheet, Spinner, StatusPill } from '../../components/app/ui';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { driverService, apiError } from '../../services/api';
import { ROUTE_TYPES, VEHICLE_TYPES, routeKey, vehicleKey } from '../../config/vehicles';
import { cn } from '../../lib/utils';
import { useDriver } from './useDriver';

export type Job = {
  id: string; title: string; vehicleType: string; routeType: string; fromLocation: string; toLocation?: string | null;
  startDate: string; durationDays?: number | null; payAmount: number; payType: 'PER_TRIP' | 'PER_DAY' | 'PER_MONTH';
  driversNeeded: number; description?: string | null; status: 'OPEN' | 'CLOSED'; createdAt: string;
  ownerName?: string; ownerCity?: string | null; ownerVerified?: boolean; myApplication?: string | null;
};
type Application = { id: string; status: string; appliedAt: string; job: Job };

export const payLabel = (t: ReturnType<typeof useT>, j: Pick<Job, 'payAmount' | 'payType'>) =>
  t(`job_pay_${j.payType}` as TranslationKey, { a: j.payAmount.toLocaleString('en-IN') });

export const JobCard = ({ job, onClick, right }: { job: Job; onClick?: () => void; right?: React.ReactNode }) => {
  const t = useT();
  const Icon = VEHICLE_TYPES.find((v) => v.code === job.vehicleType)?.icon ?? BriefcaseBusiness;
  return (
    <div onClick={onClick} className={cn('rounded-3xl glass glass-edge p-4 shadow-card', onClick && 'pressable cursor-pointer')}>
      <div className="flex items-start gap-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-orange/10 text-brand-orange"><Icon className="h-6 w-6" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-bold leading-snug text-brand-navy">{job.title}</p>
          {job.ownerName && (
            <p className="mt-0.5 flex items-center gap-1 text-[13px] text-slate-500">
              {job.ownerName}{job.ownerCity ? ` · ${job.ownerCity}` : ''}
              {job.ownerVerified && <BadgeCheck className="h-4 w-4 text-brand-orange" />}
            </p>
          )}
        </div>
        {right}
      </div>
      <p className="mt-3 text-[18px] font-extrabold text-emerald-700">{payLabel(t, job)}</p>
      <div className="mt-2 space-y-1 text-[13px] text-slate-600">
        <p className="flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0 text-slate-400" />{job.fromLocation}{job.toLocation ? ` → ${job.toLocation}` : ''}</p>
        <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4 shrink-0 text-slate-400" />{t('job_starts', { d: format(new Date(job.startDate), 'd MMM') })}{job.durationDays ? ` · ${t('job_days', { n: job.durationDays })}` : ''}</p>
        {job.driversNeeded > 1 && <p className="flex items-center gap-2"><Users className="h-4 w-4 shrink-0 text-slate-400" />{t('job_drivers_needed', { n: job.driversNeeded })}</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className="rounded-full bg-brand-navy/5 px-2.5 py-1 text-[12px] font-semibold text-brand-navy">{t(vehicleKey(job.vehicleType))}</span>
        <span className="rounded-full bg-brand-navy/5 px-2.5 py-1 text-[12px] font-semibold text-brand-navy">{t(routeKey(job.routeType))}</span>
      </div>
    </div>
  );
};

export const DriverJobs = () => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useDriver();
  const [tab, setTab] = useState<'open' | 'applied'>('open');
  const [vehicleType, setVehicleType] = useState('');
  const [routeType, setRouteType] = useState('');
  const [applying, setApplying] = useState<Job | null>(null);
  const [note, setNote] = useState('');

  const jobs = useQuery<Job[]>({
    queryKey: ['open-jobs', vehicleType, routeType],
    queryFn: () => driverService.openJobs({ vehicleType: vehicleType || undefined, routeType: routeType || undefined }).then((r) => r.data.data),
    enabled: tab === 'open',
  });
  const apps = useQuery<Application[]>({
    queryKey: ['my-applications'],
    queryFn: () => driverService.myApplications().then((r) => r.data.data),
    enabled: tab === 'applied',
  });

  const refresh = () => { qc.invalidateQueries({ queryKey: ['open-jobs'] }); qc.invalidateQueries({ queryKey: ['my-applications'] }); };
  const apply = useMutation({
    mutationFn: ({ id, n }: { id: string; n: string }) => driverService.apply(id, n || undefined),
    onSuccess: () => { toast.success(t('job_applied')); setApplying(null); setNote(''); refresh(); },
    onError: (e) => toast.error(apiError(e)),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => driverService.withdraw(id),
    onSuccess: refresh,
    onError: (e) => toast.error(apiError(e)),
  });

  const verified = me?.verificationStatus === 'APPROVED';

  return (
    <div className="pb-6" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <ScreenTitle title={t('nav_jobs')} />
      <div className="mx-4 mb-3 grid grid-cols-2 rounded-2xl bg-slate-200/70 p-1">
        {(['open', 'applied'] as const).map((k) => (
          <button key={k} onClick={() => setTab(k)} className={cn('rounded-xl py-2.5 text-[14px] font-bold transition-colors', tab === k ? 'bg-white text-brand-navy shadow-sm' : 'text-slate-500')}>
            {k === 'open' ? t('jobs_open') : t('jobs_applied')}
          </button>
        ))}
      </div>

      {tab === 'open' && (
        <>
          {!verified && me && (
            <button onClick={() => navigate('/driver')} className="mx-4 mb-3 block w-[calc(100%-2rem)] rounded-2xl bg-amber-50 px-4 py-3 text-left text-[13.5px] font-semibold text-amber-900 ring-1 ring-amber-200">{t('verify_first')}</button>
          )}
          <div className="flex gap-2 overflow-x-auto px-4 pb-2 no-scrollbar">
            <Chip selected={!routeType} onClick={() => setRouteType('')}>{t('all_vehicles')}</Chip>
            {ROUTE_TYPES.map(({ code, key }) => <Chip key={code} selected={routeType === code} onClick={() => setRouteType(routeType === code ? '' : code)}>{t(key)}</Chip>)}
          </div>
          <div className="flex gap-2 overflow-x-auto px-4 pb-3 no-scrollbar">
            {VEHICLE_TYPES.map(({ code, key, emoji }) => <Chip key={code} selected={vehicleType === code} onClick={() => setVehicleType(vehicleType === code ? '' : code)} icon={<span className="text-[17px] leading-none" aria-hidden>{emoji}</span>}>{t(key)}</Chip>)}
          </div>
          <div className="space-y-3 px-4">
            {jobs.isLoading ? <Spinner /> : !jobs.data?.length ? (
              <EmptyState icon={<BriefcaseBusiness className="h-9 w-9" />} title={t('job_no_open')} />
            ) : jobs.data.map((job) => (
              <div key={job.id}>
                <JobCard job={job} />
                <div className="-mt-3 rounded-b-3xl glass px-4 pb-4 pt-1 shadow-card">
                  {job.myApplication && job.myApplication !== 'WITHDRAWN' ? (
                    <div className="flex items-center justify-between">
                      <StatusPill status={job.myApplication === 'ACCEPTED' ? 'APPROVED' : job.myApplication === 'REJECTED' ? 'REJECTED' : 'SUBMITTED'} label={t(`app_status_${job.myApplication}` as TranslationKey)} />
                      {job.myApplication === 'APPLIED' && <Btn size="sm" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate(job.id)}>{t('job_withdraw')}</Btn>}
                    </div>
                  ) : (
                    <Btn size="md" className="w-full" disabled={!verified} onClick={() => setApplying(job)}>{t('job_apply')}</Btn>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'applied' && (
        <div className="space-y-3 px-4">
          {apps.isLoading ? <Spinner /> : !apps.data?.length ? (
            <EmptyState icon={<BriefcaseBusiness className="h-9 w-9" />} title={t('job_no_applied')} />
          ) : apps.data.map((a) => (
            <JobCard key={a.id} job={a.job}
              right={<StatusPill status={a.status === 'ACCEPTED' ? 'APPROVED' : a.status === 'REJECTED' ? 'REJECTED' : 'SUBMITTED'} label={t(`app_status_${a.status}` as TranslationKey)} />} />
          ))}
        </div>
      )}

      <Sheet open={!!applying} onClose={() => setApplying(null)} title={applying?.title}>
        <label className="mb-1.5 block text-[13px] font-semibold text-slate-600">{t('job_note')}</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} rows={3}
          className="w-full rounded-2xl border-2 border-slate-200 p-3 text-[15px] text-brand-navy outline-none focus:border-brand-orange" />
        <Btn className="mt-4" loading={apply.isPending} onClick={() => applying && apply.mutate({ id: applying.id, n: note })}>{t('job_apply')}</Btn>
      </Sheet>
    </div>
  );
};
