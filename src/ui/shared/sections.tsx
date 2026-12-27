// How the screens are reached (design spec, "Navigation"): one page with four main tabs, a toggle
// inside a tab with more than one view, and Needs data and Settings beside the main tabs.
import { Badge, Button, Icons, Tabs, TabsContent, TabsList, TabsTrigger } from '@wealthfolio/ui';
import { type ReactNode, useEffect, useRef } from 'react';
import { useNarrow } from './narrow';
import { showInRow } from './scroll';
import { useSelection } from './selection';

/** Every screen. TAB_YEAR_MODE, LIST_TABS and NO_TOOLBAR_TABS are keyed by these. */
export type View =
  | 'performance'
  | 'taxable'
  | 'sold'
  | 'unrealised'
  | 'cgt'
  | 'parcels'
  | 'income'
  | 'statements'
  | 'summary'
  | 'files'
  | 'inbox'
  | 'settings'
  | 'diagnostics';

export type Section = 'reports' | 'cgt' | 'income' | 'yearly' | 'inbox' | 'settings';

export const SECTION_OF: Record<View, Section> = {
  performance: 'reports',
  taxable: 'reports',
  sold: 'reports',
  unrealised: 'reports',
  cgt: 'cgt',
  parcels: 'cgt',
  income: 'income',
  statements: 'income',
  summary: 'yearly',
  files: 'yearly',
  inbox: 'inbox',
  settings: 'settings',
  diagnostics: 'settings',
};

/** The main tabs: what is used all year first, then the yearly figures. */
const MAIN_TABS: { section: Section; label: string }[] = [
  { section: 'reports', label: 'Reports' },
  { section: 'cgt', label: 'Capital gains' },
  { section: 'income', label: 'Income' },
  { section: 'yearly', label: 'Yearly summary' },
];

/** The views inside a section with more than one, the first shown first. */
export const SUB_VIEWS: Partial<Record<Section, { view: View; label: string }[]>> = {
  reports: [
    { view: 'performance', label: 'Performance' },
    { view: 'taxable', label: 'Taxable income' },
    { view: 'sold', label: 'Sold securities' },
    { view: 'unrealised', label: 'Unrealised CGT' },
  ],
  cgt: [
    { view: 'cgt', label: 'Gains' },
    { view: 'parcels', label: 'Parcels' },
  ],
  income: [
    { view: 'income', label: 'Payments' },
    { view: 'statements', label: 'Tax statements' },
  ],
  yearly: [
    { view: 'summary', label: 'Summary' },
    { view: 'files', label: 'Tax agent files' },
  ],
  settings: [
    { view: 'settings', label: 'Settings' },
    { view: 'diagnostics', label: 'Diagnostics' },
  ],
};

/**
 * The screen shown, and `go` to show another. Each section remembers the view last shown in it, so
 * going back to Capital gains returns to Parcels if that was open. Kept for the session, as going
 * to another Wealthfolio page and back mounts the add-on again (selection.ts).
 */
export function useNavigation() {
  const { view, lastViews, selectView } = useSelection();
  const viewIn = (s: Section): View => lastViews[s] ?? SUB_VIEWS[s]?.[0]?.view ?? (s as View);
  // The view outlives this page, so one that has been left (its save finishing late, say) must not
  // move the page opened since.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  const go = (v: View) => {
    if (open.current) selectView(v, SECTION_OF[v]);
  };
  return { view, go, viewIn };
}

/**
 * A row of tabs that scrolls sideways when it doesn't fit, rather than squeezing them, as
 * Wealthfolio's own taxonomy tabs do. The one selected is scrolled into sight.
 */
function TabRow({ selected, children }: { selected: View; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tab = row.current?.querySelector('[aria-selected="true"]');
    if (tab) showInRow(row.current!, tab);
  }, [selected]);
  return (
    <div ref={row} className="scrollbar-hide max-w-full min-w-0 overflow-x-auto">
      {children}
    </div>
  );
}

/**
 * The main tabs. Each tab's value is the view last shown in its section, so the tab is
 * selected whichever of its views is open.
 */
export function MainTabs({ view, viewIn }: { view: View; viewIn: (s: Section) => View }) {
  return (
    <TabRow selected={view}>
      <TabsList className="inline-flex w-max justify-start">
        {MAIN_TABS.map((t) => (
          <TabsTrigger key={t.section} value={viewIn(t.section)} className="shrink-0">
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </TabRow>
  );
}

/**
 * The id of what a view's panel shows. A section's toggle is its own Tabs root while the
 * panels sit under the main one, so the toggle points at it itself (aria-controls). The id
 * goes on a wrapper inside the panel: the panel keeps the id the main tab points at.
 */
const panelId = (view: View) => `au-panel-${view}`;

/** A view with no main tab to name its panel is named here: those opened from beside the tabs. */
const PANEL_LABEL: Partial<Record<View, string>> = {
  inbox: 'Needs data',
  settings: 'Settings',
  diagnostics: 'Diagnostics',
};

/** A view's panel under the main tabs, wired to its toggle and named when no tab names it. */
export function ViewPanel({
  view,
  className,
  children,
}: {
  view: View;
  className?: string;
  children: ReactNode;
}) {
  return (
    <TabsContent value={view} aria-label={PANEL_LABEL[view]}>
      <div id={panelId(view)} className={className}>
        {children}
      </div>
    </TabsContent>
  );
}

/** The toggle between the views of one section, underlined so it reads as below the main tabs. */
export function SubTabs({ view, go }: { view: View; go: (v: View) => void }) {
  const views = SUB_VIEWS[SECTION_OF[view]];
  if (!views) return null;
  return (
    <Tabs value={view} onValueChange={(v) => go(v as View)} className="max-w-full">
      <TabRow selected={view}>
        <TabsList variant="line" className="w-max">
          {views.map((v) => (
            <TabsTrigger
              key={v.view}
              value={v.view}
              className="shrink-0"
              aria-controls={panelId(v.view)}
            >
              {v.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </TabRow>
    </Tabs>
  );
}

/**
 * The buttons beside the main tabs: Needs data, with its count so a missing figure is never out
 * of sight, and Settings, which reopens on the view last open in it, as the main tabs do. On a
 * phone Needs data is an icon and its count, to leave the tabs room.
 */
export function HeaderActions({
  view,
  go,
  viewIn,
  issueCount,
}: {
  view: View;
  go: (v: View) => void;
  viewIn: (s: Section) => View;
  issueCount: number;
}) {
  const section = SECTION_OF[view];
  const narrow = useNarrow();
  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button
        variant={section === 'inbox' ? 'secondary' : 'outline'}
        size="sm"
        aria-current={section === 'inbox' ? 'page' : undefined}
        onClick={() => go('inbox')}
      >
        {narrow && <Icons.ListChecks className="size-4" aria-hidden />}
        <span className={narrow ? 'sr-only' : undefined}>Needs data</span>
        {issueCount > 0 && <Badge variant="warning-subtle">{issueCount}</Badge>}
      </Button>
      <Button
        variant={section === 'settings' ? 'secondary' : 'ghost'}
        size="icon"
        aria-label="Settings"
        aria-current={section === 'settings' ? 'page' : undefined}
        onClick={() => go(viewIn('settings'))}
      >
        <Icons.Settings className="size-5" />
      </Button>
    </div>
  );
}
