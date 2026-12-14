// What every report screen shares: the card with its CSV button, saving through the host's
// save dialog, the export footer and small table cells.
import { Button, Card, CardContent, CardHeader, CardTitle, TableCell } from '@wealthfolio/ui';
import { type ReactNode, useState } from 'react';
import type { CsvReport, ReportContext } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money, RULES_REVIEWED } from '../shared/bits';

const DISCLAIMER =
  'Not tax or financial advice. Australian Investor Toolkit is a free calculation aid that gives general information only. It is provided as is, with no guarantee that it is complete or correct, and it may contain errors. Check every figure against your statements and get advice from a registered tax agent before you lodge.';
const STATUS_MEANING =
  'Confirmed means the add-on has the data it needs, not that the figure is right for your circumstances. Estimated and Needs review figures must not be lodged as they are.';
const reviewed = (rules2027: string) =>
  `Tax rules last reviewed ${RULES_REVIEWED.date} for the ${RULES_REVIEWED.fy} financial year. ${rules2027}`;

/** Footer on every export (CLAUDE.md, "Not tax advice"; design spec, "Disclaimer placement"). */
export const EXPORT_FOOTER = [
  DISCLAIMER,
  reviewed('The CGT rules that start on 1 July 2027 are not applied yet.'),
  STATUS_MEANING,
];

/** The unrealised CGT export applies the 2027 rules, so its footer says which. */
export const UNREALISED_FOOTER = [
  DISCLAIMER,
  reviewed(
    'For dates from 1 July 2027 the CGT rules that start then are applied, except CPI indexation of post-2027 gains.',
  ),
  STATUS_MEANING,
];

export function reportContext(
  accounts: { id: string; name: string }[],
  footer: string[] = EXPORT_FOOTER,
): ReportContext {
  return {
    accountName: (id) => accounts.find((a) => a.id === id)?.name ?? id,
    footer,
    generatedAt: new Date().toISOString(),
  };
}

/** Saves a CSV through the host's save dialog and says what happened. */
export function useSaveCsv(adapter: DataAdapter) {
  const [message, setMessage] = useState<string | null>(null);
  const save = async (report: CsvReport) => {
    setMessage(null);
    try {
      const saved = await adapter.saveFile(report.csv, report.fileName);
      setMessage(saved ? `Saved ${report.fileName}.` : null);
    } catch (e) {
      setMessage(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return { save, message };
}

/** A report: title, a line on what it shows, a CSV button and the table. */
export function ReportCard({
  title,
  description,
  controls,
  onCsv,
  message,
  children,
}: {
  title: string;
  description: ReactNode;
  controls?: ReactNode;
  onCsv?: () => void;
  message?: string | null;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground text-sm">{description}</p>
        <div className="flex flex-wrap items-center gap-2">
          {controls}
          {onCsv && (
            <Button variant="outline" size="sm" onClick={onCsv}>
              Save as CSV
            </Button>
          )}
        </div>
        {message && <p className="text-sm">{message}</p>}
        {children}
      </CardContent>
    </Card>
  );
}

/** A right-aligned money cell, with an optional percentage under it. */
export function MoneyCell({ value, pct }: { value: number; pct?: number | null }) {
  return (
    <TableCell className="text-right">
      <Money value={value} />
      {pct != null && (
        <div className="text-muted-foreground text-xs tabular-nums">{(pct * 100).toFixed(2)}%</div>
      )}
    </TableCell>
  );
}

/** Notes behind Needs review figures, listed under a table. */
export function ReportNotes({ notes }: { notes: { who: string; text: string }[] }) {
  // Each once: the parcels of one holding often share a note.
  const unique = [...new Map(notes.map((n) => [`${n.who}:${n.text}`, n]))];
  if (unique.length === 0) return null;
  return (
    <ul className="text-muted-foreground space-y-1 text-sm">
      {unique.map(([key, n]) => (
        <li key={key}>
          <span className="font-medium">{n.who}:</span> {n.text}
        </li>
      ))}
    </ul>
  );
}
