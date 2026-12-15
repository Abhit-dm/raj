/* v0.0.4: "Your journey with us" for fleet owners: level by completed trips, totals and a milestone timeline */
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { format } from 'date-fns';
import { ChevronRight, Lock } from 'lucide-react';
import { Btn, Card, Spinner, TopBar } from '../../components/app/ui';
import { useT, type TranslationKey } from '../../i18n';
import { fleetService, rupees } from '../../services/api';
import { cn } from '../../lib/utils';

export type Journey = {
  since: string; days: number;
  level: { key: LevelKey; next: LevelKey | null; tripsToNext: number; progress: number };
  totals: {
    vehicles: number; jobs: number; hires: number; bookings: number; trips: number; tripHours: number; drivers: number;
    ratingsGiven: number; avgStarsGiven: number | null; payments: number; paidPaise: number;
  };
  plan: { endsAt: string } | null;
  milestones: { key: string; at: string | null }[];
};
type LevelKey = 'STARTER' | 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM';

export const LEVEL_META: Record<LevelKey, { emoji: string; tone: string; ring: string }> = {
  STARTER: { emoji: '🌱', tone: 'from-slate-500 to-slate-700', ring: '#94a3b8' },
  BRONZE: { emoji: '🥉', tone: 'from-amber-600 to-orange-800', ring: '#d97706' },
  SILVER: { emoji: '🥈', tone: 'from-slate-400 to-slate-600', ring: '#cbd5e1' },
  GOLD: { emoji: '🥇', tone: 'from-amber-400 to-yellow-600', ring: '#facc15' },
  PLATINUM: { emoji: '💎', tone: 'from-cyan-400 to-indigo-600', ring: '#67e8f9' },
};

const MILESTONE_EMOJI: Record<string, string> = {
  JOINED: '👋', APPROVED: '✅', FIRST_VEHICLE: '🚛', SUBSCRIBED: '👑', FIRST_JOB: '📝',
  FIRST_BOOKING: '🤝', FIRST_TRIP: '🏁', TRIPS_10: '🔟', TRIPS_50: '🏆',
};

export const useJourney = () =>
  useQuery<Journey>({ queryKey: ['fleet-journey'], queryFn: () => fleetService.journey().then((r) => r.data.data), staleTime: 60_000 });

/* Progress ring around the level badge */
const Ring = ({ pct, color, size = 112, children }: { pct: number; color: string; size?: number; children: React.ReactNode }) => {
  const r = size / 2 - 7;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,.15)" strokeWidth={7} fill="none" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={7} fill="none" strokeLinecap="round"
          strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - pct / 100) }} transition={{ duration: 1.1, ease: 'easeOut' }} />
      </svg>
      {children}
    </div>
  );
};

/* Small card for the fleet home screen */
export const JourneyCard = ({ j, onClick }: { j: Journey; onClick: () => void }) => {
  const t = useT();
  const m = LEVEL_META[j.level.key];
  return (
    <button onClick={onClick} className={cn('pressable relative flex w-full items-center gap-4 overflow-hidden rounded-3xl bg-gradient-to-br p-4 text-left text-white shadow-card', m.tone)}>
      <span className="pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-white/10 blur-xl" />
      <Ring pct={j.level.progress} color="#fff" size={60}><span className="text-[26px]" aria-hidden>{m.emoji}</span></Ring>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-semibold uppercase tracking-wide text-white/70">{t('journey_title')}</span>
        <span className="block text-[17px] font-bold">{t(`level_${j.level.key}` as TranslationKey)}</span>
        <span className="block truncate text-[12.5px] text-white/80">
          {j.level.next ? t('journey_to_next', { n: j.level.tripsToNext, l: t(`level_${j.level.next}` as TranslationKey) }) : t('journey_top')}
        </span>
      </span>
      <ChevronRight className="h-5 w-5 opacity-70" />
    </button>
  );
};

export const FleetJourney = () => {
  const t = useT();
  const { data: j, isLoading, isError, refetch } = useJourney();
  if (isLoading) return <><TopBar title={t('journey_title')} /><Spinner className="flex-1" /></>;
  if (isError || !j) return <><TopBar title={t('journey_title')} /><div className="p-6"><Btn onClick={() => refetch()}>{t('retry')}</Btn></div></>;
  const m = LEVEL_META[j.level.key];
  const tiles: { emoji: string; value: string | number; key: TranslationKey }[] = [
    { emoji: '🏁', value: j.totals.trips, key: 'journey_trips' },
    { emoji: '⏱️', value: j.totals.tripHours, key: 'journey_hours' },
    { emoji: '🧑‍✈️', value: j.totals.drivers, key: 'journey_drivers' },
    { emoji: '🚛', value: j.totals.vehicles, key: 'journey_vehicles' },
    { emoji: '📝', value: j.totals.jobs, key: 'journey_jobs' },
    { emoji: '🤝', value: j.totals.hires, key: 'journey_hires' },
    { emoji: '⭐', value: j.totals.avgStarsGiven ?? '–', key: 'journey_stars' },
    { emoji: '💳', value: `₹${rupees(j.totals.paidPaise)}`, key: 'journey_paid' },
  ];
  const reached = j.milestones.filter((x) => x.at).length;

  return (
    <div className="pb-10">
      <TopBar title={t('journey_title')} />
      <div className="space-y-4 px-4 pt-2">
        {/* Level */}
        <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className={cn('relative overflow-hidden rounded-[28px] bg-gradient-to-br p-5 text-white shadow-glass-lg', m.tone)}>
          <span className="pointer-events-none absolute -left-10 -top-10 h-40 w-40 animate-blob rounded-full bg-white/10 blur-2xl" />
          <div className="relative flex items-center gap-4">
            <Ring pct={j.level.progress} color={m.ring}><span className="animate-float text-[46px]" aria-hidden>{m.emoji}</span></Ring>
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold uppercase tracking-wide text-white/70">{t('journey_level')}</p>
              <p className="font-display text-[26px] font-bold leading-tight">{t(`level_${j.level.key}` as TranslationKey)}</p>
              <p className="mt-1 text-[13px] text-white/85">
                {j.level.next ? t('journey_to_next', { n: j.level.tripsToNext, l: t(`level_${j.level.next}` as TranslationKey) }) : t('journey_top')}
              </p>
            </div>
          </div>
          <p className="relative mt-4 rounded-2xl bg-white/15 px-3 py-2 text-[13px] backdrop-blur">
            {t('journey_since', { d: format(new Date(j.since), 'd MMM yyyy'), n: j.days })}
          </p>
        </motion.section>

        {/* Totals */}
        <div className="stagger grid grid-cols-4 gap-2">
          {tiles.map((x) => (
            <div key={x.key} className="glass glass-edge flex flex-col items-center rounded-2xl px-1 py-3 text-center shadow-glass-sm">
              <span className="text-[20px]" aria-hidden>{x.emoji}</span>
              <span className="mt-0.5 max-w-full truncate text-[16px] font-bold text-brand-navy">{x.value}</span>
              <span className="line-clamp-2 text-[10.5px] font-semibold leading-tight text-slate-500">{t(x.key)}</span>
            </div>
          ))}
        </div>

        {/* Milestones */}
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[17px] font-bold text-brand-navy">{t('journey_milestones')}</h2>
            <span className="text-[13px] font-semibold text-slate-500">{reached} / {j.milestones.length}</span>
          </div>
          <ol className="relative">
            {j.milestones.map((x, i) => {
              const done = !!x.at;
              const last = i === j.milestones.length - 1;
              return (
                <motion.li key={x.key} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 * i }} className="relative flex gap-3 pb-4 last:pb-0">
                  {!last && <span className={cn('absolute left-[19px] top-10 h-[calc(100%-36px)] w-0.5 rounded', done && j.milestones[i + 1]?.at ? 'bg-emerald-300' : 'bg-slate-200')} />}
                  <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-[19px]', done ? 'bg-emerald-50 ring-2 ring-emerald-200' : 'bg-slate-100 grayscale')} aria-hidden>
                    {done ? MILESTONE_EMOJI[x.key] ?? '⭐' : <Lock className="h-4 w-4 text-slate-400" />}
                  </span>
                  <span className="min-w-0 flex-1 pt-0.5">
                    <span className={cn('block text-[14.5px] font-bold', done ? 'text-brand-navy' : 'text-slate-400')}>{t(`ms_${x.key}` as TranslationKey)}</span>
                    <span className="block text-[12.5px] text-slate-500">{x.at ? format(new Date(x.at), 'd MMM yyyy') : t('journey_not_yet')}</span>
                  </span>
                </motion.li>
              );
            })}
          </ol>
        </Card>
      </div>
    </div>
  );
};
