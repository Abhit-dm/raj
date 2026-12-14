import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Check, Smartphone, Wallet, X } from 'lucide-react';
import { adminService } from '../../services/adminApi';
import { apiError, rupees } from '../../services/api';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../lib/utils';
import { adminBtn } from './AdminPages';
import { AdminInvoiceButton, ExportButton } from './AdminTools';

type Payment = {
  id: string; method: string; merchantOrderId: string; baseAmount: number; gstAmount: number; totalAmount: number;
  status: string; invoiceNumber: string | null; createdAt: string; confirmedAt: string | null;
  owner: { id: string; firstName: string; lastName: string; companyName: string | null; mobileNumber: string };
  subscription: { startsAt: string; endsAt: string } | null;
};

const TABS = [
  { key: 'cash', label: 'Cash to confirm', params: { status: 'PENDING', method: 'CASH' } },
  { key: 'paid', label: 'Paid', params: { status: 'SUCCESS' } },
  { key: 'all', label: 'All payments', params: {} },
] as const;

const TONE: Record<string, string> = {
  PENDING: 'bg-amber-100 text-amber-800', SUCCESS: 'bg-emerald-100 text-emerald-800', FAILED: 'bg-red-100 text-red-700', CANCELLED: 'bg-slate-100 text-slate-600',
};

/* Cash collected by the team is confirmed here, which starts the owner's 30-day plan */
export const AdminPaymentsPage = () => {
  const toast = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((x) => x.key === params.get('tab')) ?? TABS[0];
  const [busy, setBusy] = useState('');
  const [confirming, setConfirming] = useState<{ p: Payment; decision: 'CONFIRM' | 'REJECT' } | null>(null);

  const { data = [], isLoading } = useQuery<Payment[]>({
    queryKey: ['admin-payments', tab.key],
    queryFn: () => adminService.getPayments(tab.params).then((r) => r.data.data),
  });

  const decide = async () => {
    if (!confirming) return;
    setBusy(confirming.p.id);
    try {
      await adminService.decidePayment(confirming.p.id, confirming.decision);
      toast.success(confirming.decision === 'CONFIRM' ? 'Cash confirmed. Subscription is active.' : 'Payment rejected');
      qc.invalidateQueries({ queryKey: ['admin-payments'] });
      qc.invalidateQueries({ queryKey: ['admin-stats'] });
      setConfirming(null);
    } catch (e) {
      toast.error(apiError(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[24px] font-bold text-brand-navy">Subscription payments</h1>
          <p className="text-[14px] text-slate-500">₹999 + 18% GST = ₹1,178.82 for 30 days. Confirm cash only after you have received it.</p>
        </div>
        <ExportButton kind="payments" />
      </div>
      <div className="flex gap-2">
        {TABS.map((x) => (
          <button key={x.key} onClick={() => setParams({ tab: x.key })} className={cn(adminBtn, 'h-10', tab.key === x.key ? 'bg-brand-navy text-white' : 'bg-white ring-1 ring-slate-200')}>{x.label}</button>
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
        {isLoading ? <p className="p-10 text-center text-slate-400">Loading…</p> : data.length === 0 ? <p className="p-10 text-center text-slate-400">Nothing here.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[14px]">
              <thead className="bg-slate-50 text-[12px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3">Fleet owner</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Method</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Date</th><th className="px-4 py-3 text-right">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-brand-navy">{p.owner.firstName} {p.owner.lastName}{p.owner.companyName ? ` · ${p.owner.companyName}` : ''}</p>
                      <p className="text-[12.5px] text-slate-500">+91 {p.owner.mobileNumber} · #{p.merchantOrderId}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-bold text-brand-navy">₹{rupees(p.totalAmount)}</p>
                      <p className="text-[12px] text-slate-500">₹{rupees(p.baseAmount)} + ₹{rupees(p.gstAmount)} GST</p>
                    </td>
                    <td className="px-4 py-3"><span className="inline-flex items-center gap-1.5 text-[13px]">{p.method === 'CASH' ? <Wallet className="h-4 w-4" /> : <Smartphone className="h-4 w-4" />}{p.method === 'CASH' ? 'Cash' : 'PhonePe'}</span></td>
                    <td className="px-4 py-3">
                      <span className={cn('rounded-full px-2.5 py-1 text-[12px] font-bold', TONE[p.status])}>{p.status === 'SUCCESS' ? 'Paid' : p.status.charAt(0) + p.status.slice(1).toLowerCase()}</span>
                      {p.subscription && <p className="mt-1 text-[12px] text-slate-500">Plan {format(new Date(p.subscription.startsAt), 'd MMM')} – {format(new Date(p.subscription.endsAt), 'd MMM yyyy')}</p>}
                      {p.invoiceNumber && <p className="text-[12px] text-slate-400">{p.invoiceNumber}</p>}
                    </td>
                    <td className="px-4 py-3 text-[13px] text-slate-500">{format(new Date(p.createdAt), 'd MMM yyyy, h:mm a')}</td>
                    <td className="px-4 py-3 text-right">
                      {p.method === 'CASH' && p.status === 'PENDING' ? (
                        <div className="inline-flex gap-2">
                          <button disabled={!!busy} onClick={() => setConfirming({ p, decision: 'REJECT' })} className={cn(adminBtn, 'h-9 bg-slate-100 px-3 text-[13px]')}><X className="h-4 w-4" /> Reject</button>
                          <button disabled={!!busy} onClick={() => setConfirming({ p, decision: 'CONFIRM' })} className={cn(adminBtn, 'h-9 bg-emerald-500 px-3 text-[13px] text-white')}><Check className="h-4 w-4" /> Cash received</button>
                        </div>
                      ) : p.status === 'SUCCESS' ? <AdminInvoiceButton paymentId={p.id} label={p.invoiceNumber?.startsWith('RWR/') ? 'Receipt' : 'Invoice'} /> : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirming && (
        <div className="fixed inset-0 z-50 grid place-items-center p-4">
          <button aria-label="Close" className="absolute inset-0 bg-black/50" onClick={() => setConfirming(null)} />
          <div className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="text-[18px] font-bold text-brand-navy">{confirming.decision === 'CONFIRM' ? 'Confirm cash received?' : 'Reject this payment?'}</h3>
            <p className="mt-2 text-[14px] text-slate-600">
              {confirming.p.owner.firstName} {confirming.p.owner.lastName} · ₹{rupees(confirming.p.totalAmount)}
              {confirming.decision === 'CONFIRM' ? '. Their subscription starts immediately (or after their current plan ends).' : '. The owner is told to pay again.'}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setConfirming(null)} className={cn(adminBtn, 'bg-slate-100')}>Cancel</button>
              <button disabled={!!busy} onClick={decide} className={cn(adminBtn, confirming.decision === 'CONFIRM' ? 'bg-emerald-500 text-white' : 'bg-red-500 text-white')}>
                {confirming.decision === 'CONFIRM' ? 'Yes, cash received' : 'Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
