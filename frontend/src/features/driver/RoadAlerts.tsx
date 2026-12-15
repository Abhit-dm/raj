/* v0.0.4: road alerts shared between drivers.
   RTO checks, traffic jams, accidents, road work and closed roads disappear after 5 hours.
   Dhabas, safe parking, rest stops and mechanics stay for every driver who comes that way.
   Drivers see what is on the route of their current trip. */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { Camera, Clock3, MapPin, Navigation, Plus, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import { Btn, Card, Field, Sheet } from '../../components/app/ui';
import { PhotoPicker } from '../../components/app/PhotoPicker';
import { useToast } from '../../components/ui/Toast';
import { useT, type TranslationKey } from '../../i18n';
import { apiError, fileUrl, roadAlertService, type RoadAlert, type RoadAlertKind, type RoadFeed } from '../../services/api';
import { uploadDocument } from '../../services/cloudinary';
import { getPosition } from '../../lib/device';
import { openLink } from '../../lib/openLink';
import { cn } from '../../lib/utils';

export const ALERT_KINDS: { kind: RoadAlertKind; emoji: string; key: TranslationKey; tone: string; place: boolean }[] = [
  { kind: 'RTO_CHECK', emoji: '👮', key: 'ra_RTO_CHECK', tone: 'from-blue-500 to-indigo-600', place: false },
  { kind: 'TRAFFIC_JAM', emoji: '🚦', key: 'ra_TRAFFIC_JAM', tone: 'from-amber-400 to-orange-500', place: false },
  { kind: 'ACCIDENT', emoji: '💥', key: 'ra_ACCIDENT', tone: 'from-red-500 to-rose-600', place: false },
  { kind: 'ROAD_WORK', emoji: '🚧', key: 'ra_ROAD_WORK', tone: 'from-yellow-400 to-amber-500', place: false },
  { kind: 'ROAD_CLOSED', emoji: '⛔', key: 'ra_ROAD_CLOSED', tone: 'from-slate-600 to-slate-800', place: false },
  { kind: 'DHABA', emoji: '🍛', key: 'ra_DHABA', tone: 'from-orange-400 to-red-500', place: true },
  { kind: 'SAFE_PARKING', emoji: '🅿️', key: 'ra_SAFE_PARKING', tone: 'from-emerald-500 to-teal-600', place: true },
  { kind: 'REST_STOP', emoji: '🚻', key: 'ra_REST_STOP', tone: 'from-sky-500 to-cyan-600', place: true },
  { kind: 'MECHANIC', emoji: '🔧', key: 'ra_MECHANIC', tone: 'from-violet-500 to-purple-600', place: true },
];
export const kindMeta = (k: string) => ALERT_KINDS.find((x) => x.kind === k) ?? ALERT_KINDS[0];

export const useRoadFeed = () =>
  useQuery<RoadFeed>({ queryKey: ['road-feed'], queryFn: () => roadAlertService.feed().then((r) => r.data.data), refetchInterval: 60_000, staleTime: 30_000 });

const hoursLeft = (iso: string | null) => (iso ? Math.max(0, (new Date(iso).getTime() - Date.now()) / 3600e3) : null);

/* Why the list is empty or what it is based on */
export const RouteNote = ({ feed }: { feed: RoadFeed }) => {
  const t = useT();
  const key: TranslationKey = feed.mode === 'ROUTE' ? 'ra_mode_route' : feed.mode === 'HEADING' ? 'ra_mode_heading'
    : feed.mode === 'AROUND' ? 'ra_mode_around' : feed.reason === 'NO_LOCATION' ? 'ra_mode_no_location' : 'ra_mode_no_trip';
  return (
    <p className={cn('flex items-center gap-1.5 text-[13px]', feed.mode === 'NONE' ? 'text-amber-700' : 'text-slate-500')}>
      <Navigation className="h-3.5 w-3.5 shrink-0" /> {t(key)}
    </p>
  );
};

/* One alert or place */
export const RoadAlertCard = ({ a, compact }: { a: RoadAlert; compact?: boolean }) => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const m = kindMeta(a.kind);
  const left = hoursLeft(a.expiresAt);
  const refresh = () => qc.invalidateQueries({ queryKey: ['road-feed'] });
  const vote = useMutation({ mutationFn: (up: boolean) => roadAlertService.vote(a.id, up), onSuccess: refresh, onError: (e) => toast.error(apiError(e)) });
  const remove = useMutation({ mutationFn: () => roadAlertService.remove(a.id), onSuccess: () => { toast.success(t('ra_deleted')); void refresh(); }, onError: (e) => toast.error(apiError(e)) });
  const [big, setBig] = useState(false);

  return (
    <Card className={cn('overflow-hidden p-0', compact && 'w-[78vw] max-w-[320px]')}>
      <div className="relative">
        <button type="button" onClick={() => setBig(true)} className="block w-full" aria-label={t('ra_view_photo')}>
          <img src={fileUrl(a.photoUrl)} alt="" loading="lazy" className={cn('w-full object-cover', compact ? 'h-32' : 'h-40')} />
        </button>
        <span className={cn('absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r px-2.5 py-1 text-[12.5px] font-bold text-white shadow-lg', m.tone)}>
          <span aria-hidden>{m.emoji}</span> {t(m.key)}
        </span>
        {a.distanceKm != null && (
          <span className="glass-dark absolute right-3 top-3 rounded-full px-2.5 py-1 text-[12px] font-bold text-white">{t('ra_km_away', { km: a.distanceKm < 1 ? '<1' : Math.round(a.distanceKm) })}</span>
        )}
      </div>
      <div className="p-3.5">
        {a.title && <p className="text-[15.5px] font-bold text-brand-navy">{a.title}</p>}
        {a.note && <p className="mt-0.5 text-[14px] text-slate-600">{a.note}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12.5px] text-slate-500">
          <span>{a.mine ? t('ra_you') : a.postedBy} · {formatDistanceToNow(new Date(a.createdAt), { addSuffix: true })}</span>
          {left != null && <span className="inline-flex items-center gap-1 font-semibold text-amber-700"><Clock3 className="h-3.5 w-3.5" /> {t('ra_hours_left', { h: left < 1 ? '<1' : Math.ceil(left) })}</span>}
          {a.hidden && <span className="font-semibold text-red-600">{t('ra_hidden')}</span>}
        </p>
        <div className="mt-3 flex items-center gap-2">
          {a.mine ? (
            <>
              <span className="text-[13px] text-slate-500">👍 {a.upCount} · 👎 {a.downCount}</span>
              <button onClick={() => remove.mutate()} disabled={remove.isPending} className="pressable ml-auto inline-flex items-center gap-1 rounded-xl bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-600"><Trash2 className="h-4 w-4" /> {t('remove')}</button>
            </>
          ) : (
            <>
              <button onClick={() => vote.mutate(true)} disabled={vote.isPending}
                className={cn('pressable inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[13px] font-bold ring-1', a.myVote === true ? 'bg-emerald-500 text-white ring-emerald-500' : 'bg-emerald-50 text-emerald-700 ring-emerald-200')}>
                <ThumbsUp className="h-4 w-4" /> {a.isPlace ? t('ra_good') : t('ra_still_there')} {a.upCount > 0 && `· ${a.upCount}`}
              </button>
              <button onClick={() => vote.mutate(false)} disabled={vote.isPending}
                className={cn('pressable inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[13px] font-bold ring-1', a.myVote === false ? 'bg-slate-700 text-white ring-slate-700' : 'bg-slate-50 text-slate-600 ring-slate-200')}>
                <ThumbsDown className="h-4 w-4" /> {a.isPlace ? t('ra_not_good') : t('ra_gone')}
              </button>
              <button aria-label={t('ra_directions')} onClick={() => void openLink(`https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}`)}
                className="pressable grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600 ring-1 ring-sky-200"><MapPin className="h-4 w-4" /></button>
            </>
          )}
        </div>
      </div>
      <Sheet open={big} onClose={() => setBig(false)} title={a.title ?? t(m.key)}>
        <img src={fileUrl(a.photoUrl)} alt="" className="max-h-[70dvh] w-full rounded-2xl object-contain" />
      </Sheet>
    </Card>
  );
};

/* Report something: pick what it is, take a photo, and the phone's location is added */
export const PostAlertSheet = ({ open, onClose, initialKind }: { open: boolean; onClose: () => void; initialKind?: RoadAlertKind }) => {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [kind, setKind] = useState<RoadAlertKind | null>(initialKind ?? null);
  const [photo, setPhoto] = useState<{ url: string; preview: string } | null>(null);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<'photo' | 'send' | null>(null);
  const meta = kind ? kindMeta(kind) : null;

  const reset = () => { setKind(initialKind ?? null); setPhoto(null); setTitle(''); setNote(''); };
  const close = () => { reset(); onClose(); };

  const onFile = async (file: File) => {
    setBusy('photo');
    try {
      const up = await uploadDocument(file, 'ROAD_ALERT', 'road-alerts');
      setPhoto({ url: up.url, preview: URL.createObjectURL(file) });
    } catch (e) { toast.error(apiError(e, (e as Error).message || t('something_wrong'))); }
    finally { setBusy(null); }
  };

  const send = async () => {
    if (!kind || !photo) return;
    setBusy('send');
    try {
      const pos = await getPosition().catch(() => null);
      if (!pos) { toast.error(t('location_needed')); return; }
      await roadAlertService.create({ kind, lat: pos.lat, lng: pos.lng, photoUrl: photo.url, title: title.trim() || undefined, note: note.trim() || undefined });
      toast.success(meta?.place ? t('ra_place_saved') : t('ra_posted'));
      qc.invalidateQueries({ queryKey: ['road-feed'] });
      close();
    } catch (e) {
      const r = (e as { response?: { data?: { code?: string; alertId?: string } } })?.response?.data;
      if (r?.code === 'DUPLICATE' && r.alertId) {
        // Already reported here: count this driver's report as a confirmation instead
        await roadAlertService.vote(r.alertId, true).catch(() => null);
        qc.invalidateQueries({ queryKey: ['road-feed'] });
        toast.info(t('ra_duplicate'));
        close();
      } else toast.error(apiError(e));
    } finally { setBusy(null); }
  };

  return (
    <Sheet open={open} onClose={close} title={meta ? `${meta.emoji} ${t(meta.key)}` : t('ra_post_title')}>
      {!kind ? (
        <div className="space-y-4 pb-2">
          {([false, true] as const).map((place) => (
            <div key={String(place)}>
              <p className="mb-2 text-[13px] font-bold uppercase tracking-wide text-slate-500">{place ? t('ra_group_places') : t('ra_group_now')}</p>
              <div className="stagger grid grid-cols-3 gap-2.5">
                {ALERT_KINDS.filter((k) => k.place === place).map((k) => (
                  <button key={k.kind} onClick={() => setKind(k.kind)} className="pressable glass glass-edge flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 shadow-glass-sm">
                    <span className={cn('grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br text-[26px] shadow-md', k.tone)} aria-hidden>{k.emoji}</span>
                    <span className="text-center text-[12.5px] font-bold leading-tight text-brand-navy">{t(k.key)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <p className="text-[12.5px] text-slate-500">{t('ra_post_help')}</p>
        </div>
      ) : (
        <div className="space-y-3.5">
          <p className="rounded-2xl bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-800 ring-1 ring-amber-200">{meta?.place ? t('ra_place_info') : t('ra_temp_info')}</p>
          <button type="button" onClick={() => setPicking(true)} disabled={busy === 'photo'}
            className="pressable relative grid h-44 w-full place-items-center overflow-hidden rounded-3xl border-2 border-dashed border-brand-orange/40 bg-brand-sand/60">
            {photo ? <img src={photo.preview} alt="" className="absolute inset-0 h-full w-full object-cover" />
              : <span className="flex flex-col items-center gap-2 text-brand-orange"><Camera className={cn('h-9 w-9', busy === 'photo' && 'animate-pulse')} /><span className="text-[14px] font-bold">{busy === 'photo' ? t('loading') : t('ra_take_photo')}</span></span>}
          </button>
          {meta?.place && <Field label={t('ra_place_name')} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'DHABA' ? 'Sri Sai Dhaba' : ''} />}
          <Field label={`${t('ra_note')} (${t('optional')})`} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          <div className="grid grid-cols-3 gap-2.5 pt-1">
            <Btn variant="outline" size="md" className="w-full" onClick={() => { setKind(null); setPhoto(null); }}>{t('back')}</Btn>
            <Btn size="md" className="col-span-2 w-full" loading={busy === 'send'} disabled={!photo || (meta?.place && title.trim().length < 2)} onClick={() => void send()}>
              <MapPin className="h-4 w-4" /> {t('ra_share')}
            </Btn>
          </div>
        </div>
      )}
      <PhotoPicker open={picking} onClose={() => setPicking(false)} allowPdf={false} title={t('ra_take_photo')} onFile={(f) => void onFile(f)} />
    </Sheet>
  );
};

/* The road part of the Alerts tab */
export const RoadAlertsPanel = () => {
  const t = useT();
  const { data: feed, isLoading } = useRoadFeed();
  const [posting, setPosting] = useState(false);
  const [params] = useSearchParams();
  const asked = params.get('view');
  const [view, setView] = useState<'route' | 'places' | 'mine'>(asked === 'places' || asked === 'mine' ? asked : 'route');
  if (isLoading || !feed) return <div className="py-16 text-center text-slate-400">{t('loading')}</div>;
  const list = view === 'route' ? feed.alerts : view === 'places' ? feed.places : feed.mine;

  return (
    <div className="space-y-3 px-4 pb-24">
      <RouteNote feed={feed} />
      <div className="glass glass-edge flex rounded-2xl p-1 shadow-glass-sm">
        {([['route', 'ra_tab_route', feed.alerts.length], ['places', 'ra_tab_places', feed.places.length], ['mine', 'ra_tab_mine', feed.mine.length]] as const).map(([k, key, n]) => (
          <button key={k} onClick={() => setView(k)} className={cn('pressable flex-1 rounded-xl py-2 text-[13.5px] font-bold transition-colors', view === k ? 'bg-brand-navy text-white shadow' : 'text-slate-600')}>
            {t(key)}{n > 0 && <span className="ml-1 opacity-70">{n}</span>}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <Card className="py-8 text-center">
          <p className="text-[34px]" aria-hidden>{view === 'places' ? '🍛' : view === 'mine' ? '📸' : '🛣️'}</p>
          <p className="mt-2 text-[15px] font-bold text-brand-navy">{view === 'route' ? t('ra_empty_route') : view === 'places' ? t('ra_empty_places') : t('ra_empty_mine')}</p>
          <p className="mt-1 text-[13px] text-slate-500">{t('ra_empty_sub')}</p>
        </Card>
      ) : <div className="stagger space-y-3">{list.map((a) => <RoadAlertCard key={a.id} a={a} />)}</div>}

      {feed.canPost ? (
        <button onClick={() => setPosting(true)} aria-label={t('ra_post_title')}
          className="pressable shine fixed bottom-28 right-5 z-30 inline-flex h-14 animate-pulse-ring items-center gap-2 rounded-full bg-gradient-to-r from-brand-orange to-brand-ember px-5 font-bold text-white shadow-gold">
          <Plus className="h-5 w-5" strokeWidth={3} /> {t('ra_report')}
        </button>
      ) : <p className="text-center text-[12.5px] text-slate-500">{t('ra_approved_only')}</p>}
      <PostAlertSheet open={posting} onClose={() => setPosting(false)} />
    </div>
  );
};
