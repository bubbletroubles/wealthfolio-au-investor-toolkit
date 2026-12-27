// The Performance report over time (design spec, "Performance report", Chart), laid out like
// Wealthfolio's own dashboard: the figure first, then the chart across the whole page, the
// range buttons under it, and the figures it ends on.
import { AnimatedToggleGroup } from '@wealthfolio/ui';
import { type ReactNode, useMemo, useState } from 'react';
import {
  CHART_RANGES,
  chartRangeStart,
  combine,
  performanceSeries,
  type ChartRange,
  type HoldingHistory,
  type IncomeLine,
  type PerformancePoint,
  type StatementResult,
  type TaxActivity,
  type Issue,
  type UnknownOwners,
  type ReviewReason,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money, StatusChip } from '../shared/bits';
import { nameList } from '../shared/names';
import { useNarrow } from '../shared/narrow';
import { usePrices } from '../shared/usePrices';
import { BarsLegend, PerformanceBars } from './PerformanceBars';
import { Legend, PerformancePlot, type ChartView as PlotView } from './PerformancePlot';

/** Total return, what it was made of in each period, or market value. */
type ChartView = PlotView | 'breakdown';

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
  /** The report's period, shared with its table. */
  range: ChartRange;
  onRange: (range: ChartRange) => void;
}

export const RANGE_TITLE: Record<ChartRange, string> = {
  '1M': 'past month',
  '3M': 'past 3 months',
  '6M': 'past 6 months',
  FY: 'financial year to date',
  '1Y': 'past year',
  '5Y': 'past 5 years',
  ALL: 'since first purchase',
};

export function PerformanceChart(p: Props) {
  const [view, setView] = useState<ChartView>('return');
  const { range } = p;
  const narrow = useNarrow();
  const start = chartRangeStart(range, p.today, p.fyStart);
  const assetIds = useMemo(
    () => p.activities.flatMap((a) => (a.assetId && a.date <= p.today ? [a.assetId] : [])),
    [p.activities, p.today],
  );
  const prices = usePrices(p.adapter, assetIds);
  const series = useMemo(
    () =>
      prices.data
        ? performanceSeries(
            {
              activities: p.activities,
              income: p.income,
              statements: p.statements,
              history: p.history,
              issues: p.issues,
              ownersOf: p.ownersOf,
              prices: prices.data,
              start,
              end: p.today,
            },
            undefined,
            p.fyStart,
          )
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
      p.today,
      p.fyStart,
    ],
  );
  const points = series?.points;
  // A bar can't be pressed for its reasons, so the note under the chart has every bar's.
  const review =
    series && view === 'breakdown' ? combine([points?.at(-1), ...series.changes]) : points?.at(-1);
  const leftOut = series?.leftOut ?? [];
  const last = points?.at(-1);
  // By asset id, not by the names in the notes: two holdings can share a symbol.
  const missingFor = (ids: string[]) =>
    ids.flatMap((id) => (series?.priceReasons[id] ? [series.priceReasons[id]] : []));
  const unpriced = useMemo(
    () => [...new Set(points?.flatMap((pt) => pt.unpriced) ?? [])].sort(),
    [points],
  );

  return (
    <section aria-label="Performance chart" className="space-y-4 pt-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Headline view={view} range={range} last={last} />
        <AnimatedToggleGroup<ChartView>
          aria-label="Chart shows"
          size="sm"
          value={view}
          onValueChange={setView}
          items={[
            { value: 'return', label: 'Return' },
            { value: 'breakdown', label: 'Where it came from' },
            { value: 'value', label: 'Value' },
          ]}
        />
      </div>
      {!points ? (
        <p className="text-muted-foreground text-sm">Loading prices...</p>
      ) : last ? (
        view === 'breakdown' ? (
          <PerformanceBars changes={series.changes} />
        ) : (
          <PerformancePlot points={points} view={view} range={range} />
        )
      ) : (
        leftOut.length === 0 && (
          <p className="text-muted-foreground text-sm">No holdings in this range.</p>
        )
      )}
      <div className="flex justify-center">
        <AnimatedToggleGroup<ChartRange>
          aria-label="Chart range"
          size={narrow ? 'sm' : undefined}
          value={range}
          onValueChange={p.onRange}
          items={CHART_RANGES.map((r) => ({ value: r, label: r === 'ALL' ? 'All' : r }))}
        />
      </div>
      {last && (
        <>
          {view === 'breakdown' ? <BarsLegend /> : <Legend view={view} />}
          <Figures last={last} />
        </>
      )}
      {leftOut.length > 0 && (
        <Note reasons={missingFor(series?.leftOutIds ?? [])}>
          {last
            ? `Left out of the chart and the figures above, with too few prices or exchange rates in Wealthfolio for this range: ${nameList(leftOut)}. The table still includes them.`
            : `The chart can't be drawn: there are too few prices or exchange rates in Wealthfolio for ${nameList(leftOut)} in this range.`}
        </Note>
      )}
      {last && unpriced.length > 0 && (
        <Note
          reasons={missingFor([...new Set(points?.flatMap((pt) => pt.unpricedIds) ?? [])])}
        >{`The chart has gaps on dates with no price or exchange rate for ${nameList(unpriced)}.`}</Note>
      )}
      {last && review && review.status !== 'confirmed' && (
        <p className="text-muted-foreground text-xs">
          <StatusChip status={review.status} reasons={review.reasons} /> Some figures in this range
          need checking: the notes under the table say why.
        </p>
      )}
    </section>
  );
}

const AUD = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const signed = (value: number) => `${value > 0 ? '+' : ''}${AUD.format(value)}`;

/** The figure the chart is about, large, with the return under it. */
function Headline({
  view,
  range,
  last,
}: {
  view: ChartView;
  range: ChartRange;
  last: PerformancePoint | undefined;
}) {
  const name = view === 'value' ? 'Market value' : 'Total return';
  const value = last && (view === 'value' ? last.marketValue : last.totalReturn);
  // Cents are quieter than dollars, as on Wealthfolio's dashboard.
  const [dollars, cents] = value == null ? [] : AUD.format(value).split('.');
  const tone = (last?.totalReturn ?? 0) < 0 ? 'text-loss' : 'text-gain';
  const pct = last?.returnPercent;
  return (
    <div className="min-w-0">
      <p className="text-muted-foreground text-2xs font-semibold tracking-wider uppercase">
        {name} · {RANGE_TITLE[range]}
      </p>
      {last && (
        <>
          <p className="text-display font-normal" aria-label={`${name} figure`}>
            {dollars}
            <span className="text-muted-foreground">.{cents}</span>
          </p>
          <p className="flex flex-wrap items-center gap-x-3 text-sm">
            {view === 'value' && (
              <span className={tone}>{signed(last.totalReturn)} total return</span>
            )}
            {pct != null && (
              <span className={tone}>
                {pct > 0 ? '+' : ''}
                {(pct * 100).toFixed(2)}%
              </span>
            )}
          </p>
        </>
      )}
    </div>
  );
}

/** The figures the chart ends on, for the holdings it draws. */
function Figures({ last }: { last: PerformancePoint }) {
  const figures: [string, number][] = [
    ['Money put in', last.invested],
    ['Market value', last.marketValue],
    ['Capital gain', last.capitalGain],
    ['Dividends', last.dividends],
    ['Tax credits', last.taxCredits],
    ['Total return', last.totalReturn],
  ];
  return (
    <dl
      aria-label="Figures for the range"
      className="grid grid-cols-2 gap-4 border-t pt-4 md:grid-cols-3 lg:flex lg:justify-between"
    >
      {figures.map(([name, value]) => (
        <div key={name} className="min-w-0 space-y-1">
          <dt className="text-muted-foreground text-xs">{name}</dt>
          <dd className="text-base font-medium">
            <Money value={value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Something about the prices to look at, marked Needs review, with the missing prices behind it. */
function Note({ children, reasons }: { children: ReactNode; reasons: ReviewReason[] }) {
  return (
    <p className="text-muted-foreground text-xs">
      <StatusChip status="needs_review" reasons={reasons} /> {children}
    </p>
  );
}
