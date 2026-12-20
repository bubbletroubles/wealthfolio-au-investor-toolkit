// The Performance chart's "Where it came from" view (design spec, "Performance report", Chart):
// a bar per month or financial year, stacked into capital gain, dividends and tax credits.
import {
  Bar,
  BarChart,
  CartesianGrid,
  ChartContainer,
  ChartTooltip,
  ReferenceLine,
  XAxis,
  YAxis,
  type ChartConfig,
} from '@wealthfolio/ui/chart';
import { useId } from 'react';
import { fyLabel, type PerformanceChange } from '../../engine';
import { StatusChip } from '../shared/bits';
import { useNarrow } from '../shared/narrow';
import { valueDomain, valueLabels, valueTicks } from './chart-axis';
import { AUD, dateText, PLOT_HEIGHT } from './plot-format';

interface Part {
  key: 'capitalGain' | 'dividends' | 'taxCredits';
  label: string;
  color: string;
  /** Lines across the colour, so the parts differ in more than colour. */
  lines: 'none' | 'diagonal' | 'level';
}

const PARTS: Part[] = [
  { key: 'capitalGain', label: 'Capital gain', color: 'var(--chart-1)', lines: 'none' },
  { key: 'dividends', label: 'Dividends', color: 'var(--chart-2)', lines: 'diagonal' },
  { key: 'taxCredits', label: 'Tax credits', color: 'var(--chart-3)', lines: 'level' },
];

const CONFIG: ChartConfig = Object.fromEntries(
  PARTS.map((p) => [p.key, { label: p.label, color: p.color }]),
);

const month = (date: string) => dateText(date, { month: 'short', year: '2-digit' });

/** The months or financial years a bar covers: several when one had no price at its end. */
export function changeLabel(c: PerformanceChange): string {
  const [from, to] = c.by === 'month' ? [month(c.start), month(c.end)] : c.fys.map(fyLabel);
  return from === to ? to! : `${from} to ${to}`;
}

/**
 * The label under the bar ending on a date. Found by its date, not its place among the labels:
 * a narrow screen leaves some labels out.
 */
export const axisLabel = (changes: PerformanceChange[], end: string) => {
  const c = changes.find((x) => x.end === end);
  return c ? changeLabel(c) : '';
};

/** The days a bar covers, said when they aren't the whole of its months or years. */
export function changeDays(c: PerformanceChange): string | null {
  if (c.whole) return null;
  const day = (d: string) => dateText(d, { day: 'numeric', month: 'short', year: 'numeric' });
  const days = c.start === c.end ? day(c.end) : `${day(c.start)} to ${day(c.end)}`;
  return `${days} (part ${c.by === 'month' ? 'month' : 'year'})`;
}

/** The value axis's range: the gains stacked up and the losses stacked down, and zero. */
export function barsDomain(changes: PerformanceChange[]) {
  const stack = (c: PerformanceChange, sign: 1 | -1) =>
    PARTS.reduce((sum, p) => sum + sign * Math.max(0, sign * c[p.key]), 0);
  return valueDomain([0, ...changes.flatMap((c) => [stack(c, 1), stack(c, -1)])]);
}

export function PerformanceBars({ changes }: { changes: PerformanceChange[] }) {
  const id = useId();
  const narrow = useNarrow();
  const domain = barsDomain(changes);
  const ticks = valueTicks(...domain);
  return (
    <>
      <div className={narrow ? '-mx-2' : '-mx-4'} style={PLOT_HEIGHT} aria-hidden="true">
        <ChartContainer config={CONFIG} className="h-full w-full">
          <BarChart
            data={changes}
            stackOffset="sign"
            margin={{ top: 12, left: 0, right: 0, bottom: 0 }}
            // Nothing in it to reach by keyboard: the table after it has every figure.
            accessibilityLayer={false}
          >
            <defs>
              {PARTS.map((p) => (
                <PartPattern key={p.key} part={p} id={`${p.key}-${id}`} />
              ))}
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.5} />
            <XAxis
              dataKey="end"
              tickFormatter={(end: string) => axisLabel(changes, end)}
              tickLine={false}
              axisLine={false}
              minTickGap={8}
              // Clear of the value labels, which are inside the plot.
              padding={{ left: narrow ? 40 : 56, right: 8 }}
            />
            <YAxis
              mirror
              tickFormatter={valueLabels(ticks)}
              tickLine={false}
              axisLine={false}
              dy={-8}
              domain={domain}
              ticks={ticks}
              interval={0}
            />
            <ChartTooltip
              cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
              content={({ active, payload }) => (
                <ChangeTooltip
                  change={
                    active ? (payload?.[0]?.payload as PerformanceChange | undefined) : undefined
                  }
                />
              )}
            />
            {PARTS.map((p) => (
              <Bar
                key={p.key}
                dataKey={p.key}
                stackId="change"
                fill={p.lines === 'none' ? p.color : `url(#${p.key}-${id})`}
                maxBarSize={narrow ? 16 : 40}
                isAnimationActive={false}
              />
            ))}
            <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
          </BarChart>
        </ChartContainer>
      </div>
      <ChangesTable changes={changes} />
    </>
  );
}

/** A part's colour with its lines across it, in the page's background colour. */
function PartPattern({ part, id }: { part: Part; id: string }) {
  if (part.lines === 'none') return null;
  return (
    <pattern
      id={id}
      width="6"
      height="6"
      patternUnits="userSpaceOnUse"
      patternTransform={part.lines === 'diagonal' ? 'rotate(45)' : undefined}
    >
      <rect width="6" height="6" style={{ fill: part.color }} />
      <line x1="0" x2="6" y1="1" y2="1" strokeWidth="1.5" style={{ stroke: 'var(--background)' }} />
    </pattern>
  );
}

/** The same figures for a screen reader, which can't read the bars. */
function ChangesTable({ changes }: { changes: PerformanceChange[] }) {
  return (
    <table className="sr-only" aria-label="Where the return came from">
      <thead>
        <tr>
          <th scope="col">Period</th>
          {PARTS.map((p) => (
            <th key={p.key} scope="col">
              {p.label}
            </th>
          ))}
          <th scope="col">Total return</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.end}>
            <th scope="row">{[changeLabel(c), changeDays(c)].filter(Boolean).join(', ')}</th>
            {PARTS.map((p) => (
              <td key={p.key}>{AUD.format(c[p.key])}</td>
            ))}
            <td>{AUD.format(c.totalReturn)}</td>
            <td>
              <StatusChip status={c.status} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ChangeTooltip({ change }: { change: PerformanceChange | undefined }) {
  if (!change) return null;
  const days = changeDays(change);
  return (
    <div className="bg-popover text-popover-foreground pointer-events-none space-y-1.5 rounded-md border p-2 text-xs shadow-md">
      <p className="text-muted-foreground">{changeLabel(change)}</p>
      {days && <p className="text-muted-foreground">{days}</p>}
      {PARTS.map((p) => (
        <div key={p.key} className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground flex items-center gap-1.5">
            <Swatch part={p} />
            {p.label}
          </span>
          <span className="font-semibold tabular-nums">{AUD.format(change[p.key])}</span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-4 border-t pt-1.5">
        <span className="text-muted-foreground">Total return</span>
        <span className="font-semibold tabular-nums">{AUD.format(change.totalReturn)}</span>
      </div>
      {change.status !== 'confirmed' && <StatusChip status={change.status} />}
    </div>
  );
}

/** A small square filled as the bars are. */
function Swatch({ part }: { part: Part }) {
  const id = useId();
  return (
    <svg width="12" height="12" aria-hidden="true">
      <defs>
        <PartPattern part={part} id={id} />
      </defs>
      <rect
        width="12"
        height="12"
        rx="2"
        style={{ fill: part.lines === 'none' ? part.color : `url(#${id})` }}
      />
    </svg>
  );
}

export function BarsLegend() {
  return (
    <ul
      aria-label="Legend"
      className="text-muted-foreground flex flex-wrap items-center justify-center gap-4 text-xs"
    >
      {PARTS.map((p) => (
        <li key={p.key} className="flex items-center gap-1.5">
          <Swatch part={p} />
          {p.label}
        </li>
      ))}
    </ul>
  );
}
