// How the screens are reached (design spec, "UI and screens"): two sidebar pages, AU Investor
// with three main tabs and AU Reports (reports only, no data entry), a toggle inside a tab with
// more than one view, and Needs data and Settings in AU Investor's page header.
import { Badge, Button, Icons, Tabs, TabsContent, TabsList, TabsTrigger } from '@wealthfolio/ui';
import { type ReactNode, useState } from 'react';
import type { Fix } from './fixes';

/** Every screen. TAB_YEAR_MODE, LIST_TABS and NO_TOOLBAR_TABS are keyed by these. */
export type View =
  | 'summary'
  | 'cgt'
  | 'parcels'
  | 'income'
  | 'statements'
  | 'reports'
  | 'inbox'
  | 'settings'
  | 'diagnostics';

type Section = 'summary' | 'cgt' | 'income' | 'reports' | 'inbox' | 'settings';

const SECTION_OF: Record<View, Section> = {
  summary: 'summary',
  cgt: 'cgt',
  parcels: 'cgt',
  income: 'income',
  statements: 'income',
  reports: 'reports',
  inbox: 'inbox',
  settings: 'settings',
  diagnostics: 'settings',
};

/** Which sidebar entry opened the add-on: AU Investor, or AU Reports. */
export type AddonPage = 'main' | 'reports';

/**
 * Where AU Investor opens next, when a link on AU Reports asked: a view, and the fix to open
 * there once the data is loaded (design spec, "Why a figure needs review").
 */
let requested: { view: View; fix?: Fix } | null = null;
export const openInvestorOn = (target: View | { view: View; fix?: Fix } | null) => {
  requested = typeof target === 'string' ? { view: target } : target;
};

/** The fix a link on AU Reports asked AU Investor to open, if any. */
export const requestedFix = (): Fix | null => requested?.fix ?? null;

/** The view a fix opens on, under its sheet or editor. */
export const FIX_VIEW: Record<Fix['kind'], View> = {
  dividend: 'income',
  opening: 'parcels',
  return: 'parcels',
  activity: 'inbox',
  parcels: 'cgt',
  statement: 'statements',
  settings: 'settings',
  transition: 'parcels',
  inbox: 'inbox',
};

/** The view a page opens on. */
export function firstView(page: AddonPage): View {
  return page === 'reports' ? 'reports' : (requested?.view ?? 'summary');
}

/** AU Investor's main tabs, few enough to fit a phone. Reports has its own sidebar entry. */
const MAIN_TABS: { section: Section; label: string }[] = [
  { section: 'summary', label: 'Summary' },
  { section: 'cgt', label: 'Capital gains' },
  { section: 'income', label: 'Income' },
];

/** The views inside a section with more than one, the first shown first. */
export const SUB_VIEWS: Partial<Record<Section, { view: View; label: string }[]>> = {
  cgt: [
    { view: 'cgt', label: 'Gains' },
    { view: 'parcels', label: 'Parcels' },
  ],
  income: [
    { view: 'income', label: 'Payments' },
    { view: 'statements', label: 'Tax statements' },
  ],
  settings: [
    { view: 'settings', label: 'Settings' },
    { view: 'diagnostics', label: 'Diagnostics' },
  ],
};

/**
 * The screen shown, and `go` to show another. Each section remembers the view last
 * shown in it, so going back to Capital gains returns to Parcels if that was open.
 */
export function useNavigation(initial: View) {
  const [section, setSection] = useState<Section>(SECTION_OF[initial]);
  const [chosen, setChosen] = useState<Partial<Record<Section, View>>>({
    [SECTION_OF[initial]]: initial,
  });
  const viewIn = (s: Section): View => chosen[s] ?? SUB_VIEWS[s]?.[0]?.view ?? (s as View);
  const go = (view: View) => {
    setChosen((c) => ({ ...c, [SECTION_OF[view]]: view }));
    setSection(SECTION_OF[view]);
  };
  return { view: viewIn(section), go, viewIn };
}

/**
 * The main tabs. Each tab's value is the view last shown in its section, so the tab is
 * selected whichever of its views is open. On a narrow screen the bar scrolls sideways
 * rather than squeezing the tabs, as Wealthfolio's own taxonomy tabs do.
 */
export function MainTabs({ viewIn }: { viewIn: (s: Section) => View }) {
  return (
    <div className="scrollbar-hide overflow-x-auto">
      <TabsList className="inline-flex w-max justify-start">
        {MAIN_TABS.map((t) => (
          <TabsTrigger key={t.section} value={viewIn(t.section)} className="shrink-0">
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </div>
  );
}

/**
 * The id of what a view's panel shows. A section's toggle is its own Tabs root while the
 * panels sit under the main one, so the toggle points at it itself (aria-controls). The id
 * goes on a wrapper inside the panel: the panel keeps the id the main tab points at.
 */
const panelId = (view: View) => `au-panel-${view}`;

/**
 * A view with no main tab to name its panel is named here: those opened from the page
 * header, and the reports, which have their own page.
 */
const PANEL_LABEL: Partial<Record<View, string>> = {
  reports: 'Reports',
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
    <Tabs value={view} onValueChange={(v) => go(v as View)}>
      <TabsList variant="line">
        {views.map((v) => (
          <TabsTrigger key={v.view} value={v.view} aria-controls={panelId(v.view)}>
            {v.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/**
 * The page header's buttons: Needs data, with its count so a missing figure is never out
 * of sight, and Settings, which reopens on the view last open in it, as the main tabs do.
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
  return (
    <>
      <Button
        variant={section === 'inbox' ? 'secondary' : 'outline'}
        size="sm"
        aria-current={section === 'inbox' ? 'page' : undefined}
        onClick={() => go('inbox')}
      >
        Needs data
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
    </>
  );
}
