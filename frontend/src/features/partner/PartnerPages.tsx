/* v0.0.4: the affiliate (partner) app. Partners join only through a link from the super admin, then share
   their referral code; everyone who signs up with it shows in their downline. */
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { BadgeCheck, Copy, Crown, Handshake, House, MapPin, MessageCircle, Phone, Route, Share2, ShieldX, UserRound, Users } from 'lucide-react';
import { AppShell, Btn, Card, Chip, EmptyState, ScreenTitle, Spinner, StatusPill, TopBar } from '../../components/app/ui';
import { useToast } from '../../components/ui/Toast';
import { SteeringWheel } from '../../components/app/Brand';
import { useT, type TranslationKey } from '../../i18n';
import { authService, partnerService } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { openLink } from '../../lib/openLink';
import { cn } from '../../lib/utils';
import { AppFrame, type NavItem } from '../app/AppLayout';
import { useSignupDraft } from '../auth/SignupFlow';

type Row = {
  id: string; role: string; joinedAt: string; phone: string | null; status: string; name: string; place: string | null;
  driver: { online: boolean; lastSeenAt: string | null; onTrip: boolean; tripsDone: number; drivingNow: string | null } | null;
  fleet: { subscribed: boolean; subscribedUntil: string | null } | null;
};
type Summary = { total: number; drivers: number; fleetOwners: number; approved: number; subscribed: number; onTrip: number; thisMonth: number };
type Me = { id: string; code: string; fullName: string; city: string | null; isActive: boolean; createdAt: string; link: string; summary: Summary; recent: Row[] };

const NAV: NavItem[] = [
  { to: '/partner', icon: House, label: 'nav_home', end: true },
  { to: '/partner/downline', icon: Users, label: 'partner_downline' },
  { to: '/partner/profile', icon: UserRound, label: 'nav_profile' },
];

export const PartnerLayout = () => {
  const { isAuthenticated, user } = useAuthStore();
  if (!isAuthenticated || !user) return <Navigate to="/login" replace />;
  if (user.role !== 'AFFILIATE') return <Navigate to="/" replace />;
  // Partners have no in-app notifications, so no unread badge
  return <AppFrame items={NAV} id="partner" unreadBadge={false} />;
};

const usePartner = () => useQuery<Me>({ queryKey: ['partner-me'], queryFn: () => partnerService.me().then((r) => r.data.data), refetchInterval: 60_000 });

/* Share the code: the phone's share menu where there is one, otherwise WhatsApp */
const useShare = () => {
  const t = useT();
  const toast = useToast();
  return async (me: Me) => {
    const text = t('partner_share_text', { code: me.code, link: me.link });
    if (navigator.share) { try { await navigator.share({ text }); return; } catch { /* cancelled */ } }
    await openLink(`https://wa.me/?text=${encodeURIComponent(text)}`).catch(() => toast.error(t('something_wrong')));
  };
};

const copy = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};

const STAT_TONE = ['from-orange-500 to-brand-ember', 'from-sky-500 to-indigo-500', 'from-emerald-500 to-teal-500', 'from-amber-400 to-orange-500'];

export const PartnerHome = () => {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const share = useShare();
  const { data: me, isLoading } = usePartner();
  if (isLoading || !me) return <Spinner />;
  const s = me.summary;
  const stats: { key: TranslationKey; value: number }[] = [
    { key: 'partner_total', value: s.total }, { key: 'partner_approved', value: s.approved },
    { key: 'partner_subscribed', value: s.subscribed }, { key: 'partner_on_trip', value: s.onTrip },
  ];

  return (
    <div className="pb-4">
      <header className="relative overflow-hidden rounded-b-[32px] bg-gradient-to-br from-brand-navy via-brand-deep to-brand-ink px-5 pb-20 text-white" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 22px)' }}>
        <SteeringWheel className="pointer-events-none absolute -right-10 -top-6 h-44 w-44 animate-float opacity-[0.08]" rim="#fff" />
        <p className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-orange-300"><Handshake className="h-4 w-4" /> {t('partner_label')}</p>
        <h1 className="mt-1 font-display text-[24px] font-bold">{t('partner_hello', { name: me.fullName.split(' ')[0] })}</h1>
        <p className="text-[14px] text-white/70">{t('partner_since', { date: format(new Date(me.createdAt), 'd MMM yyyy') })}</p>
      </header>

      <div className="-mt-16 space-y-4 px-4">
        {!me.isActive && (
          <Card className="flex gap-3 ring-1 ring-red-200"><ShieldX className="h-6 w-6 shrink-0 text-red-500" /><p className="text-[14px] font-semibold text-red-700">{t('partner_disabled')}</p></Card>
        )}
        {/* The code, big enough to read out over the phone */}
        <div className="glass-strong animate-pop rounded-[28px] p-5 text-center shadow-glass-lg ring-1 ring-white/70">
          <p className="text-[13px] font-semibold text-slate-500">{t('partner_your_code')}</p>
          <p className="mt-1 select-all font-display text-[34px] font-extrabold tracking-[0.12em] text-brand-navy">{me.code}</p>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <Btn size="md" variant="outline" className="w-full" onClick={async () => { if (await copy(me.link)) toast.success(t('copied')); }}><Copy className="h-4 w-4" /> {t('copy_link')}</Btn>
            <Btn size="md" className="w-full" onClick={() => void share(me)}><Share2 className="h-4 w-4" /> {t('share')}</Btn>
          </div>
          <p className="mt-3 text-[12.5px] text-slate-500">{t('partner_code_help')}</p>
        </div>

        <div className="stagger grid grid-cols-2 gap-3">
          {stats.map((x, i) => (
            <button key={x.key} onClick={() => navigate('/partner/downline')} className="pressable relative overflow-hidden rounded-3xl p-4 text-left text-white shadow-glass-sm">
              <span className={cn('absolute inset-0 bg-gradient-to-br', STAT_TONE[i])} />
              <span className="relative block text-[30px] font-extrabold leading-none">{x.value}</span>
              <span className="relative mt-1 block text-[13px] font-semibold text-white/85">{t(x.key)}</span>
            </button>
          ))}
        </div>
        <p className="text-center text-[13px] text-slate-500">{t('partner_split', { d: s.drivers, f: s.fleetOwners, m: s.thisMonth })}</p>

        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-[17px] font-bold text-brand-navy">{t('partner_recent')}</h2>
            {s.total > 0 && <button onClick={() => navigate('/partner/downline')} className="text-[14px] font-semibold text-brand-orange">{t('see_all')}</button>}
          </div>
          {me.recent.length === 0
            ? <Card><EmptyState icon={<Users className="h-9 w-9" />} title={t('partner_empty')} sub={t('partner_empty_sub')} /></Card>
            : <div className="stagger space-y-2.5">{me.recent.map((r) => <DownlineCard key={r.id} r={r} />)}</div>}
        </section>
      </div>
    </div>
  );
};

/* Where someone is, in words the partner can act on */
const stageOf = (r: Row): { key: TranslationKey; tone: string } => {
  if (r.status === 'DEACTIVATED') return { key: 'stage_deactivated', tone: 'REJECTED' };
  if (r.driver?.onTrip) return { key: 'stage_on_trip', tone: 'APPROVED' };
  if (r.fleet?.subscribed) return { key: 'stage_subscribed', tone: 'APPROVED' };
  if (r.status === 'APPROVED') return { key: 'stage_approved', tone: 'APPROVED' };
  if (r.status === 'REJECTED' || r.status === 'RESUBMISSION_REQUIRED') return { key: 'stage_needs_fix', tone: 'REJECTED' };
  if (r.status === 'SUBMITTED' || r.status === 'UNDER_REVIEW') return { key: 'stage_in_review', tone: 'SUBMITTED' };
  return { key: 'stage_incomplete', tone: 'PROFILE_INCOMPLETE' };
};
const needsFollowUp = (r: Row) => ['PROFILE_INCOMPLETE', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(r.status);

const DownlineCard = ({ r }: { r: Row }) => {
  const t = useT();
  const stage = stageOf(r);
  return (
    <Card className="flex items-center gap-3">
      <span className={cn('relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-[24px]', r.driver ? 'bg-orange-50' : 'bg-sky-50')} aria-hidden>
        {r.driver ? '🧑‍✈️' : '🏢'}
        {r.driver?.online && <span className="absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full bg-emerald-500 ring-2 ring-white" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-bold text-brand-navy">{r.name}</p>
        <p className="truncate text-[12.5px] text-slate-500">
          {r.driver ? t('role_driver') : t('role_fleet')}{r.place ? ` · ${r.place}` : ''} · {formatDistanceToNow(new Date(r.joinedAt), { addSuffix: true })}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <StatusPill status={stage.tone} label={t(stage.key)} />
          {r.driver && r.driver.tripsDone > 0 && <span className="text-[12px] font-semibold text-slate-500">{t('trips_done_n', { n: r.driver.tripsDone })}</span>}
          {r.driver?.drivingNow && !r.driver.onTrip && <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-sky-600"><Route className="h-3.5 w-3.5" /> {t('driving_now')}</span>}
        </div>
      </div>
      {r.phone && (
        <a href={`tel:${r.phone}`} aria-label={t('call')} className="pressable grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-600"><Phone className="h-5 w-5" /></a>
      )}
    </Card>
  );
};

type Filter = 'all' | 'drivers' | 'fleet' | 'follow';

export const PartnerDownline = () => {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('all');
  const { data, isLoading } = useQuery<{ summary: Summary; downline: Row[] }>({
    queryKey: ['partner-downline'], queryFn: () => partnerService.downline().then((r) => r.data.data), refetchInterval: 60_000,
  });
  const rows = useMemo(() => (data?.downline ?? []).filter((r) =>
    filter === 'all' ? true : filter === 'drivers' ? !!r.driver : filter === 'fleet' ? !!r.fleet : needsFollowUp(r)), [data, filter]);
  const filters: { key: Filter; label: TranslationKey; icon?: string }[] = [
    { key: 'all', label: 'all' }, { key: 'drivers', label: 'role_driver', icon: '🧑‍✈️' },
    { key: 'fleet', label: 'role_fleet', icon: '🏢' }, { key: 'follow', label: 'partner_follow_up', icon: '📞' },
  ];
  return (
    <div className="pb-4">
      <ScreenTitle title={t('partner_downline')} sub={data ? t('partner_split', { d: data.summary.drivers, f: data.summary.fleetOwners, m: data.summary.thisMonth }) : undefined} className="pt-6" />
      <div className="snap-row px-4 pb-3" data-noswipe>
        {filters.map((f) => <Chip key={f.key} selected={filter === f.key} onClick={() => setFilter(f.key)} icon={f.icon ? <span aria-hidden>{f.icon}</span> : undefined}>{t(f.label)}</Chip>)}
      </div>
      {isLoading ? <Spinner /> : rows.length === 0
        ? <EmptyState icon={<Users className="h-9 w-9" />} title={t('partner_empty')} sub={t('partner_empty_sub')} />
        : <div className="stagger space-y-2.5 px-4">{rows.map((r) => <DownlineCard key={r.id} r={r} />)}</div>}
    </div>
  );
};

/* /partner/join/:token: the link the super admin sends a new partner */
export const PartnerJoin = () => {
  const t = useT();
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const draft = useSignupDraft();
  const { data, isLoading, error } = useQuery({
    queryKey: ['invite', token], retry: false,
    queryFn: () => authService.checkInvite(token).then((r) => r.data.data as { name: string | null; phoneHint: string | null; expiresAt: string }),
  });
  useEffect(() => { if (user?.role === 'AFFILIATE') navigate('/partner', { replace: true }); }, [user, navigate]);
  const message = (error as { response?: { data?: { error?: string } } } | null)?.response?.data?.error;

  return (
    <AppShell>
      <TopBar onBack={() => navigate('/', { replace: true })} />
      {isLoading ? <Spinner /> : !data ? (
        <EmptyState icon={<ShieldX className="h-9 w-9" />} title={t('invite_invalid')} sub={message ?? t('invite_invalid_sub')} />
      ) : (
        <div className="flex flex-1 flex-col px-5 pb-8">
          <div className="mt-4 grid h-20 w-20 animate-pop place-items-center rounded-3xl bg-gradient-to-br from-brand-orange to-brand-ember text-white shadow-gold"><Handshake className="h-10 w-10" /></div>
          <h1 className="mt-5 font-display text-[26px] font-bold leading-tight text-brand-navy">{t('invite_title')}</h1>
          <p className="mt-2 text-[15px] text-slate-600">{data.name ? t('invite_for', { name: data.name }) : t('invite_sub')}</p>
          <ul className="stagger mt-5 space-y-3">
            {(['invite_point_1', 'invite_point_2', 'invite_point_3'] as const).map((k, i) => (
              <li key={k} className="glass glass-edge flex items-center gap-3 rounded-2xl p-3.5 text-[14.5px] font-medium text-brand-navy shadow-glass-sm">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-orange/10 text-brand-orange">{[<MessageCircle key="a" className="h-5 w-5" />, <MapPin key="b" className="h-5 w-5" />, <BadgeCheck key="c" className="h-5 w-5" />][i]}</span>
                {t(k)}
              </li>
            ))}
          </ul>
          {data.phoneHint && <p className="mt-4 text-[13px] text-slate-500">{t('invite_phone', { phone: data.phoneHint })}</p>}
          <p className="mt-1 text-[13px] text-slate-400">{t('invite_expires', { date: format(new Date(data.expiresAt), 'd MMM yyyy') })}</p>
          <div className="mt-auto pt-8">
            <Btn onClick={() => { draft.reset(); draft.set({ role: 'AFFILIATE', inviteToken: token }); navigate('/signup/language'); }}>
              <Crown className="h-5 w-5" /> {t('invite_accept')}
            </Btn>
          </div>
        </div>
      )}
    </AppShell>
  );
};
