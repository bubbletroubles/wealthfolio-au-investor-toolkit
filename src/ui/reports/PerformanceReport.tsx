// Performance report (design spec, "Performance report"): capital gain, dividends and
// franking credits per holding.
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@wealthfolio/ui';
import { useMemo } from 'react';
import {
  chartRangeStart,
  performanceCsv,
  performanceReport,
  type ChartRange,
  type IncomeLine,
  type StatementResult,
  type TaxActivity,
  type Issue,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { formatUnits, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { usePrices } from '../shared/usePrices';
import { PerformanceChart, RANGE_TITLE } from './PerformanceChart';
import { MoneyCell, ReportCard, ReportNotes, reportContext, useSaveCsv } from './ReportFrame';

interface Props {
  adapter: DataAdapter;
  activities: TaxActivity[];
  income: IncomeLine[];
  statements: StatementResult[];
  /** Needs data items, so a row in review links to its own. */
  issues?: Issue[];
  fyStart: string;
  today: string;
  scope: string;
  accounts: { id: string; name: string }[];
  /** The period shown, kept outside the report so leaving it doesn't change the period. */
  range: ChartRange;
  onRange: (range: ChartRange) => void;
}

export function PerformanceReport(p: Props) {
  const { save, message } = useSaveCsv(p.adapter);
  // The range buttons above the chart set the period for the chart and the table, ending today.
  const { range } = p;
  const start = chartRangeStart(range, p.today, p.fyStart);
  const end = p.today;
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
            issues: p.issues,
            prices: prices.data,
            start,
            end,
          })
        : null,
    [prices.data, p.activities, p.income, p.statements, p.issues, start, end],
  );

  return (
    <div className="space-y-6">
      <PerformanceChart
        adapter={p.adapter}
        activities={p.activities}
        income={p.income}
        statements={p.statements}
        issues={p.issues}
        fyStart={p.fyStart}
        today={p.today}
        range={range}
        onRange={p.onRange}
      />
      <ReportCard
        title={`Performance - ${RANGE_TITLE[range]}`}
        description={
          'Each holding over the same period as the chart. Taxpayer, Account and Holding in the toolbar apply to both.'
        }
        onCsv={
          report
            ? () => save(performanceCsv(report, p.scope, reportContext(p.accounts)))
            : undefined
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
                      <StatusChip status={r.status} reasons={r.reasons} />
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
            <p className="text-muted-foreground text-xs">
              Capital gain is the value now less what was paid, plus sale proceeds and cash returns
              of capital (AMIT cost base changes stay out). Dividends are placed by payment date.
              Total return also counts the tax paid for you that comes back as an offset: franking
              credits (with Australian franking credits from NZ companies) and foreign tax. Trust
              and ETF credits come from their annual tax statements, so a distribution not covered
              by one yet is <StatusChip status="needs_review" />. Percentages are of start value
              plus purchases, not annualised.
            </p>
          </>
        )}
      </ReportCard>
    </div>
  );
}
