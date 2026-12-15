/* v0.0.4: affiliates. The super admin creates single-use invite links; only someone who opens one can become an
   affiliate. Each affiliate's downline (everyone who signed up with their code) is tracked here. */
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { ArrowLeft, Ban, Copy, Handshake, Link2, Plus, Power } from 'lucide-react';
import { adminService } from '../../services/adminApi';
import { apiError } from '../../services/api';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../lib/utils';
import { AdminStatus, adminBtn, adminInput } from './AdminPages';
import { Dialog, L } from './AdminTools';

type AffiliateRow = { id: string; code: string; fullName: string; city: string | null; phone: string | null; userId: string; isActive: boolean; createdAt: string; referrals: number; approved: number };
type Invite = {
  id: string; name: string | null; phone: string | null; createdAt: string; expiresAt: string; usedAt: string | null;
  status: 'OPEN' | 'USED' | 'EXPIRED' | 'REVOKED'; link: string | null; affiliate: { id: string; fullName: string; code: string } | null;
};
type DownRow = {
  id: string; role: string; joinedAt: string; phone: string | null; status: string; name: string; place: string | null;
  driver: { online: boolean; lastSeenAt: string | null; onTrip: boolean; tripsDone: number; drivingNow: string | null } | null;
  fleet: { subscribed: boolean; subscribedUntil: string | null } | null;
};
type Summary = { total: number; drivers: number; fleetOwners: number; approved: number; subscribed: number; onTrip: number; thisMonth: number };

const INVITE_TONE: Record<Invite['status'], string> = {
  OPEN: 'bg-emerald-50 text-emerald-700', USED: 'bg-sky-50 text-sky-700', EXPIRED: 'bg-slate-100 text-slate-500', REVOKED: 'bg-red-50 text-red-600',
};

const useCopy = () => {
  const toast = useToast();
  return async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success('Link copied'); } catch { toast.error('Copy failed. Select the link and copy it.'); }
  };
};

export const AdminAffiliatesPage = () => {
  const toast = useToast();
  const qc = useQueryClient();
  const copy = useCopy();
  const [tab, setTab] = useState<'affiliates' | 'invites'>('affiliates');
  const [inviting, setInviting] = useState(false);
  const { data: list = [], isLoading } = useQuery<AffiliateRow[]>({ queryKey: ['admin-affiliates'], queryFn: () => adminService.getAffiliates().then((r) => r.data.data) });
  const { data: invites = [] } = useQuery<Invite[]>({ queryKey: ['admin-invites'], queryFn: () => adminService.getInvites().then((r) => r.data.data) });
  const openInvites = invites.filter((i) => i.status === 'OPEN').length;

  const revoke = async (id: string) => {
    try { await adminService.revokeInvite(id); toast.success('Invite cancelled'); qc.invalidateQueries({ queryKey: ['admin-invites'] }); }
    catch (e) { toast.error(apiError(e)); }
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[24px] font-bold text-brand-navy">Affiliates</h1>
          <p className="text-[14px] text-slate-500">Partners who bring drivers and fleet owners. They can join only through an invite link you create.</p>
        </div>
        <button onClick={() => setInviting(true)} className={cn(adminBtn, 'bg-brand-orange text-white shadow-gold')}><Link2 className="h-4 w-4" /> New invite link</button>
      </div>

      <div className="mb-4 flex gap-2">
        {([['affiliates', `Affiliates (${list.length})`], ['invites', `Invite links${openInvites ? ` (${openInvites} open)` : ''}`]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={cn('rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1', tab === k ? 'bg-brand-navy text-white ring-brand-navy' : 'bg-white text-slate-600 ring-slate-200')}>{label}</button>
        ))}
      </div>

      {tab === 'affiliates' ? (
        isLoading ? <p className="text-slate-500">Loading…</p> : list.length === 0 ? (
          <div className="rounded-2xl bg-white p-10 text-center shadow-sm">
            <Handshake className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 font-semibold text-brand-navy">No affiliates yet</p>
            <p className="text-[14px] text-slate-500">Create an invite link and send it to your first partner.</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
            <table className="w-full text-left text-[14px]">
              <thead className="bg-slate-50 text-[12px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3">Affiliate</th><th className="px-4 py-3">Code</th><th className="px-4 py-3">Signed up</th><th className="hidden px-4 py-3 md:table-cell">Approved</th><th className="hidden px-4 py-3 md:table-cell">Joined</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((a) => (
                  <tr key={a.id} className={cn('hover:bg-slate-50', !a.isActive && 'opacity-50')}>
                    <td className="px-4 py-3">
                      <Link to={`/admin/affiliates/${a.id}`} className="font-semibold text-brand-navy hover:text-brand-orange">{a.fullName}</Link>
                      {!a.isActive && <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-600">Disabled</span>}
                      <p className="text-[12.5px] text-slate-500">{[a.phone, a.city].filter(Boolean).join(' · ')}</p>
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-brand-navy">{a.code}</td>
                    <td className="px-4 py-3 font-semibold">{a.referrals}</td>
                    <td className="hidden px-4 py-3 md:table-cell">{a.approved}</td>
                    <td className="hidden px-4 py-3 text-slate-500 md:table-cell">{format(new Date(a.createdAt), 'd MMM yyyy')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          {invites.length === 0 && <div className="rounded-2xl bg-white p-10 text-center text-slate-500 shadow-sm">No invite links yet.</div>}
          {invites.map((i) => (
            <div key={i.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-white p-4 shadow-sm">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-brand-navy">{i.name || 'Unnamed invite'} {i.phone && <span className="font-normal text-slate-500">· {i.phone}</span>}</p>
                <p className="text-[12.5px] text-slate-500">
                  Created {formatDistanceToNow(new Date(i.createdAt), { addSuffix: true })}
                  {i.status === 'OPEN' && <> · expires {format(new Date(i.expiresAt), 'd MMM, h:mm a')}</>}
                  {i.affiliate && <> · joined as <Link to={`/admin/affiliates/${i.affiliate.id}`} className="font-semibold text-brand-orange">{i.affiliate.fullName} ({i.affiliate.code})</Link></>}
                </p>
                {i.link && <p className="mt-1 truncate font-mono text-[12px] text-slate-400">{i.link}</p>}
              </div>
              <span className={cn('rounded-full px-2.5 py-1 text-[11.5px] font-bold', INVITE_TONE[i.status])}>{i.status === 'OPEN' ? 'Open' : i.status === 'USED' ? 'Used' : i.status === 'EXPIRED' ? 'Expired' : 'Cancelled'}</span>
              {i.link && <button onClick={() => void copy(i.link!)} className={cn(adminBtn, 'h-9 bg-slate-100 px-3 text-slate-700')}><Copy className="h-4 w-4" /> Copy</button>}
              {i.status === 'OPEN' && <button onClick={() => void revoke(i.id)} className={cn(adminBtn, 'h-9 px-3 text-red-600 hover:bg-red-50')}><Ban className="h-4 w-4" /> Cancel</button>}
            </div>
          ))}
        </div>
      )}
      {inviting && <InviteDialog onClose={() => setInviting(false)} onCreated={() => setTab('invites')} />}
    </div>
  );
};

const InviteDialog = ({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) => {
  const toast = useToast();
  const qc = useQueryClient();
  const copy = useCopy();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const create = async () => {
    setBusy(true);
    try {
      const res = await adminService.createInvite({ ...(name.trim() ? { name: name.trim() } : {}), ...(phone.trim() ? { phone: phone.trim() } : {}) });
      setLink(res.data.data.link);
      qc.invalidateQueries({ queryKey: ['admin-invites'] });
      onCreated();
    } catch (e) { toast.error(apiError(e)); } finally { setBusy(false); }
  };
  const whatsapp = link ? `https://wa.me/${phone.replace(/\D/g, '').length === 10 ? `91${phone.replace(/\D/g, '')}` : ''}?text=${encodeURIComponent(`You are invited to join RajWorthman as an affiliate partner. Open this link to register: ${link}`)}` : '';

  return (
    <Dialog title="New affiliate invite" onClose={onClose} footer={link ? (
      <button onClick={onClose} className={cn(adminBtn, 'bg-brand-navy text-white')}>Done</button>
    ) : <>
      <button onClick={onClose} className={cn(adminBtn, 'bg-slate-100 text-slate-700')}>Cancel</button>
      <button onClick={create} disabled={busy} className={cn(adminBtn, 'bg-brand-orange text-white')}><Plus className="h-4 w-4" /> {busy ? 'Creating…' : 'Create link'}</button>
    </>}>
      {link ? (
        <>
          <p className="text-[14px] text-slate-600">Send this link to the partner. It works once and expires in 7 days{phone ? ', and only for the number you entered' : ''}.</p>
          <p className="break-all rounded-xl bg-slate-50 p-3 font-mono text-[13px] text-brand-navy">{link}</p>
          <div className="flex gap-2">
            <button onClick={() => void copy(link)} className={cn(adminBtn, 'flex-1 bg-slate-100 text-slate-700')}><Copy className="h-4 w-4" /> Copy link</button>
            <a href={whatsapp} target="_blank" rel="noreferrer" className={cn(adminBtn, 'flex-1 bg-emerald-600 text-white')}>Send on WhatsApp</a>
          </div>
        </>
      ) : (
        <>
          <L label="Partner name (optional)"><input value={name} onChange={(e) => setName(e.target.value)} className={adminInput} /></L>
          <L label="Mobile number (optional, locks the link to this number)"><input inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} className={adminInput} placeholder="10-digit mobile" /></L>
        </>
      )}
    </Dialog>
  );
};

export const AdminAffiliateDetail = () => {
  const { id = '' } = useParams();
  const toast = useToast();
  const qc = useQueryClient();
  const copy = useCopy();
  const [filter, setFilter] = useState<'all' | 'drivers' | 'fleet'>('all');
  const { data, isLoading, refetch } = useQuery<{ affiliate: AffiliateRow & { link: string }; summary: Summary; downline: DownRow[] }>({
    queryKey: ['admin-affiliate', id], queryFn: () => adminService.getAffiliate(id).then((r) => r.data.data),
  });
  if (isLoading || !data) return <p className="text-slate-500">Loading…</p>;
  const { affiliate: a, summary: s, downline } = data;
  const rows = downline.filter((r) => filter === 'all' || (filter === 'drivers' ? r.driver : r.fleet));
  const toggle = async () => {
    try {
      await adminService.setAffiliateActive(a.id, !a.isActive);
      toast.success(a.isActive ? 'Affiliate disabled. Their code no longer works.' : 'Affiliate enabled');
      void refetch(); qc.invalidateQueries({ queryKey: ['admin-affiliates'] });
    } catch (e) { toast.error(apiError(e)); }
  };
  const tiles: [string, number][] = [['Signed up', s.total], ['Drivers', s.drivers], ['Fleet owners', s.fleetOwners], ['Approved', s.approved], ['Subscribed', s.subscribed], ['On trip now', s.onTrip], ['This month', s.thisMonth]];

  return (
    <div>
      <Link to="/admin/affiliates" className="mb-3 inline-flex items-center gap-1 text-[14px] font-semibold text-slate-500 hover:text-brand-navy"><ArrowLeft className="h-4 w-4" /> Affiliates</Link>
      <div className="mb-4 rounded-2xl bg-gradient-to-br from-brand-navy to-brand-ink p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-[22px] font-bold">{a.fullName} {!a.isActive && <span className="ml-1 rounded-full bg-red-500/20 px-2 py-0.5 align-middle text-[12px] font-bold text-red-200">Disabled</span>}</h1>
            <p className="text-[13px] text-white/60">{[a.phone, a.city, `since ${format(new Date(a.createdAt), 'd MMM yyyy')}`].filter(Boolean).join(' · ')}</p>
            <p className="mt-2 font-mono text-[20px] font-bold tracking-wider text-orange-300">{a.code}</p>
          </div>
          <button onClick={() => void copy(a.link)} className={cn(adminBtn, 'bg-white/10 text-white hover:bg-white/20')}><Copy className="h-4 w-4" /> Referral link</button>
          <button onClick={() => void toggle()} className={cn(adminBtn, a.isActive ? 'bg-red-500/20 text-red-100 hover:bg-red-500/30' : 'bg-emerald-500/20 text-emerald-100')}><Power className="h-4 w-4" /> {a.isActive ? 'Disable' : 'Enable'}</button>
        </div>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map(([label, n]) => (
          <div key={label} className="rounded-2xl bg-white p-3 text-center shadow-sm"><p className="text-[22px] font-bold text-brand-navy">{n}</p><p className="text-[12px] text-slate-500">{label}</p></div>
        ))}
      </div>
      <div className="mb-3 flex gap-2">
        {([['all', 'Everyone'], ['drivers', 'Drivers'], ['fleet', 'Fleet owners']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setFilter(k)} className={cn('rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1', filter === k ? 'bg-brand-navy text-white ring-brand-navy' : 'bg-white text-slate-600 ring-slate-200')}>{label}</button>
        ))}
      </div>
      {rows.length === 0 ? <div className="rounded-2xl bg-white p-10 text-center text-slate-500 shadow-sm">Nobody has signed up with this code yet.</div> : (
        <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
          <table className="w-full text-left text-[14px]">
            <thead className="bg-slate-50 text-[12px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Status</th><th className="hidden px-4 py-3 md:table-cell">Activity</th><th className="hidden px-4 py-3 md:table-cell">Joined</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-brand-navy">{r.name}</p>
                    <p className="text-[12.5px] text-slate-500">{[r.driver ? 'Driver' : r.fleet ? 'Fleet owner' : r.role, r.phone, r.place].filter(Boolean).join(' · ')}</p>
                  </td>
                  <td className="px-4 py-3"><AdminStatus status={r.status} /></td>
                  <td className="hidden px-4 py-3 text-[13px] text-slate-600 md:table-cell">
                    {r.driver && <>{r.driver.onTrip ? '🚛 On a trip' : r.driver.online ? '🟢 Online' : r.driver.lastSeenAt ? `Seen ${formatDistanceToNow(new Date(r.driver.lastSeenAt), { addSuffix: true })}` : 'Not seen yet'} · {r.driver.tripsDone} trips</>}
                    {r.fleet && (r.fleet.subscribed && r.fleet.subscribedUntil ? `👑 Subscribed till ${format(new Date(r.fleet.subscribedUntil), 'd MMM')}` : 'No plan')}
                  </td>
                  <td className="hidden px-4 py-3 text-slate-500 md:table-cell">{format(new Date(r.joinedAt), 'd MMM yyyy')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
