// The Performance chart's plot and legend (design spec, "Performance report", Chart): total
// return, or market value against the money put in. Its third view is PerformanceBars.tsx.
import {
  Area,
  CartesianGrid,
  ChartContainer,
  ChartTooltip,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
  type ChartConfig,
} from '@wealthfolio/ui/chart';
import { useId, useMemo } from 'react';
import type { ChartRange, PerformancePoint } from '../../engine';
import { useNarrow } from '../shared/narrow';
import { dateTicks, valueDomain, valueLabels, valueTicks } from './chart-axis';
import { AUD, dateText, PLOT_HEIGHT } from './plot-format';

export type ChartView = 'return' | 'value';

interface Series {
  key: 'totalReturn' | 'marketValue' | 'valueWithIncome' | 'invested';
  label: string;
  color: string;
  mark: 'area' | 'line' | 'dashed';
}

// Wealthfolio's theme colours: its dashboard's line colour for the main series (a return
// under zero is --loss, as there) and its muted text colour, dashed, for the comparison.
const MAIN = 'var(--investments, var(--gain))';
const MUTED = 'var(--muted-foreground)';

const SERIES: Record<ChartView, Series[]> = {
  return: [{ key: 'totalReturn', label: 'Total return', color: 'var(--gain)', mark: 'area' }],
  value: [
    { key: 'marketValue', label: 'Market value', color: MAIN, mark: 'area' },
    {
      key: 'valueWithIncome',
      label: 'Value plus income',
      color: 'var(--chart-7)',
      mark: 'line',
    },
    { key: 'invested', label: 'Money put in', color: MUTED, mark: 'dashed' },
  ],
};

const CONFIG: ChartConfig = Object.fromEntries(
  [...SERIES.return, ...SERIES.value].map((s) => [s.key, { label: s.label, color: s.color }]),
);

/**
 * A point as drawn: a date with an unpriced holding has no value or return, so the chart
 * breaks there instead of drawing the holding's $0 as a loss. Money put in needs no price.
 */
export function withGap(pt: PerformancePoint) {
  if (pt.unpriced.length === 0) return pt;
  return {
    ...pt,
    marketValue: null,
    valueWithIncome: null,
    capitalGain: null,
    dividends: null,
    taxCredits: null,
    totalReturn: null,
  };
}

/** The value axis's range: every value drawn, money put in on a date with a gap included. */
export function drawnDomain(plotted: ReturnType<typeof withGap>[], view: ChartView) {
  return valueDomain([
    // A return is measured from zero, so zero is always in view.
    ...(view === 'return' ? [0] : []),
    ...plotted.flatMap((pt) => SERIES[view].map((s) => pt[s.key]).filter((v) => v != null)),
  ]);
}

export function PerformancePlot({
  points,
  view,
  range,
}: {
  points: PerformancePoint[];
  view: ChartView;
  range: ChartRange;
}) {
  const id = useId();
  const narrow = useNarrow();
  const plotted = useMemo(() => points.map(withGap), [points]);
  const [main, ...others] = SERIES[view];
  // Where zero falls between the main line's highest and lowest points, from the top: the
  // line and its fill change from gain to loss colour there.
  const zero = useMemo(() => {
    const values = points.filter((pt) => !pt.unpriced.length).map((pt) => pt[main!.key]);
    const max = Math.max(0, ...values);
    const min = Math.min(0, ...values);
    return max === min ? 1 : max / (max - min);
  }, [points, main]);
  const lossOnly = zero === 0;
  const crosses = zero > 0 && zero < 1;
  const color = lossOnly ? 'var(--loss)' : main!.color;
  // On the side of the money put in away from the market value, so the lines don't cross it.
  const latest = points.at(-1);
  const investedBelow = latest == null || latest.invested <= latest.marketValue;
  const domain = useMemo(() => drawnDomain(plotted, view), [plotted, view]);
  const ticks = valueTicks(...domain);
  // Short ranges label days; longer ones months and years.
  const byDay = range === '1M' || range === '3M';
  const tick = (d: string) =>
    dateText(d, byDay ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' });

  return (
    // To both edges of the page: the margins undo PageContent's padding (px-2, md:px-4). Not
    // 100vw, which counts the scrollbar and would push the latest value under it.
    <div className={narrow ? '-mx-2' : '-mx-4'} style={PLOT_HEIGHT}>
      <ChartContainer config={CONFIG} className="h-full w-full">
        <ComposedChart data={plotted} margin={{ top: 12, left: 0, right: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={`fill-${id}`} x1="0" y1="0" x2="0" y2="1">
              {crosses ? (
                <>
                  <stop offset="0%" stopColor={color} stopOpacity={0.28} />
                  <stop offset={zero} stopColor={color} stopOpacity={0.04} />
                  <stop offset={zero} stopColor="var(--loss)" stopOpacity={0.04} />
                  <stop offset="100%" stopColor="var(--loss)" stopOpacity={0.28} />
                </>
              ) : (
                <>
                  <stop offset="0%" stopColor={color} stopOpacity={lossOnly ? 0.04 : 0.28} />
                  <stop offset="100%" stopColor={color} stopOpacity={lossOnly ? 0.28 : 0.04} />
                </>
              )}
            </linearGradient>
            <linearGradient id={`stroke-${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset={zero} stopColor={color} />
              <stop offset={zero} stopColor="var(--loss)" />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.5} />
          <XAxis
            dataKey="date"
            tickFormatter={tick}
            tickLine={false}
            axisLine={false}
            ticks={dateTicks(
              points.map((pt) => pt.date),
              byDay ? 'day' : 'month',
              narrow ? 4 : 12,
            )}
            interval={0}
          />
          <YAxis
            // Inside the plot, so the chart itself reaches the edge.
            mirror
            tickFormatter={valueLabels(ticks)}
            tickLine={false}
            axisLine={false}
            // Above its gridline.
            dy={-8}
            domain={domain}
            ticks={ticks}
            interval={0}
          />
          {view === 'return' && (
            <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
          )}
          <ChartTooltip
            cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
            content={({ active, payload }) => (
              <PointTooltip
                point={active ? (payload?.[0]?.payload as PerformancePoint | undefined) : undefined}
                view={view}
              />
            )}
          />
          {others.map((s) => (
            <Line
              key={s.key}
              dataKey={s.key}
              type={s.key === 'invested' ? 'stepAfter' : 'monotone'}
              stroke={s.color}
              strokeWidth={1.5}
              strokeDasharray={s.mark === 'dashed' ? '5 5' : undefined}
              dot={false}
              activeDot={false}
              isAnimationActive={false}
              label={
                s.key === 'invested'
                  ? (l: { x?: number | string; y?: number | string; index?: number }) =>
                      l.index === plotted.length - 1 ? (
                        <LineLabel x={Number(l.x)} y={Number(l.y)} below={investedBelow}>
                          {s.label}
                        </LineLabel>
                      ) : (
                        <g />
                      )
                  : undefined
              }
            />
          ))}
          <Area
            key={main!.key}
            dataKey={main!.key}
            type="monotone"
            stroke={crosses ? `url(#stroke-${id})` : color}
            strokeWidth={2}
            fill={`url(#fill-${id})`}
            fillOpacity={1}
            activeDot={{ r: 4, fill: 'var(--foreground)', stroke: 'var(--background)' }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>
    </div>
  );
}

/** A line's name at its right-hand end, outlined so a line behind it doesn't hide it. */
export function LineLabel({
  x,
  y,
  below,
  children,
}: {
  x: number;
  y: number;
  below: boolean;
  children: string;
}) {
  return (
    <text
      x={x - 8}
      y={below ? y + 16 : y - 8}
      textAnchor="end"
      className="text-xs"
      style={{
        fill: 'var(--muted-foreground)',
        stroke: 'var(--background)',
        strokeWidth: 3,
        paintOrder: 'stroke',
      }}
    >
      {children}
    </text>
  );
}

/** Every figure for the date under the pointer, the chart's own series first. */
function PointTooltip({ point, view }: { point: PerformancePoint | undefined; view: ChartView }) {
  if (!point || point.unpriced.length > 0) return null;
  const rows: { label: string; value: number; series?: Series }[] = SERIES[view].map((s) => ({
    label: s.label,
    value: point[s.key],
    series: s,
  }));
  if (view === 'return')
    rows.push(
      { label: 'Capital gain', value: point.capitalGain },
      { label: 'Dividends', value: point.dividends },
      { label: 'Tax credits', value: point.taxCredits },
    );
  return (
    <div className="bg-popover text-popover-foreground pointer-events-none space-y-1.5 rounded-md border p-2 text-xs shadow-md">
      <p className="text-muted-foreground">
        {dateText(point.date, { day: 'numeric', month: 'short', year: 'numeric' })}
      </p>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground flex items-center gap-1.5">
            {r.series ? (
              <Key series={r.series} loss={r.series.key === 'totalReturn' && r.value < 0} />
            ) : (
              <span className="block w-4" />
            )}
            {r.label}
          </span>
          <span className="font-semibold tabular-nums">{AUD.format(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** A short stroke like the series' own line. */
function Key({ series, loss = false }: { series: Series; loss?: boolean }) {
  return (
    <svg width="16" height="2" aria-hidden="true">
      <line
        x1="0"
        x2="16"
        y1="1"
        y2="1"
        strokeWidth="2"
        strokeDasharray={series.mark === 'dashed' ? '4 2' : undefined}
        style={{ stroke: loss ? 'var(--loss)' : series.color }}
      />
    </svg>
  );
}

/** The chart's legend, drawn from the colours the marks use. */
export function Legend({ view }: { view: ChartView }) {
  return (
    <ul
      aria-label="Legend"
      className="text-muted-foreground flex flex-wrap items-center justify-center gap-4 text-xs"
    >
      {SERIES[view].map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <Key series={s} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}
