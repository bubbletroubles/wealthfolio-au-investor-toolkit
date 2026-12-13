// The Performance report over time (design spec, "Performance report", Chart): the return
// stacked as capital gain, dividends and tax credits, or market value against the money put in.
import { AnimatedToggleGroup } from '@wealthfolio/ui';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  type ChartConfig,
} from '@wealthfolio/ui/chart';
import { useMemo, useState } from 'react';
import {
  CHART_RANGES,
  chartRangeStart,
  performanceSeries,
  type ChartRange,
  type IncomeLine,
  type PerformancePoint,
  type StatementResult,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money, StatusChip } from '../shared/bits';
import { usePrices } from '../shared/usePrices';

interface Props {
  adapter: DataAdapter;
  activities: TaxActivity[];
  income: IncomeLine[];
  statements: StatementResult[];
  fyStart: string;
  today: string;
  /** The report's period, shared with its table. */
  range: ChartRange;
  onRange: (range: ChartRange) => void;
}

type View = 'return' | 'value';

// Wealthfolio's chart colours, so the chart follows the theme. 1, 7 and 3 keep neighbouring
// layers furthest apart across all its themes, light and dark (the worst pair's OKLab
// distance is 8.5, in Cyber; 1, 4 and 5 fell to 4.6, and both are blue in Signature).
const RETURN_CONFIG = {
  capitalGain: { label: 'Capital gain', color: 'var(--chart-1)' },
  dividends: { label: 'Dividends', color: 'var(--chart-7)' },
  taxCredits: { label: 'Tax credits', color: 'var(--chart-3)' },
} satisfies ChartConfig;

const VALUE_CONFIG = {
  marketValue: { label: 'Market value', color: 'var(--chart-1)' },
  valueWithIncome: { label: 'Value plus income', color: 'var(--chart-7)' },
  invested: { label: 'Money put in', color: 'var(--muted-foreground)' },
} satisfies ChartConfig;

const RANGE_LABEL: Record<ChartRange, string> = {
  '1M': '1M',
  '3M': '3M',
  '6M': '6M',
  FY: 'FY',
  '1Y': '1Y',
  '5Y': '5Y',
  ALL: 'All',
};

const RANGE_TEXT: Record<ChartRange, string> = {
  '1M': 'the past month',
  '3M': 'the past 3 months',
  '6M': 'the past 6 months',
  FY: 'this financial year to date',
  '1Y': 'the past year',
  '5Y': 'the past 5 years',
  ALL: 'everything since the first purchase',
};

const AUD = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const AUD_SHORT = new Intl.NumberFormat('en-AU', {
  style: 'currency',
  currency: 'AUD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function PerformanceChart(p: Props) {
  const [view, setView] = useState<View>('return');
  const { range } = p;
  const start = chartRangeStart(range, p.today, p.fyStart);
  const assetIds = useMemo(
    () => p.activities.flatMap((a) => (a.assetId && a.date <= p.today ? [a.assetId] : [])),
    [p.activities, p.today],
  );
  const prices = usePrices(p.adapter, assetIds);
  const points = useMemo(
    () =>
      prices.data
        ? performanceSeries({
            activities: p.activities,
            income: p.income,
            statements: p.statements,
            prices: prices.data,
            start,
            end: p.today,
          })
        : null,
    [prices.data, p.activities, p.income, p.statements, start, p.today],
  );
  // Short ranges label days; longer ones months and years.
  const short = range === '1M' || range === '3M';
  const tick = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString('en-AU', {
      timeZone: 'UTC',
      ...(short ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' }),
    });
  const last = points?.at(-1);
  const plotted = useMemo(() => points?.map(withGap) ?? [], [points]);
  const unpriced = useMemo(
    () => [...new Set(points?.flatMap((pt) => pt.unpriced) ?? [])].sort(),
    [points],
  );
  // A line needs two dates in a row with every holding priced.
  const drawable = plotted.some(
    (pt, i) => pt.marketValue != null && plotted[i + 1]?.marketValue != null,
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AnimatedToggleGroup<View>
          aria-label="Chart shows"
          size="sm"
          value={view}
          onValueChange={setView}
          items={[
            { value: 'return', label: 'Return' },
            { value: 'value', label: 'Value' },
          ]}
        />
        <AnimatedToggleGroup<ChartRange>
          aria-label="Chart range"
          size="sm"
          value={range}
          onValueChange={p.onRange}
          items={CHART_RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        The chart and the table below cover {RANGE_TEXT[range]}. Taxpayer, Account and Holding in
        the toolbar apply to both.
      </p>
      {!points ? (
        <p className="text-muted-foreground text-sm">Loading prices...</p>
      ) : points.length === 0 || !last ? (
        <p className="text-muted-foreground text-sm">No holdings in this range.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-4">
          <div className="space-y-2 md:col-span-3">
            {unpriced.length > 0 && (
              <p className="text-muted-foreground text-xs">
                <StatusChip status="needs_review" />{' '}
                {drawable
                  ? `The chart has gaps on dates with no price for ${nameList(unpriced)}.`
                  : `The chart can't be drawn: there is no price for ${nameList(unpriced)} on most dates in this range.`}{' '}
                Add the missing prices in Wealthfolio, or choose another holding in the toolbar.
              </p>
            )}
            {drawable && (
              <>
                <ChartContainer
                  config={view === 'return' ? RETURN_CONFIG : VALUE_CONFIG}
                  className="h-64 w-full"
                >
                  {view === 'return' ? (
                    <AreaChart data={plotted} stackOffset="sign" margin={{ left: 8, right: 8 }}>
                      <CartesianGrid vertical={false} strokeDasharray="3 3" strokeOpacity={0.4} />
                      <XAxis dataKey="date" tickFormatter={tick} tickLine={false} minTickGap={32} />
                      <YAxis
                        tickFormatter={(v: number) => AUD_SHORT.format(v)}
                        tickLine={false}
                        width={56}
                      />
                      <ChartTooltip
                        content={
                          <ChartTooltipContent labelFormatter={fullDate} formatter={money} />
                        }
                      />
                      {(['capitalGain', 'dividends', 'taxCredits'] as const).map((k) => (
                        // A 2px card-coloured edge keeps neighbouring layers apart.
                        <Area
                          key={k}
                          dataKey={k}
                          stackId="return"
                          type="monotone"
                          fill={`var(--color-${k})`}
                          fillOpacity={0.85}
                          stroke="var(--card)"
                          strokeWidth={2}
                          isAnimationActive={false}
                        />
                      ))}
                    </AreaChart>
                  ) : (
                    <ComposedChart data={plotted} margin={{ left: 8, right: 8 }}>
                      <CartesianGrid vertical={false} strokeDasharray="3 3" strokeOpacity={0.4} />
                      <XAxis dataKey="date" tickFormatter={tick} tickLine={false} minTickGap={32} />
                      <YAxis
                        tickFormatter={(v: number) => AUD_SHORT.format(v)}
                        tickLine={false}
                        width={56}
                        domain={['auto', 'auto']}
                      />
                      <ChartTooltip
                        content={
                          <ChartTooltipContent labelFormatter={fullDate} formatter={money} />
                        }
                      />
                      <Area
                        dataKey="marketValue"
                        type="monotone"
                        fill="var(--color-marketValue)"
                        fillOpacity={0.2}
                        stroke="var(--color-marketValue)"
                        strokeWidth={2}
                        isAnimationActive={false}
                      />
                      <Line
                        dataKey="valueWithIncome"
                        type="monotone"
                        stroke="var(--color-valueWithIncome)"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        dataKey="invested"
                        type="stepAfter"
                        stroke="var(--color-invested)"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        dot={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  )}
                </ChartContainer>
                <Legend view={view} />
              </>
            )}
          </div>
          <Figures last={last} />
        </div>
      )}
    </div>
  );
}

/**
 * A point as drawn: a date with an unpriced holding has no value or return, so the chart
 * breaks there instead of drawing the holding's $0 as a loss. Money put in needs no price.
 */
function withGap(pt: PerformancePoint) {
  if (pt.unpriced.length === 0) return pt;
  return {
    ...pt,
    marketValue: null,
    valueWithIncome: null,
    capitalGain: null,
    dividends: null,
    taxCredits: null,
  };
}

/** Up to three names, then how many more. */
const nameList = (names: string[]) =>
  names.length <= 3
    ? names.join(', ')
    : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;

/**
 * The chart's legend, drawn from the colours the marks use (Recharts' own legend took each
 * layer's card-coloured edge, so its swatches were invisible).
 */
function Legend({ view }: { view: View }) {
  const items =
    view === 'return'
      ? (['capitalGain', 'dividends', 'taxCredits'] as const).map((k) => ({
          ...RETURN_CONFIG[k],
          dashed: false,
        }))
      : (['marketValue', 'valueWithIncome', 'invested'] as const).map((k) => ({
          ...VALUE_CONFIG[k],
          dashed: k === 'invested',
        }));
  return (
    <ul aria-label="Legend" className="flex flex-wrap items-center justify-center gap-4 text-xs">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.dashed ? (
            <span
              className="block h-0 w-3 border-b-2 border-dashed"
              style={{ borderColor: i.color }}
            />
          ) : (
            <span className="block h-3 w-3 rounded-sm" style={{ backgroundColor: i.color }} />
          )}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** The range's figures beside the chart: the same numbers the chart ends on. */
function Figures({ last }: { last: PerformancePoint }) {
  const rows: [string, number][] = [
    ['Market value', last.marketValue],
    ['Money put in', last.invested],
    ['Capital gain', last.capitalGain],
    ['Dividends', last.dividends],
    ['Tax credits', last.taxCredits],
  ];
  return (
    <dl className="space-y-2 text-sm" aria-label="Figures for the range">
      {rows.map(([name, value]) => (
        <div key={name} className="flex items-center justify-between gap-2">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="tabular-nums">
            <Money value={value} />
          </dd>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2 border-t pt-2 font-medium">
        <dt>Total return</dt>
        <dd className="tabular-nums">
          <Money value={last.totalReturn} />
        </dd>
      </div>
      {last.status !== 'confirmed' && (
        <p className="text-muted-foreground text-xs">
          Some figures in this range are <StatusChip status={last.status} />: the table's notes say
          why.
        </p>
      )}
    </dl>
  );
}

/** The tooltip's date, in full. */
function fullDate(label: unknown) {
  return new Date(`${String(label)}T00:00:00Z`).toLocaleDateString('en-AU', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function money(value: unknown, name: unknown) {
  const series =
    (RETURN_CONFIG as Record<string, { label: string; color: string }>)[String(name)] ??
    (VALUE_CONFIG as Record<string, { label: string; color: string }>)[String(name)];
  return (
    <div className="flex w-full items-center justify-between gap-4">
      <span className="text-muted-foreground flex items-center gap-1.5">
        <span className="block h-3 w-3 rounded-sm" style={{ backgroundColor: series?.color }} />
        {series?.label ?? String(name)}
      </span>
      <span className="tabular-nums">{AUD.format(Number(value))}</span>
    </div>
  );
}
