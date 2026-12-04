import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@wealthfolio/ui';
import { useState } from 'react';
import {
  cgtScheduleReport,
  costBaseRegisterReport,
  fyLabel,
  incomeScheduleReport,
  labelSummaryReport,
  type CsvReport,
  type Parcel,
  type ReportContext,
  type TaxYearResult,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { RULES_REVIEWED, StatusChip } from '../shared/bits';

/** Footer on every export (CLAUDE.md, "Not tax advice"; design spec, "Disclaimer placement"). */
export const EXPORT_FOOTER = [
  'Not tax or financial advice. Australian Investor Toolkit is a free calculation aid that gives general information only. It is provided as is, with no guarantee that it is complete or correct, and it may contain errors. Check every figure against your statements and get advice from a registered tax agent before you lodge.',
  `Tax rules last reviewed ${RULES_REVIEWED.date} for the ${RULES_REVIEWED.fy} financial year. The CGT rules that start on 1 July 2027 are not applied yet.`,
  'Confirmed means the add-on has the data it needs, not that the figure is right for your circumstances. Estimated and Needs review figures must not be lodged as they are.',
];

interface Props {
  adapter: DataAdapter;
  years: TaxYearResult[];
  /** Parcels in this taxpayer's accounts. */
  parcels: Parcel[];
  accounts: { id: string; name: string }[];
}

const EXPORTS: {
  id: string;
  label: string;
  build: (y: TaxYearResult, parcels: Parcel[], ctx: ReportContext) => CsvReport;
}[] = [
  {
    id: 'labels',
    label: 'Tax return label summary',
    build: (y, _p, c) => labelSummaryReport(y, c),
  },
  { id: 'cgt', label: 'CGT schedule', build: (y, _p, c) => cgtScheduleReport(y, c) },
  { id: 'income', label: 'Income schedule', build: (y, _p, c) => incomeScheduleReport(y, c) },
  {
    id: 'register',
    label: 'Cost base register (held now)',
    build: (y, p, c) => costBaseRegisterReport(y, p, c),
  },
];

/** Year exports for the accountant (design spec, "Reports and exports"). */
export function ReportsTab({ adapter, years, parcels, accounts }: Props) {
  const [message, setMessage] = useState<string | null>(null);
  if (years.length === 0)
    return (
      <p className="text-muted-foreground p-6 text-sm">No tax events in this financial year.</p>
    );
  const ctx = (): ReportContext => ({
    accountName: (id) => accounts.find((a) => a.id === id)?.name ?? id,
    footer: EXPORT_FOOTER,
    generatedAt: new Date().toISOString(),
  });
  const save = async (report: CsvReport) => {
    setMessage(null);
    try {
      const saved = await adapter.saveFile(report.csv, report.fileName);
      setMessage(saved ? `Saved ${report.fileName}.` : null);
    } catch (e) {
      setMessage(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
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
                  onClick={() => save(e.build(y, parcels, ctx()))}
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
