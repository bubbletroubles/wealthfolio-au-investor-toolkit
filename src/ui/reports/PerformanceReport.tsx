// Performance report (design spec, "Performance report"): capital gain, dividends and
// franking credits per holding.
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@wealthfolio/ui';
import { useMemo } from 'react';
import {
  fyLabel,
  fyRange,
  performanceCsv,
  performanceReport,
  type IncomeLine,
  type StatementResult,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { formatUnits, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { usePrices } from '../shared/usePrices';
import { MoneyCell, ReportCard, ReportNotes, reportContext, useSaveCsv } from './ReportFrame';

interface Props {
  adapter: DataAdapter;
  activities: TaxActivity[];
  income: IncomeLine[];
  statements: StatementResult[];
  fy: number | null;
  fyStart: string;
  today: string;
  scope: string;
  accounts: { id: string; name: string }[];
}

export function PerformanceReport(p: Props) {
  const { save, message } = useSaveCsv(p.adapter);
  // The period is the toolbar's Year: one financial year, or "All years" for since first purchase.
  const range = p.fy != null ? fyRange(p.fy, p.fyStart) : null;
  const start = range?.start ?? null;
  const end = range && range.end < p.today ? range.end : p.today;
  // Prices only for holdings traded by the end of the period: later ones can't change it.
  const assetIds = useMemo(
    () => p.activities.flatMap((a) => (a.assetId && a.date <= end ? [a.assetId] : [])),
    [p.activities, end],
  );
  const prices = usePrices(p.adapter, assetIds);
  const report = useMemo(
    () =>
      prices.data
        ? performanceReport({
            activities: p.activities,
            income: p.income,
            statements: p.statements,
            prices: prices.data,
            start,
            end,
          })
        : null,
    [prices.data, p.activities, p.income, p.statements, start, end],
  );

  return (
    <ReportCard
      title={`Performance - ${p.fy != null ? fyLabel(p.fy) : 'since first purchase'}`}
      description={
        <>
          Capital gain is the value now less what was paid, plus sale proceeds and cash returns of
          capital (AMIT cost base changes stay out). Dividends are placed by payment date. Total
          return also counts the tax paid for you that comes back as an offset: franking credits
          (with Australian franking credits from NZ companies) and foreign tax. Trust and ETF
          credits come from their annual tax statements, so a distribution not covered by one yet is{' '}
          <StatusChip status="needs_review" />. Percentages are of start value plus purchases, not
          annualised. For the period, choose a year in the toolbar, or All years for since first
          purchase.
        </>
      }
      onCsv={
        report ? () => save(performanceCsv(report, p.scope, reportContext(p.accounts))) : undefined
      }
      message={message}
    >
      {!report ? (
        <p className="text-muted-foreground text-sm">Loading prices...</p>
      ) : report.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No holdings in this period.</p>
      ) : (
        <>
          <Table containerClassName={PINNED_TABLE}>
            <TableHeader className={PINNED_HEADER}>
              <TableRow>
                <TableHead>Holding</TableHead>
                <TableHead className="text-right">Units</TableHead>
                {start && <TableHead className="text-right">Start value</TableHead>}
                <TableHead className="text-right">Purchases</TableHead>
                <TableHead className="text-right">Sales</TableHead>
                <TableHead className="text-right">Capital returns</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead className="text-right">Capital gain</TableHead>
                <TableHead className="text-right">Dividends</TableHead>
                <TableHead className="text-right">Franking credits</TableHead>
                <TableHead className="text-right">Foreign tax credits</TableHead>
                <TableHead className="text-right">Total return</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[
                ...report.rows,
                { ...report.totals, assetId: '', symbol: 'Total', endUnits: null },
              ].map((r) => (
                <TableRow
                  key={r.assetId || 'total'}
                  className={r.assetId ? undefined : 'font-medium'}
                >
                  <TableCell>{r.symbol ?? r.assetId}</TableCell>
                  <TableCell className="text-right">
                    {r.endUnits == null ? '' : formatUnits(r.endUnits)}
                  </TableCell>
                  {start && <MoneyCell value={r.startValue} />}
                  <MoneyCell value={r.purchases} />
                  <MoneyCell value={r.proceeds} />
                  <MoneyCell value={r.capitalReturns} />
                  <MoneyCell value={r.endValue} />
                  <MoneyCell value={r.capitalGain} pct={r.percent?.capitalGain} />
                  <MoneyCell value={r.dividends} pct={r.percent?.dividends} />
                  <MoneyCell value={r.frankingCredits} pct={r.percent?.frankingCredits} />
                  <MoneyCell value={r.foreignTaxCredits} pct={r.percent?.foreignTaxCredits} />
                  <MoneyCell value={r.totalReturn} pct={r.percent?.totalReturn} />
                  <TableCell>
                    <StatusChip status={r.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <ReportNotes
            notes={report.rows.flatMap((r) =>
              r.notes.map((text) => ({ who: r.symbol ?? r.assetId, text })),
            )}
          />
        </>
      )}
    </ReportCard>
  );
}
