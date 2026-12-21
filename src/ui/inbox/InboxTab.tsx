// Needs data: everything blocking a confirmed report, laid out as Wealthfolio's Data Health page
// (design spec, "Needs data"). Add-ons can't add checks to that page itself.
import { Button, cardSurfaceClassName, Icons, Spinner, useDateFormatting } from '@wealthfolio/ui';
import { useEffect, useMemo } from 'react';
import type { Issue, Settings, TaxActivity } from '../../engine';
import { severityOf, type Severity } from '../shared/fixes';
import type { InboxView } from '../shared/useFixOpener';
import { NO_YEARS_TICKED } from '../shared/year-ticks';
import { InboxRow, SEVERITY, SeverityDot } from './InboxRow';
import { InboxSheet } from './InboxSheet';
import { byKind, rowMessage } from './items';

const SEVERITIES: Severity[] = ['warning', 'info'];

export function Inbox({
  issues,
  total = issues.length,
  activities,
  settings,
  view,
  onView,
  covered = false,
  noYears = false,
  checkedAt,
  checking = false,
  onRefresh,
}: {
  /** The items the toolbar's filters leave. */
  issues: Issue[];
  /** How many there are without them. */
  total?: number;
  activities: TaxActivity[];
  settings: Settings;
  view: InboxView;
  onView: (v: InboxView) => void;
  /** Another sheet (a fix opened from here) is open, so this one waits until it closes. */
  covered?: boolean;
  /** Every year is unticked in the toolbar. */
  noYears?: boolean;
  /** When the figures were last worked out (a time in ms). */
  checkedAt: number;
  checking?: boolean;
  onRefresh: () => void;
}) {
  const byActivity = useMemo(() => new Map(activities.map((a) => [a.id, a])), [activities]);
  const kinds = useMemo(() => byKind(issues), [issues]);
  const opened = view.code && kinds.get(view.code);
  // Every item of the open kind is fixed: forget it, so one found later doesn't open the sheet.
  useEffect(() => {
    if (view.code && !opened) onView({ severity: view.severity });
  }, [view, opened, onView]);

  const rows = (s: Severity) => [...kinds].filter(([code]) => severityOf(code) === s);
  const counts = { warning: rows('warning').length, info: rows('info').length };
  // A severity with nothing left shows every row again, not an empty list.
  const severity = view.severity && counts[view.severity] > 0 ? view.severity : undefined;
  const shown = severity ? rows(severity) : SEVERITIES.flatMap(rows);
  // By the toolbar, whatever severity is chosen here.
  const hidden = total - issues.length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          {SEVERITIES.filter((s) => counts[s] > 0).map((s) => (
            <button
              key={s}
              type="button"
              aria-label={`${SEVERITY[s].label}: ${counts[s]}`}
              aria-pressed={severity === s}
              onClick={() => onView({ ...view, severity: severity === s ? undefined : s })}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all ${SEVERITY[s].chip} ${severity === s ? 'ring-2 ring-current ring-offset-1' : ''}`}
            >
              <SeverityDot severity={s} />
              <span>{counts[s]}</span>
              <span className="hidden sm:inline">{SEVERITY[s].label}</span>
            </button>
          ))}
          {severity && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground ms-1 h-7 px-2 text-xs"
              onClick={() => onView({ ...view, severity: undefined })}
            >
              Clear
            </Button>
          )}
        </div>
        <Updated at={checkedAt} busy={checking} onRefresh={onRefresh} />
      </div>
      <div className={cardSurfaceClassName}>
        {shown.length > 0 ? (
          <div className="divide-y">
            {shown.map(([code, list]) => (
              <InboxRow
                key={code}
                code={code}
                count={list.length}
                message={rowMessage(list, byActivity)}
                onOpen={() => onView({ ...view, code, focus: undefined })}
              />
            ))}
          </div>
        ) : total > 0 ? (
          <p className="text-muted-foreground p-6 text-sm">
            {noYears
              ? NO_YEARS_TICKED
              : `Nothing here with these filters. ${hidden} ${hidden === 1 ? 'item is' : 'items are'} hidden by them.`}
          </p>
        ) : (
          <NothingNeeded />
        )}
      </div>
      {shown.length > 0 && hidden > 0 && (
        <p className="text-muted-foreground text-xs">
          {`${hidden} more ${hidden === 1 ? 'item is' : 'items are'} hidden by the filters.`}
        </p>
      )}
      {view.code && opened && (
        <InboxSheet
          key={view.code}
          code={view.code}
          issues={opened}
          byActivity={byActivity}
          settings={settings}
          focus={view.focus}
          open={!covered}
          onFixing={(focus) => onView({ ...view, focus })}
          onClose={() => onView({ severity: view.severity })}
        />
      )}
    </div>
  );
}

function Updated({ at, busy, onRefresh }: { at: number; busy: boolean; onRefresh: () => void }) {
  const { formatTime } = useDateFormatting();
  return (
    <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
      <span>Updated {formatTime(at, { hour: '2-digit', minute: '2-digit' })}</span>
      <Button
        variant="ghost"
        size="sm"
        className="h-8"
        aria-label="Refresh"
        disabled={busy}
        onClick={onRefresh}
      >
        {busy ? <Spinner className="h-4 w-4" /> : <Icons.RefreshCw className="h-4 w-4" />}
      </Button>
    </div>
  );
}

/** As Data Health with no issues, without calling the figures right: only what is asked for is in. */
function NothingNeeded() {
  return (
    <div className="flex flex-col items-center justify-center py-20">
      <div className="text-success-subtle-foreground mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-current/15">
        <Icons.CheckCircle className="h-8 w-8" />
      </div>
      <h2 className="mb-2 text-lg font-semibold">Nothing needs data</h2>
      <p className="text-muted-foreground max-w-sm text-center text-sm">
        You have entered every detail the add-on asks for. Check the figures against your statements
        before you lodge.
      </p>
    </div>
  );
}
