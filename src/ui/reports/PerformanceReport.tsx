// Performance report (design spec, "Performance report"): capital gain, dividends and
// franking credits per holding.
import { useMemo } from 'react';
import {
  chartRangeStart,
  performanceCsv,
  performanceReport,
  performanceTotals,
  type ChartRange,
  type HoldingHistory,
  type IncomeLine,
  type PerformanceFigures,
  type PerformanceReport as Report,
  type PerformanceRow,
  type StatementResult,
  type TaxActivity,
  type Issue,
  type UnknownOwners,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { formatUnits, Money, StatusChip } from '../shared/bits';
import { Figure, RecordTable } from '../shared/RecordTable';
import { usePrices } from '../shared/usePrices';
import { PerformanceChart, RANGE_TITLE } from './PerformanceChart';
import { ReportCard, ReportNotes, reportContext, useSaveCsv } from './ReportFrame';

type Totals = Report['totals'];

interface Props {
  adapter: DataAdapter;
  activities: TaxActivity[];
  income: IncomeLine[];
  statements: StatementResult[];
  /** The holdings in all the taxpayer's accounts, for one with no recent price. */
  history: HoldingHistory;
  /** Needs data items, so a row in review links to its own. */
  issues?: Issue[];
  /** New accounts a holding's figures wait on. */
  ownersOf?: UnknownOwners;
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
            history: p.history,
            issues: p.issues,
            ownersOf: p.ownersOf,
            prices: prices.data,
            start,
            end,
          })
        : null,
    [
      prices.data,
      p.activities,
      p.income,
      p.statements,
      p.history,
      p.issues,
      p.ownersOf,
      start,
      end,
    ],
  );

  // Columns that are often all $0 start hidden, so the rest have more room; never one with an
  // amount in it.
  const none = (key: keyof PerformanceFigures) =>
    report != null && report.rows.every((r) => r[key] === 0);

  return (
    <div className="space-y-6">
      <PerformanceChart
        adapter={p.adapter}
        activities={p.activities}
        income={p.income}
        statements={p.statements}
        history={p.history}
        issues={p.issues}
        ownersOf={p.ownersOf}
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
            <RecordTable
              rows={report.rows}
              rowKey={(r) => r.assetId}
              review={(r) => r}
              totals={performanceTotals}
              phone={{
                amount: 'totalReturn',
                meta: (r) => (
                  <>
                    {formatUnits(r.endUnits)} units · value <Money value={r.endValue} />
                  </>
                ),
              }}
              columns={[
                {
                  id: 'holding',
                  label: 'Holding',
                  sort: (r) => r.symbol ?? r.assetId,
                  cell: (r) => r.symbol ?? r.assetId,
                },
                {
                  id: 'units',
                  label: 'Units',
                  fold: 'first',
                  right: true,
                  sort: (r) => r.endUnits,
                  cell: (r) => formatUnits(r.endUnits),
                },
                ...(start
                  ? [
                      {
                        id: 'startValue',
                        label: 'Start value',
                        fold: 'first' as const,
                        right: true,
                        sort: (r: PerformanceRow) => r.startValue,
                        cell: (r: PerformanceRow) => <Figure value={r.startValue} />,
                        total: (t: Totals) => <Figure value={t.startValue} />,
                      },
                    ]
                  : []),
                {
                  id: 'purchases',
                  label: 'Purchases',
                  hidden: none('purchases'),
                  fold: 'first',
                  right: true,
                  sort: (r) => r.purchases,
                  cell: (r) => <Figure value={r.purchases} />,
                  total: (t) => <Figure value={t.purchases} />,
                },
                {
                  id: 'sales',
                  label: 'Sales',
                  hidden: none('proceeds'),
                  fold: 'first',
                  right: true,
                  sort: (r) => r.proceeds,
                  cell: (r) => <Figure value={r.proceeds} />,
                  total: (t) => <Figure value={t.proceeds} />,
                },
                {
                  id: 'capitalReturns',
                  label: 'Capital returns',
                  fold: 'first',
                  right: true,
                  sort: (r) => r.capitalReturns,
                  cell: (r) => <Figure value={r.capitalReturns} />,
                  total: (t) => <Figure value={t.capitalReturns} />,
                  hidden: none('capitalReturns'),
                },
                {
                  id: 'value',
                  label: 'Value',
                  right: true,
                  sort: (r) => r.endValue,
                  cell: (r) => <Figure value={r.endValue} />,
                  total: (t) => <Figure value={t.endValue} />,
                },
                {
                  id: 'capitalGain',
                  label: 'Capital gain',
                  right: true,
                  sort: (r) => r.capitalGain,
                  cell: (r) => <Figure value={r.capitalGain} pct={r.percent?.capitalGain} />,
                  total: (t) => <Figure value={t.capitalGain} pct={t.percent?.capitalGain} />,
                },
                {
                  id: 'dividends',
                  label: 'Dividends',
                  hidden: none('dividends'),
                  right: true,
                  sort: (r) => r.dividends,
                  cell: (r) => <Figure value={r.dividends} pct={r.percent?.dividends} />,
                  total: (t) => <Figure value={t.dividends} pct={t.percent?.dividends} />,
                },
                {
                  id: 'frankingCredits',
                  label: 'Franking credits',
                  hidden: none('frankingCredits'),
                  right: true,
                  sort: (r) => r.frankingCredits,
                  cell: (r) => (
                    <Figure value={r.frankingCredits} pct={r.percent?.frankingCredits} />
                  ),
                  total: (t) => (
                    <Figure value={t.frankingCredits} pct={t.percent?.frankingCredits} />
                  ),
                },
                {
                  id: 'foreignTaxCredits',
                  label: 'Foreign tax credits',
                  right: true,
                  sort: (r) => r.foreignTaxCredits,
                  cell: (r) => (
                    <Figure value={r.foreignTaxCredits} pct={r.percent?.foreignTaxCredits} />
                  ),
                  total: (t) => (
                    <Figure value={t.foreignTaxCredits} pct={t.percent?.foreignTaxCredits} />
                  ),
                  hidden: none('foreignTaxCredits'),
                },
                {
                  id: 'totalReturn',
                  label: 'Total return',
                  fold: 'never',
                  right: true,
                  sort: (r) => r.totalReturn,
                  cell: (r) => <Figure value={r.totalReturn} pct={r.percent?.totalReturn} />,
                  total: (t) => <Figure value={t.totalReturn} pct={t.percent?.totalReturn} />,
                },
              ]}
            />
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
