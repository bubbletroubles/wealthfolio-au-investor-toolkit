// Reports (design spec, "Reports and exports"): the files for a tax agent, and the
// portfolio reports (performance, taxable income, sold securities, unrealised CGT).
import { Button } from '@wealthfolio/ui';
import { useMemo } from 'react';
import type {
  ChartRange,
  IncomeLine,
  Parcel,
  StatementResult,
  TaxActivity,
  Taxpayer,
  TaxYearResult,
  TransitionHolding,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { PerformanceReport } from './PerformanceReport';
import { SoldSecuritiesReport } from './SoldSecuritiesReport';
import { TaxableIncomeReport } from './TaxableIncomeReport';
import { TaxAgentFiles } from './TaxAgentFiles';
import { UnrealisedReport } from './UnrealisedReport';

export { EXPORT_FOOTER } from './ReportFrame';

type Shown = (accountId: string, assetId: string | null | undefined) => boolean;

interface Props {
  adapter: DataAdapter;
  /** This taxpayer's results for the chosen year. */
  years: TaxYearResult[];
  /** This taxpayer's results for every year (performance spans years). */
  allYears: TaxYearResult[];
  /** Parcels in this taxpayer's accounts. */
  parcels: Parcel[];
  /** Activities in this taxpayer's accounts. */
  activities: TaxActivity[];
  statements: StatementResult[];
  accounts: { id: string; name: string }[];
  /** The Account and Holding filters. Tax agent files always cover the whole taxpayer. */
  shown: Shown;
  fy: number | null;
  fyStart: string;
  /** The taxpayer, for the CGT discount and the 1 July 2027 rules; undefined is an individual. */
  taxpayer: Taxpayer | undefined;
  /** Holdings with their 30 June 2027 values, from the Parcels tab. */
  transition: TransitionHolding[];
  /** The Account and Holding filters in words (null when off), for headings and file names. */
  filter: string | null;
  /** Today in the portfolio's time zone. */
  today: string;
  /** The report shown; App keeps it, since the toolbar's Year slot follows it. */
  report: ReportId;
  onReport: (r: ReportId) => void;
  /** The Performance report's period, kept while other screens are open. */
  range: ChartRange;
  onRange: (r: ChartRange) => void;
}

const REPORTS = [
  { id: 'files', label: 'Files for your tax agent' },
  { id: 'performance', label: 'Performance' },
  { id: 'taxable', label: 'Taxable income' },
  { id: 'sold', label: 'Sold securities' },
  { id: 'unrealised', label: 'Unrealised CGT' },
] as const;
export type ReportId = (typeof REPORTS)[number]['id'];

const INDIVIDUAL = { entity: 'individual' } as const;

/** A year's result narrowed to the filtered accounts and holdings. */
function narrow(y: TaxYearResult, shown: Shown): TaxYearResult {
  return {
    ...y,
    disposals: y.disposals.filter((d) => shown(d.accountId, d.assetId)),
    income: y.income.filter((i) => shown(i.accountId, i.assetId)),
    statements: y.statements.filter((s) => shown(s.statement.accountId, s.statement.assetId)),
  };
}

export function ReportsTab(p: Props) {
  const { shown, today, report } = p;
  // Who and what the reports cover, for headings and file names.
  const scope = [p.taxpayer?.name ?? 'Portfolio', p.filter].filter(Boolean).join(', ');
  const year = useMemo(
    () => (p.years[0] ? narrow(p.years[0], shown) : undefined),
    [p.years, shown],
  );
  const activities = useMemo(
    () => p.activities.filter((a) => shown(a.accountId, a.assetId)),
    [p.activities, shown],
  );
  const income = useMemo<IncomeLine[]>(
    () => p.allYears.flatMap((y) => y.income).filter((i) => shown(i.accountId, i.assetId)),
    [p.allYears, shown],
  );
  const statements = useMemo(
    () => p.statements.filter((s) => shown(s.statement.accountId, s.statement.assetId)),
    [p.statements, shown],
  );
  const transitionValues = useMemo(
    () =>
      Object.fromEntries(
        p.transition.flatMap((h) =>
          h.snapshot
            ? [
                [
                  h.assetId,
                  { valuePerUnitAud: h.snapshot.valuePerUnitAud, status: h.snapshot.status },
                ],
              ]
            : [],
        ),
      ),
    [p.transition],
  );
  const parcels = useMemo(
    () => p.parcels.filter((x) => shown(x.accountId, x.assetId)),
    [p.parcels, shown],
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Report">
        {REPORTS.map((r) => (
          <Button
            key={r.id}
            size="sm"
            variant={report === r.id ? 'default' : 'outline'}
            aria-pressed={report === r.id}
            onClick={() => p.onReport(r.id)}
          >
            {r.label}
          </Button>
        ))}
      </div>
      {report === 'files' && (
        <TaxAgentFiles
          adapter={p.adapter}
          years={p.years}
          parcels={p.parcels}
          accounts={p.accounts}
        />
      )}
      {report === 'performance' && (
        <PerformanceReport
          adapter={p.adapter}
          activities={activities}
          income={income}
          statements={statements}
          fyStart={p.fyStart}
          today={today}
          scope={scope}
          accounts={p.accounts}
          range={p.range}
          onRange={p.onRange}
        />
      )}
      {report === 'taxable' && (
        <TaxableIncomeReport
          adapter={p.adapter}
          year={year}
          accounts={p.accounts}
          filter={p.filter}
        />
      )}
      {report === 'sold' && (
        <SoldSecuritiesReport
          adapter={p.adapter}
          year={year}
          accounts={p.accounts}
          filter={p.filter}
        />
      )}
      {report === 'unrealised' && (
        <UnrealisedReport
          adapter={p.adapter}
          parcels={parcels}
          taxpayer={p.taxpayer ?? INDIVIDUAL}
          transitionValues={transitionValues}
          today={today}
          scope={scope}
          accounts={p.accounts}
        />
      )}
    </div>
  );
}
