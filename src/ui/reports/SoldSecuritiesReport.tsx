// Sold securities report (design spec, "Sold securities report"): one year's sales.
import {
  fyLabel,
  soldSecuritiesCsv,
  soldSecuritiesReport,
  soldSecuritiesTotals,
  type SoldSecuritiesReport as SoldReport,
  type SoldSecurityRow,
  type TaxYearResult,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Empty, formatUnits } from '../shared/bits';
import { Figure, RecordTable } from '../shared/RecordTable';
import { ReportCard, reportContext, useSaveCsv } from './ReportFrame';

interface Props {
  adapter: DataAdapter;
  year: TaxYearResult | undefined;
  accounts: { id: string; name: string }[];
  /** The Account or Holding filter, named in the CSV when the report covers part of the year. */
  filter: string | null;
}

export function SoldSecuritiesReport({ adapter, year, accounts, filter }: Props) {
  const { save, message } = useSaveCsv(adapter);
  if (!year) return <Empty />;
  const report = soldSecuritiesReport(year);
  const ctx = reportContext(accounts);
  // Columns that are all $0 start hidden, so the rest have more room.
  const none = (key: 'discountableGain' | 'otherGain' | 'loss') =>
    report.rows.every((r) => r[key] === 0);
  return (
    <ReportCard
      title={`Sold securities - ${fyLabel(year.fy)}`}
      description="Each sale in the year with its proceeds, cost base and gain or loss, before capital losses and the CGT discount. Gains that get the discount are shown apart: held 12 months or more and sold before 1 July 2027, or from then the deferred gain to 30 June 2027 on units held that day."
      onCsv={() => save(soldSecuritiesCsv(report, year, ctx, filter))}
      message={message}
    >
      {report.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No sales in this financial year.</p>
      ) : (
        <RecordTable
          rows={report.rows}
          rowKey={(r) => r.id}
          review={(r) => r}
          totals={soldSecuritiesTotals}
          phone={{
            amount: 'proceeds',
            meta: (r) =>
              `${formatUnits(r.units)} units · sold ${r.date} · ${ctx.accountName(r.accountId)}`,
          }}
          columns={[
            {
              id: 'holding',
              label: 'Holding',
              sort: (r) => r.symbol ?? r.assetId,
              cell: (r) => r.symbol ?? r.assetId,
            },
            { id: 'sold', label: 'Sold', nowrap: true, sort: (r) => r.date, cell: (r) => r.date },
            {
              id: 'account',
              label: 'Account',
              fold: 'first',
              sort: (r) => ctx.accountName(r.accountId),
              cell: (r) => ctx.accountName(r.accountId),
            },
            {
              id: 'units',
              label: 'Units',
              fold: 'first',
              right: true,
              sort: (r) => r.units,
              cell: (r) => formatUnits(r.units),
            },
            {
              id: 'proceeds',
              label: 'Proceeds',
              fold: 'never',
              right: true,
              sort: (r) => r.proceeds,
              cell: (r) => <Figure value={r.proceeds} />,
              total: (t) => <Figure value={t.proceeds} />,
            },
            {
              id: 'costBase',
              label: 'Cost base',
              right: true,
              sort: (r) => r.costBase,
              cell: (r) => <Figure value={r.costBase} />,
              total: (t) => <Figure value={t.costBase} />,
            },
            {
              id: 'discountableGain',
              label: 'Gain, discount applies',
              hidden: none('discountableGain'),
              right: true,
              sort: (r) => r.discountableGain,
              cell: (r) => <Figure value={r.discountableGain} />,
              total: (t) => <Figure value={t.discountableGain} />,
            },
            {
              id: 'otherGain',
              label: 'Gain, no discount',
              hidden: none('otherGain'),
              right: true,
              sort: (r) => r.otherGain,
              cell: (r) => <Figure value={r.otherGain} />,
              total: (t) => <Figure value={t.otherGain} />,
            },
            {
              id: 'loss',
              label: 'Loss',
              hidden: none('loss'),
              right: true,
              sort: (r) => r.loss,
              cell: (r) => <Figure value={r.loss} />,
              total: (t) => <Figure value={t.loss} />,
            },
            // From 1 July 2027: how much of the gains is deferred from 30 June 2027 (s 102-6(3)).
            ...(report.totals.deferredGain > 0
              ? [
                  {
                    id: 'deferredGain',
                    label: 'Of which deferred',
                    right: true,
                    sort: (r: SoldSecurityRow) => r.deferredGain,
                    cell: (r: SoldSecurityRow) => <Figure value={r.deferredGain} />,
                    total: (t: SoldReport['totals']) => <Figure value={t.deferredGain} />,
                  },
                ]
              : []),
          ]}
        />
      )}
    </ReportCard>
  );
}
