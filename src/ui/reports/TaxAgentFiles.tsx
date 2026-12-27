import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@wealthfolio/ui';
import {
  cgtScheduleReport,
  costBaseRegisterReport,
  fyLabel,
  incomeScheduleReport,
  labelSummaryReport,
  returnByHoldingReport,
  type CsvReport,
  type Parcel,
  type ReportContext,
  type TaxYearResult,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { StatusChip } from '../shared/bits';
import { useNarrow } from '../shared/narrow';
import { reportContext, useSaveCsv } from './ReportFrame';

interface Props {
  adapter: DataAdapter;
  years: TaxYearResult[];
  /** Parcels in this taxpayer's accounts. */
  parcels: Parcel[];
  accounts: { id: string; name: string }[];
  /** Today in the portfolio's time zone. */
  today: string;
}

const EXPORTS: {
  id: string;
  label: string;
  build: (y: TaxYearResult, parcels: Parcel[], ctx: ReportContext, today: string) => CsvReport;
}[] = [
  {
    id: 'labels',
    label: 'Tax return label summary',
    build: (y, _p, c) => labelSummaryReport(y, c),
  },
  {
    id: 'holdings',
    label: 'Tax return by holding',
    build: (y, _p, c) => returnByHoldingReport(y, c),
  },
  { id: 'cgt', label: 'CGT schedule', build: (y, _p, c) => cgtScheduleReport(y, c) },
  { id: 'income', label: 'Income schedule', build: (y, _p, c) => incomeScheduleReport(y, c) },
  {
    id: 'register',
    label: 'Cost base register (held now)',
    build: (y, p, c, today) => costBaseRegisterReport(y, p, c, today),
  },
];

/** Year exports for the accountant (design spec, "Reports and exports"). */
export function TaxAgentFiles({ adapter, years, parcels, accounts, today }: Props) {
  const { save, message } = useSaveCsv(adapter);
  const narrow = useNarrow();
  if (years.length === 0)
    return (
      <p className="text-muted-foreground p-6 text-sm">No tax events in this financial year.</p>
    );
  return (
    <div className="space-y-3">
      {years.map((y) => (
        <Card key={y.taxpayer.id}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {y.taxpayer.name} · {fyLabel(y.fy)}
              <Badge variant={y.status === 'confirmed' ? 'success-subtle' : 'warning'}>
                {y.status === 'confirmed' ? 'Ready' : 'Draft'}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-muted-foreground text-sm">
              CSV files for your tax agent. While any figure is <StatusChip status="estimated" /> or{' '}
              <StatusChip status="needs_review" />, each file is marked DRAFT at the top. Every file
              ends with the disclaimer and the date the tax rules were last reviewed.
            </p>
            <div className="flex flex-wrap gap-2">
              {EXPORTS.map((e) => (
                <Button
                  key={e.id}
                  variant="outline"
                  size="sm"
                  // A long name wraps rather than running off a phone.
                  className={narrow ? 'h-auto max-w-full whitespace-normal' : undefined}
                  onClick={() => save(e.build(y, parcels, reportContext(accounts), today))}
                >
                  {e.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      ))}
      {message && <p className="text-sm">{message}</p>}
    </div>
  );
}
