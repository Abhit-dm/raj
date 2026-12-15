/* v0.0.4: moderation of road alerts and places posted by drivers. Staff can hide a wrong or abusive post
   (with a reason, kept in the audit log) and show it again. */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { ChevronLeft, ChevronRight, Eye, EyeOff, MapPin, ThumbsDown, ThumbsUp } from 'lucide-react';
import { adminService } from '../../services/adminApi';
import { apiError, fileUrl, type RoadAlert } from '../../services/api';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../lib/utils';
import { adminBtn, adminInput } from './AdminPages';
import { Dialog, L } from './AdminTools';
import { ALERT_KINDS, kindMeta } from '../driver/RoadAlerts';
import { translate } from '../../i18n';

type Row = RoadAlert & { driver: { id: string; name: string; phone: string }; hiddenReason: string | null; hiddenAt: string | null };
type Page = { rows: Row[]; total: number; page: number; pages: number; counts: { live: number; places: number; hidden: number } };
type Status = 'live' | 'places' | 'hidden' | 'expired';

const kindLabel = (k: string) => translate('en', kindMeta(k).key);

export const AdminRoadAlertsPage = () => {
  const [status, setStatus] = useState<Status>('live');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const [hiding, setHiding] = useState<Row | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<Page>({
    queryKey: ['admin-road-alerts', status, kind, page],
    queryFn: () => adminService.getRoadAlerts({ status, ...(kind ? { kind } : {}), page }).then((r) => r.data.data),
    refetchInterval: 60_000,
  });
  const go = (s: Status) => { setStatus(s); setPage(1); };
  const unhide = async (r: Row) => {
    try { await adminService.setRoadAlertHidden(r.id, false); toast.success('Shown to drivers again'); qc.invalidateQueries({ queryKey: ['admin-road-alerts'] }); }
    catch (e) { toast.error(apiError(e)); }
  };
  const kinds = ALERT_KINDS.filter((k) => (status === 'places' ? k.place : status === 'live' || status === 'expired' ? !k.place : true));

  return (
    <div>
      <div className="mb-5">
        <h1 className="font-display text-[24px] font-bold text-brand-navy">Road alerts</h1>
        <p className="text-[14px] text-slate-500">What drivers report on the road. Alerts disappear 5 hours after posting; places (dhabas, parking) stay.</p>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {([['live', `Live now${data ? ` (${data.counts.live})` : ''}`], ['places', `Places${data ? ` (${data.counts.places})` : ''}`], ['hidden', `Hidden${data ? ` (${data.counts.hidden})` : ''}`], ['expired', 'Expired']] as const).map(([k, label]) => (
          <button key={k} onClick={() => go(k)} className={cn('rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1', status === k ? 'bg-brand-navy text-white ring-brand-navy' : 'bg-white text-slate-600 ring-slate-200')}>{label}</button>
        ))}
        <select value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} className={cn(adminInput, 'ml-auto h-9 w-auto')}>
          <option value="">All kinds</option>
          {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.emoji} {kindLabel(k.kind)}</option>)}
        </select>
      </div>

      {isLoading || !data ? <p className="text-slate-500">Loading…</p> : data.rows.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center text-slate-500 shadow-sm">Nothing here.</div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.rows.map((r) => {
            const m = kindMeta(r.kind);
            return (
              <div key={r.id} className={cn('overflow-hidden rounded-2xl bg-white shadow-sm', r.hidden && 'ring-2 ring-red-200')}>
                <button onClick={() => setPhoto(r.photoUrl)} className="block w-full"><img src={fileUrl(r.photoUrl)} alt="" loading="lazy" className="h-40 w-full object-cover" /></button>
                <div className="space-y-1.5 p-3.5">
                  <div className="flex items-center gap-2">
                    <span className={cn('rounded-full bg-gradient-to-r px-2.5 py-0.5 text-[12px] font-bold text-white', m.tone)}>{m.emoji} {kindLabel(r.kind)}</span>
                    <span className="ml-auto inline-flex items-center gap-2 text-[12.5px] text-slate-500"><ThumbsUp className="h-3.5 w-3.5" />{r.upCount}<ThumbsDown className="h-3.5 w-3.5" />{r.downCount}</span>
                  </div>
                  {r.title && <p className="font-semibold text-brand-navy">{r.title}</p>}
                  {r.note && <p className="text-[13.5px] text-slate-600">{r.note}</p>}
                  <p className="text-[12.5px] text-slate-500">
                    By {r.driver.name} · {r.driver.phone} · {formatDistanceToNow(new Date(r.createdAt), { addSuffix: true })}
                    {r.expiresAt && <> · {new Date(r.expiresAt) > new Date() ? 'ends' : 'ended'} {format(new Date(r.expiresAt), 'h:mm a, d MMM')}</>}
                  </p>
                  {r.hiddenReason && <p className="rounded-lg bg-red-50 px-2 py-1 text-[12.5px] text-red-700">{r.hiddenReason}</p>}
                  <div className="flex gap-2 pt-1">
                    <a href={`https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}`} target="_blank" rel="noreferrer" className={cn(adminBtn, 'h-9 flex-1 bg-slate-100 px-3 text-slate-700')}><MapPin className="h-4 w-4" /> Map</a>
                    {r.hidden
                      ? <button onClick={() => void unhide(r)} className={cn(adminBtn, 'h-9 flex-1 bg-emerald-600 px-3 text-white')}><Eye className="h-4 w-4" /> Show</button>
                      : <button onClick={() => setHiding(r)} className={cn(adminBtn, 'h-9 flex-1 bg-red-50 px-3 text-red-600')}><EyeOff className="h-4 w-4" /> Hide</button>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {data && data.pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-[14px]">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg p-2 hover:bg-white disabled:opacity-30" aria-label="Previous"><ChevronLeft className="h-5 w-5" /></button>
          <span>Page {data.page} of {data.pages}</span>
          <button disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)} className="rounded-lg p-2 hover:bg-white disabled:opacity-30" aria-label="Next"><ChevronRight className="h-5 w-5" /></button>
        </div>
      )}
      {hiding && <HideDialog row={hiding} onClose={() => setHiding(null)} />}
      {photo && (
        <button className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" onClick={() => setPhoto(null)} aria-label="Close photo">
          <img src={fileUrl(photo)} alt="" className="max-h-full max-w-full rounded-xl" />
        </button>
      )}
    </div>
  );
};

const HideDialog = ({ row, onClose }: { row: Row; onClose: () => void }) => {
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await adminService.setRoadAlertHidden(row.id, true, reason.trim());
      toast.success('Hidden from drivers');
      qc.invalidateQueries({ queryKey: ['admin-road-alerts'] });
      qc.invalidateQueries({ queryKey: ['admin-stats'] });
      onClose();
    } catch (e) { toast.error(apiError(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Hide this ${row.isPlace ? 'place' : 'alert'}?`} onClose={onClose} footer={<>
      <button onClick={onClose} className={cn(adminBtn, 'bg-slate-100 text-slate-700')}>Cancel</button>
      <button onClick={save} disabled={busy || reason.trim().length < 3} className={cn(adminBtn, 'bg-red-600 text-white')}>{busy ? 'Hiding…' : 'Hide'}</button>
    </>}>
      <p className="text-[14px] text-slate-600">Drivers will stop seeing it. You can show it again later.</p>
      <L label="Reason (kept in the audit log)"><input value={reason} onChange={(e) => setReason(e.target.value)} className={adminInput} placeholder="e.g. Wrong photo, fake report" /></L>
    </Dialog>
  );
};
