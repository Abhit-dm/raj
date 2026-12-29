/* Driver: "My pay & bills" — the account with each owner they work for (pay, advances, bills paid back) and
   the bills they sent, with the owner's answer. */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { FileText, Plus, Wallet } from 'lucide-react';
import { Btn, Card, EmptyState, Sheet, Spinner, TopBar } from '../../components/app/ui';
import { useT, type TranslationKey } from '../../i18n';
import { apiError, driverService } from '../../services/api';
import { useToast } from '../../components/ui/Toast';
import { openFetchedLink } from '../../lib/openLink';
import { cn } from '../../lib/utils';
import { BalanceText, BillDetails, BillRow, BillSheet, MonthBar, inr, signedInr, thisMonth, type Bill, type Entry, type PayType } from '../manage/shared';

export type DriverAccountRow = {
  id: string; isActive: boolean; payType: PayType; payPaise: number; balance: number;
  owner: { id: string; name: string; phone: string };
  vehicles: { id: string; registrationNumber: string; vehicleType: string }[];
  entries: Entry[]; bills: Bill[];
};

export const useDriverAccounts = (enabled = true) =>
  useQuery<DriverAccountRow[]>({ queryKey: ['driver-accounts'], queryFn: () => driverService.accounts().then((r) => r.data.data), enabled });

export const DriverAccount = () => {
  const t = useT();
  const qc = useQueryClient();
  const { data = [], isLoading } = useDriverAccounts();
  const [billFor, setBillFor] = useState<DriverAccountRow | null>(null);
  const [bill, setBill] = useState<Bill | null>(null);
  const toast = useToast();
  const [statement, setStatement] = useState<{ id: string; month: string } | null>(null);

  return (
    <>
      <TopBar title={t('my_account')} />
      <div className="space-y-5 px-4 pb-8">
        {isLoading ? <Spinner /> : data.length === 0 ? (
          <EmptyState icon={<Wallet className="h-9 w-9" />} title={t('acc_empty')} sub={t('acc_empty_sub')} />
        ) : data.map((a) => (
          <section key={a.id} className="space-y-3">
            <div className="rounded-3xl bg-gradient-to-br from-brand-navy to-brand-ink p-5 text-white shadow-card">
              <p className="text-[13px] text-white/60">{a.owner.name}</p>
              <p className="text-[28px] font-bold leading-tight">{a.balance === 0 ? t('m_settled') : inr(a.balance)}</p>
              {a.balance !== 0 && <BalanceText paise={a.balance} driverView className={cn('text-[13.5px]', a.balance > 0 ? '!text-emerald-300' : '!text-amber-300')} />}
              <p className="mt-2 text-[12.5px] text-white/70">{t(`pay_${a.payType}` as TranslationKey)} · {inr(a.payPaise)}{t(`m_per_${a.payType}` as TranslationKey)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {a.isActive && <Btn size="md" onClick={() => setBillFor(a)}><Plus className="h-4 w-4" /> {t('m_add_bill')}</Btn>}
                <Btn size="md" variant="outline" className="!border-white/30 !bg-white/10 !text-white" onClick={() => setStatement({ id: a.id, month: thisMonth() })}><FileText className="h-4 w-4" /> {t('m_statement')}</Btn>
              </div>
            </div>

            {a.bills.length > 0 && (
              <div>
                <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('acc_bills')}</p>
                <div className="space-y-2">{a.bills.slice(0, 10).map((b) => <BillRow key={b.id} b={b} showDriver={false} onClick={() => setBill(b)} />)}</div>
              </div>
            )}

            <div>
              <p className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{t('m_entries')}</p>
              {a.entries.length === 0 ? <Card><p className="text-center text-[14px] text-slate-500">{t('m_no_entries')}</p></Card> : (
                <Card className="divide-y divide-slate-100 p-0">
                  {a.entries.map((e) => (
                    <div key={e.id} className={cn('flex items-center gap-3 px-4 py-3', e.reversed && 'opacity-60')}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[14.5px] font-bold text-brand-navy">{t(`m_entry_${e.kind}` as TranslationKey)}{e.reversed ? <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600">{t('m_reversed_tag')}</span> : null}</span>
                        <span className="block truncate text-[12.5px] text-slate-500">{format(new Date(e.createdAt), 'd MMM yyyy')}{e.note ? ` · ${e.note}` : ''}</span>
                      </span>
                      <span className={cn('text-[15px] font-bold', e.amountPaise >= 0 ? 'text-emerald-700' : 'text-amber-700')}>{signedInr(e.amountPaise)}</span>
                    </div>
                  ))}
                </Card>
              )}
            </div>
          </section>
        ))}
      </div>

      {billFor && (
        <BillSheet open onClose={() => setBillFor(null)} driverMode target={{ vehicles: billFor.vehicles }}
          send={(d) => driverService.addBill({ ...d, fleetDriverId: billFor.id })}
          onSaved={() => void qc.invalidateQueries({ queryKey: ['driver-accounts'] })} />
      )}
      <Sheet open={!!bill} onClose={() => setBill(null)}>{bill && <BillDetails b={bill} />}</Sheet>
      <Sheet open={!!statement} onClose={() => setStatement(null)} title={t('m_statement')}>
        {statement && (
          <div className="space-y-4">
            <MonthBar month={statement.month} onChange={(month) => setStatement({ ...statement, month })} />
            <p className="text-[13.5px] text-slate-600">{t('acc_statement_sub')}</p>
            <Btn onClick={() => openFetchedLink(() => driverService.statement(statement.id, statement.month).then((r) => r.data.data.url as string)).catch((e) => toast.error(apiError(e)))}>
              <FileText className="h-4 w-4" /> {t('m_open_pdf')}
            </Btn>
          </div>
        )}
      </Sheet>
    </>
  );
};
