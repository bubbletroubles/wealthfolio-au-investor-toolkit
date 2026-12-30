// The items of one kind, each with its fix: from the right on a wide screen, from the bottom on a
// phone, as Wealthfolio's Data Health opens an issue.
import { Button, Sheet, SheetContent, SheetHeader, SheetTitle } from '@wealthfolio/ui';
import { useEffect, useRef } from 'react';
import {
  fyLabel,
  issueKey,
  type Issue,
  type IssueCode,
  type Settings,
  type TaxActivity,
  taxpayerOfAccount,
} from '../../engine';
import { Money, StatusChip } from '../shared/bits';
import { FixProvider, IssueActions, IssueQuestion, useFixes } from '../shared/FixActions';
import { groupFix, INBOX_TITLES, ISSUE_KINDS, severityOf } from '../shared/fixes';
import { useNarrow } from '../shared/narrow';
import { CATEGORY, SEVERITY } from './InboxRow';

export function InboxSheet({
  code,
  issues,
  byActivity,
  settings,
  focus,
  open,
  onFixing,
  onClose,
}: {
  code: IssueCode;
  issues: Issue[];
  byActivity: Map<string, TaxActivity>;
  settings: Settings;
  /** The key of the item to mark and show in view. */
  focus?: string;
  /** False while a fix opened from here covers it. */
  open: boolean;
  /** An item's fix is opening: the sheet comes back to that item. */
  onFixing: (key: string) => void;
  onClose: () => void;
}) {
  const fixes = useFixes();
  const narrow = useNarrow();
  const severity = SEVERITY[severityOf(code)];
  const kind = ISSUE_KINDS[code];
  const group = groupFix(code);
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side={narrow ? 'bottom' : 'right'}
        className={
          narrow
            ? 'mx-1 max-h-[90dvh] overflow-y-auto rounded-t-4xl'
            : 'w-full overflow-y-auto sm:max-w-xl lg:max-w-2xl'
        }
      >
        <SheetHeader className="space-y-3">
          <div className="flex items-center gap-2 text-xs">
            <span className={`font-medium ${severity.text}`}>{severity.label}</span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">{CATEGORY[kind.category].label}</span>
          </div>
          <SheetTitle className="text-xl leading-tight">{INBOX_TITLES[code]}</SheetTitle>
          <p className="text-muted-foreground text-sm leading-relaxed">
            {kind.leaves === 'none' ? (
              kind.category === 'accounts' ? (
                'No figure is marked for these.'
              ) : (
                'No figure uses these.'
              )
            ) : (
              <>
                Until these are fixed, figures that depend on them can be{' '}
                <StatusChip status={kind.leaves} />.
              </>
            )}
          </p>
          {group && (
            <div>
              <Button variant="outline" size="sm" onClick={() => fixes.open(group.fix)}>
                {group.label}
              </Button>
            </div>
          )}
        </SheetHeader>
        <ul className="-mx-2 divide-y pt-4 pb-6">
          {issues.map((i) => {
            const key = issueKey(i);
            return (
              <FixProvider
                key={key}
                value={{
                  ...fixes,
                  open: (fix) => {
                    onFixing(key);
                    fixes.open(fix);
                  },
                }}
              >
                <Item
                  issue={i}
                  activity={i.activityId ? byActivity.get(i.activityId) : undefined}
                  settings={settings}
                  focused={key === focus}
                />
              </FixProvider>
            );
          })}
        </ul>
      </SheetContent>
    </Sheet>
  );
}

/** The taxpayer an item is for; none for one about a holding in anyone's accounts. */
function whoseItem(i: Issue, a: TaxActivity | undefined, settings: Settings) {
  const accountId = i.accountId ?? a?.accountId;
  return i.taxpayerId ?? (accountId && taxpayerOfAccount(settings, accountId));
}

function Item({
  issue: i,
  activity: a,
  settings,
  focused,
}: {
  issue: Issue;
  activity?: TaxActivity;
  settings: Settings;
  focused: boolean;
}) {
  const { accounts } = useFixes();
  const ref = useRef<HTMLLIElement>(null);
  // Scrolled to when it is opened or marked, not on every redraw, so the list doesn't jump back
  // to it while other items are fixed.
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [focused]);
  // Whose it is, when there are several taxpayers: the list has everyone's. An account still to be
  // given to someone is named instead.
  const taxpayer =
    settings.taxpayers.length > 1 && ISSUE_KINDS[i.code].category !== 'accounts'
      ? settings.taxpayers.find((t) => t.id === whoseItem(i, a, settings))?.name
      : undefined;
  // Also for a sale waiting on a CPI figure: two accounts can have the same sale.
  const account =
    ISSUE_KINDS[i.code].category === 'accounts' || i.code === 'cpi_missing'
      ? accounts.find((x) => x.id === i.accountId)?.name
      : undefined;
  const when = a?.date ?? (i.fy != null ? fyLabel(i.fy) : undefined);
  return (
    <li
      ref={ref}
      aria-current={focused ? 'true' : undefined}
      className={`flex items-start justify-between gap-3 px-2 py-3 ${focused ? 'bg-muted/50' : ''}`}
    >
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {account && <span className="font-medium">{account}</span>}
          {a?.symbol && <span className="font-medium">{a.symbol}</span>}
          {when && <span>{when}</span>}
          {taxpayer && <span className="text-muted-foreground">{taxpayer}</span>}
          {a && (
            <span className="text-muted-foreground">
              {a.type} {a.amount != null && <Money value={Math.abs(a.amount)} />}
            </span>
          )}
          {!a && i.activityId && (
            <span className="text-muted-foreground font-mono text-xs">{i.activityId}</span>
          )}
        </div>
        <p className="text-muted-foreground mt-0.5 text-xs">{i.message}</p>
        <IssueQuestion issue={i} />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <IssueActions issue={i} activity={a} />
      </div>
    </li>
  );
}
