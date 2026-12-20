// The top of AU Reports (design spec, "UI and screens"): which report, where Wealthfolio's own
// pages have their tabs, and a line saying what the figures can't be relied on for.
import { AnimatedToggleGroup, Button } from '@wealthfolio/ui';
import { becauseOf, type Issue } from '../../engine';
import type { Acknowledgement } from '../../store/annotations';
import { DisclaimerBanner, StatusChip } from '../shared/bits';

const REPORTS = [
  { value: 'performance', label: 'Performance' },
  { value: 'taxable', label: 'Taxable income' },
  { value: 'sold', label: 'Sold securities' },
  { value: 'unrealised', label: 'Unrealised CGT' },
  { value: 'files', label: 'Tax agent files' },
] as const;
export type ReportId = (typeof REPORTS)[number]['value'];

/** The report AU Reports opens on. */
export const FIRST_REPORT: ReportId = 'performance';

/** Which report to show: first on the toolbar's row, with the filters at its far end. */
export function ReportPicker({
  report,
  onReport,
  compact,
}: {
  report: ReportId;
  onReport: (r: ReportId) => void;
  compact: boolean;
}) {
  return (
    <div className="scrollbar-hide me-auto max-w-full overflow-x-auto">
      <AnimatedToggleGroup<ReportId>
        aria-label="Report"
        size={compact ? 'sm' : undefined}
        value={report}
        onValueChange={onReport}
        items={REPORTS.map((r) => ({ ...r }))}
      />
    </div>
  );
}

/**
 * Under the toolbar: the disclaimer, and how many figures still need data. The data is
 * entered in AU Investor; this page only reports, so it links there.
 */
export function ReportsNotice({
  ack,
  issues,
  onNeedsData,
}: {
  ack: Acknowledgement | undefined;
  /** This taxpayer's Needs data items: the chip opens them (design spec, "Why a figure needs review"). */
  issues: Issue[];
  onNeedsData: () => void;
}) {
  const issueCount = issues.length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <DisclaimerBanner ack={ack} plain />
      {issueCount > 0 && (
        <p className="text-muted-foreground text-xs">
          <StatusChip status="needs_review" reasons={becauseOf(...issues)} /> {issueCount}{' '}
          {issueCount === 1 ? 'item' : 'items'} to fix ·{' '}
          <Button variant="link" size="xs" className="h-auto p-0 text-xs" onClick={onNeedsData}>
            Open in AU Investor
          </Button>
        </p>
      )}
    </div>
  );
}
