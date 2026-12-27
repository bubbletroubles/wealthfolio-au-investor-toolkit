// Why a figure needs review (design spec, "Why a figure needs review"): Needs review is a button
// that opens a panel listing the figure's reasons, each with a way to its fix. A popover on a
// wide screen; on a phone, a sheet from the bottom of the screen.
import {
  Badge,
  Button,
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@wealthfolio/ui';
import { type ReactNode, useState } from 'react';
import { issueKey, reasonKey, type ReviewReason } from '../../engine';
import {
  FixProvider,
  IssueActions,
  IssueQuestion,
  useOptionalFixes,
  type FixContextValue,
} from './FixActions';
import { canDelete, fixesFor, groupFix, INBOX_TITLES, INLINE_CODES } from './fixes';
import { useNarrow } from './narrow';

/** The most reasons a panel lists at first; Show all lists the rest. */
export const MAX_REASONS = 10;

const TITLE = 'Why this needs review';

/** The Needs review chip: a button opening the panel when the figure says why, else a plain label. */
export function ReviewChip({ reasons, label }: { reasons?: ReviewReason[]; label: string }) {
  const fixes = useOptionalFixes();
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const chip = <Badge variant="warning-subtle">{label}</Badge>;
  if (!fixes || !reasons?.length) return chip;
  // A fix opens with the panel closed, so it isn't left over the sheet or editor it opens.
  const closing: FixContextValue = {
    ...fixes,
    open: (fix) => {
      setOpen(false);
      fixes.open(fix);
    },
  };
  const body = (
    <FixProvider value={closing}>
      <ReviewReasons reasons={reasons} onLeave={() => setOpen(false)} />
    </FixProvider>
  );
  const trigger = 'cursor-pointer rounded-full';
  if (narrow)
    return (
      <Contained>
        <button type="button" className={trigger} onClick={() => setOpen(true)}>
          {chip}
        </button>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" className="mx-1 max-h-[90dvh] overflow-y-auto rounded-t-4xl">
            <SheetHeader>
              <SheetTitle>{TITLE}</SheetTitle>
            </SheetHeader>
            <div className="pb-6">{body}</div>
          </SheetContent>
        </Sheet>
      </Contained>
    );
  return (
    <Contained>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className={trigger}>{chip}</PopoverTrigger>
        <PopoverContent align="start" className="max-h-96 w-96 overflow-y-auto">
          <PopoverHeader>
            <PopoverTitle>{TITLE}</PopoverTitle>
          </PopoverHeader>
          {body}
        </PopoverContent>
      </Popover>
    </Contained>
  );
}

/**
 * Keeps the chip's clicks and keys, and its panel's (React passes events from a portal to the
 * parents of the component that drew it), from reaching a row that opens on a click or a key,
 * such as a parcel in the Parcels table. A key still presses the chip itself.
 */
function Contained({ children }: { children: ReactNode }) {
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <span className="inline-flex" onClick={stop} onKeyDown={stop}>
      {children}
    </span>
  );
}

/**
 * The reasons, each once, grouped by holding when they cover more than one (a total or a tax
 * return label), at most MAX_REASONS until the rest are asked for.
 */
export function ReviewReasons({
  reasons,
  onLeave,
}: {
  reasons: ReviewReason[];
  /** Called before a link that leaves the add-on for a page of Wealthfolio's. */
  onLeave: () => void;
}) {
  const f = useOptionalFixes()!;
  // Every reason the whole list holds, once asked for: the rest may not be in Needs data (a
  // missing price isn't an item there).
  const [all, setAll] = useState(false);
  const assetOf = (r: ReviewReason): string | null => {
    if (r.kind !== 'issue') return r.assetId ?? null;
    const a = r.issue.activityId ? f.activities.get(r.issue.activityId) : undefined;
    return r.issue.assetId ?? a?.assetId ?? null;
  };
  const symbols = new Map<string, string>();
  for (const a of f.activities.values())
    if (a.assetId && a.symbol && !symbols.has(a.assetId)) symbols.set(a.assetId, a.symbol);
  const shown = all ? reasons : reasons.slice(0, MAX_REASONS);
  const groups = new Map<string | null, ReviewReason[]>();
  for (const r of shown) {
    const k = assetOf(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const named = groups.size > 1;
  const more = reasons.length - shown.length;
  return (
    <div className="space-y-4 text-sm">
      {[...groups].map(([assetId, list]) => (
        <section key={assetId ?? ''} className="space-y-3">
          {named && (
            <h3 className="text-muted-foreground text-xs font-medium uppercase">
              {assetId ? (symbols.get(assetId) ?? assetId) : 'Other'}
            </h3>
          )}
          <ul className="space-y-3">
            {list.map((r) => (
              <li key={reasonKey(r)} className="space-y-1">
                <Reason reason={r} onLeave={onLeave} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more > 0 && (
        <p className="text-muted-foreground">
          And {more} more.{' '}
          <Button variant="link" size="sm" onClick={() => setAll(true)}>
            Show all {reasons.length}
          </Button>
        </p>
      )}
    </div>
  );
}

/** In place of the way to a fix, while the sheet the panel is in has unsaved changes. */
function Unsaved({ note }: { note: string }) {
  return <p className="text-muted-foreground pt-1 text-xs italic">{note}</p>;
}

function Reason({ reason: r, onLeave }: { reason: ReviewReason; onLeave: () => void }) {
  const f = useOptionalFixes()!;
  const leave = (go: () => Promise<void>) => {
    onLeave();
    void go();
  };
  // Wealthfolio lists missing prices and exchange rates across every holding there.
  const dataHealth = (
    <Button variant="link" size="sm" onClick={() => leave(() => f.adapter.openDataHealth())}>
      See all in Data Health
    </Button>
  );
  switch (r.kind) {
    case 'issue': {
      const i = r.issue;
      const a = i.activityId ? f.activities.get(i.activityId) : undefined;
      const group = groupFix(i.code, [i]);
      // An item with no fix of its own in the add-on opens Needs data on it.
      const nowhere =
        !INLINE_CODES.has(i.code) && !group && !canDelete(i, a) && fixesFor(i, a).length === 0;
      return (
        <>
          <p className="font-medium">{INBOX_TITLES[i.code]}</p>
          <p className="text-muted-foreground text-xs">
            {a && `${a.date} ${a.symbol ?? ''} · `}
            {i.message}
          </p>
          <IssueQuestion issue={i} />
          {f.unsaved ? (
            <Unsaved note={f.unsaved} />
          ) : (
            <div className="flex flex-wrap gap-2 pt-1">
              <IssueActions issue={i} activity={a} />
              {group && (
                <Button variant="outline" size="sm" onClick={() => f.open(group.fix)}>
                  {group.label}
                </Button>
              )}
              {nowhere && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => f.open({ kind: 'inbox', key: issueKey(i) })}
                >
                  Open in Needs data
                </Button>
              )}
            </div>
          )}
        </>
      );
    }
    case 'no_price':
      return (
        <>
          <p className="font-medium">Needs a price in Wealthfolio</p>
          <p className="text-muted-foreground text-xs">{r.message}</p>
          {f.unsaved ? (
            <Unsaved note={f.unsaved} />
          ) : (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => leave(() => f.adapter.openPriceHistory(r.assetId))}
              >
                Add a price in Wealthfolio
              </Button>
              {dataHealth}
            </div>
          )}
        </>
      );
    case 'no_rate':
      return (
        <>
          <p className="font-medium">No {r.currency} exchange rate in Wealthfolio</p>
          <p className="text-muted-foreground text-xs">{r.message}</p>
          {f.unsaved ? (
            <Unsaved note={f.unsaved} />
          ) : (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => leave(() => f.adapter.openExchangeRates())}
              >
                Open exchange rates in Wealthfolio
              </Button>
              {dataHealth}
            </div>
          )}
        </>
      );
    case 'no_fix':
      return (
        <>
          <p>{r.message}</p>
          <p className="text-muted-foreground text-xs">
            Nothing in the add-on fixes this: check it yourself.
          </p>
        </>
      );
  }
}
