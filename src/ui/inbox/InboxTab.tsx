// Needs data: everything blocking a confirmed report (design spec, "UI and screens").
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '@wealthfolio/ui';
import {
  fyLabel,
  issueKey,
  type Issue,
  type IssueCode,
  type Settings,
  type TaxActivity,
} from '../../engine';
import { useEffect, useRef } from 'react';
import { Money } from '../shared/bits';
import { IssueActions, IssueQuestion, useFixes } from '../shared/FixActions';
import { groupFix, INBOX_TITLES } from '../shared/fixes';
import { NO_YEARS_TICKED } from '../shared/year-ticks';

/** Needs data, grouped by kind; `focus` is the key of an item opened from elsewhere, shown in view. */
export function Inbox({
  issues,
  activities,
  settings,
  focus,
  noYears = false,
}: {
  issues: Issue[];
  /** Every year is unticked in the toolbar. */
  noYears?: boolean;
  activities: TaxActivity[];
  settings: Settings;
  focus?: string | null;
}) {
  const fixes = useFixes();
  // The item opened from a figure's panel is scrolled into view once, when it is opened, not on
  // every redraw, so the list doesn't jump back to it while other items are fixed.
  const focusedRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (focus != null) focusedRow.current?.scrollIntoView?.({ block: 'center' });
  }, [focus]);
  if (issues.length === 0)
    return (
      <p className="text-muted-foreground p-6 text-sm">
        {noYears ? NO_YEARS_TICKED : 'Nothing needs attention.'}
      </p>
    );
  const byId = new Map(activities.map((a) => [a.id, a]));
  const groups = new Map<IssueCode, Issue[]>();
  for (const i of issues) groups.set(i.code, [...(groups.get(i.code) ?? []), i]);
  return (
    <div className="space-y-3">
      {[...groups].map(([code, list]) => (
        <Card key={code}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {INBOX_TITLES[code] ?? list[0]!.message}{' '}
              <Badge variant="secondary">{list.length}</Badge>
              {(() => {
                const g = groupFix(code);
                return g ? (
                  <Button variant="link" size="sm" onClick={() => fixes.open(g.fix)}>
                    {g.label}
                  </Button>
                ) : null;
              })()}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableBody>
                {list.map((i) => {
                  const a = i.activityId ? byId.get(i.activityId) : undefined;
                  const focused = focus != null && issueKey(i) === focus;
                  return (
                    <TableRow
                      key={`${i.activityId ?? ''}-${i.annotationKey ?? ''}-${i.assetId ?? ''}-${i.fy ?? ''}-${i.taxpayerId ?? ''}`}
                      // An item opened from a figure's panel: shown in view and marked.
                      ref={focused ? focusedRow : undefined}
                      aria-current={focused ? 'true' : undefined}
                      className={focused ? 'bg-muted/50' : undefined}
                    >
                      <TableCell className="w-28">
                        {a?.date ?? (i.taxpayerId && i.fy != null ? fyLabel(i.fy) : '—')}
                        {/* A year's item belongs to one taxpayer: name them when there are several. */}
                        {!a && i.taxpayerId && settings.taxpayers.length > 1 && (
                          <div className="text-muted-foreground text-xs">
                            {settings.taxpayers.find((t) => t.id === i.taxpayerId)?.name}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="w-28 font-medium">{a?.symbol ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {a && (
                          <>
                            {a.type} {a.amount != null && <Money value={Math.abs(a.amount)} />}
                          </>
                        )}
                        {!a && i.activityId && (
                          <span className="font-mono text-xs">{i.activityId}</span>
                        )}
                        <div className="text-xs">{i.message}</div>
                        <IssueQuestion issue={i} />
                      </TableCell>
                      <TableCell className="w-28 text-right">
                        <IssueActions issue={i} activity={a} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
