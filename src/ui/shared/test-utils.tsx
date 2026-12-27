// Rendering the whole add-on for screen tests, with synthetic data (CLAUDE.md, "Data privacy").
// Importing this also sets up what Wealthfolio provides at run time (a translation instance) and
// what jsdom lacks (matchMedia, scrollBy), and cleans up after each test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import type { ReactNode } from 'react';
import { initReactI18next } from 'react-i18next';
import { afterEach, beforeEach } from 'vitest';
import { confirmAccounts, defaultSettings, type TaxActivity } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { App } from '../App';
import { SECTION_OF, type View } from './sections';
import { forgetRecentlyCreated } from './AmitDraftButton';
import { DISCLAIMER_VERSION } from './bits';
import { FixProvider, type FixContextValue } from './FixActions';
import type { Fix } from './fixes';
import { forgetSelection, selectView } from './selection';

/** What Diagnostics shows when nothing has been counted. */
const NO_SHAPES: PortfolioData['shapes'] = {
  total: 0,
  byStatus: {},
  byTypeSubtype: {},
  fieldFill: {},
  dateEncodings: {},
  metadataKeys: {},
  currencies: {},
};

/** Render the app with one ETF and open the statement editor for it. Returns what it saves to. */
export async function renderApp() {
  const store = new AnnotationStore(new MemoryStore());
  await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
  await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
  const portfolio: PortfolioData = {
    accounts: [{ id: 'acc1', name: 'Broker' } as PortfolioData['accounts'][number]],
    activities: [
      activity({
        type: 'BUY',
        date: '2025-01-10',
        assetId: 'ETF',
        symbol: 'ETF',
        quantity: 10,
        unitPrice: 50,
        amount: 500,
        fee: 0,
      }),
      activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 12 }),
    ],
    drafts: [],
    shapes: NO_SHAPES,
    timeZone: 'Australia/Sydney',
    fyStart: '07-01',
  };
  const adapter = {
    store,
    load: async () => portfolio,
    onPortfolioUpdated: async () => () => undefined,
    saveFile: async () => undefined,
    log: () => undefined,
  } as unknown as DataAdapter;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await finishSetup(store);
  render(
    <QueryClientProvider client={client}>
      <App adapter={adapter} />
    </QueryClientProvider>,
  );
  await openView('Tax statements');
  fireEvent.click(await screen.findByRole('button', { name: 'Enter statement' }));
  await screen.findByText(/annual tax statement · year ended 30 June 2026/);
  return store;
}

// @wealthfolio/ui translates with react-i18next; in Wealthfolio the host app provides the instance.
// With none, every component warns. No resources: text falls back to the component's default.
void i18next.use(initReactI18next).init({ lng: 'en', resources: {}, initAsync: false });

// jsdom has scrollBy but only logs "Not implemented"; the statement form scrolls to a field.
window.scrollBy = () => {};

// jsdom has no matchMedia; the side sheet asks for it.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

afterEach(() => {
  cleanup();
  forgetRecentlyCreated();
  forgetSelection();
});

/** Save that the owner of each account was confirmed, as the first setup does. */
export async function finishSetup(store: AnnotationStore, accountIds = ['acc1']) {
  const s = (await store.loadSettings()) ?? defaultSettings(accountIds);
  if (!s.confirmedAccounts)
    await store.saveSettings(
      confirmAccounts(s, [...accountIds, ...s.accounts.map((a) => a.accountId)]),
    );
}

/** Answer the year's related payments question for the first taxpayer: none were made. */
export async function noRelatedPayments(store: AnnotationStore, fy = 2026) {
  const s = (await store.loadSettings()) ?? defaultSettings(['acc1']);
  const taxpayerId = s.taxpayers[0]!.id;
  await store.saveSettings({
    ...s,
    relatedPaymentsDeclaration: [{ taxpayerId, fy, noneMade: true }],
  });
}

/**
 * Render the app with given activities; returns the store and what was saved through the save
 * dialog. It opens on `view`, as if left there earlier in the session, or with null where the test
 * itself left it: on Performance the first time.
 */
export async function renderWith(
  activities: PortfolioData['activities'],
  setup: (store: AnnotationStore) => Promise<void> = async () => undefined,
  extra: Partial<DataAdapter> = {},
  view: View | null = 'summary',
  portfolioExtra: Partial<PortfolioData> = {},
) {
  if (view) selectView(view, SECTION_OF[view]);
  const store = new AnnotationStore(new MemoryStore());
  await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
  await setup(store);
  // Set up already, as after a first run, unless `confirmedAccounts` says which accounts were.
  await finishSetup(
    store,
    (portfolioExtra.accounts ?? [{ id: 'acc1' }]).map((a) => a.id),
  );
  const saved: { content: string; fileName: string }[] = [];
  const portfolio: PortfolioData = {
    accounts: [{ id: 'acc1', name: 'Broker' } as PortfolioData['accounts'][number]],
    activities,
    drafts: [],
    shapes: NO_SHAPES,
    timeZone: 'Australia/Sydney',
    fyStart: '07-01',
    ...portfolioExtra,
  };
  const adapter = {
    store,
    // A copy, so a test can change `portfolio` and have it reloaded.
    load: async () => ({ ...portfolio }),
    onPortfolioUpdated: async () => () => undefined,
    saveFile: async (content: string, fileName: string) => {
      saved.push({ content, fileName });
      return true;
    },
    log: () => undefined,
    ...extra,
  } as unknown as DataAdapter;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await finishSetup(store);
  render(
    <QueryClientProvider client={client}>
      <App adapter={adapter} />
    </QueryClientProvider>,
  );
  return { store, saved, portfolio };
}

/** The main tab of a view reached through a tab's toggle. */
const TAB_OF = {
  Parcels: 'Capital gains',
  'Tax statements': 'Income',
  Summary: 'Yearly summary',
  'Tax agent files': 'Yearly summary',
} as const;

/**
 * Open a screen the way a user reaches it: Parcels, say, through its main tab, then the toggle
 * inside it; Needs data and Settings from the buttons beside the tabs. A main tab opens on the
 * view last open in it.
 */
export async function openView(
  name: 'Reports' | 'Income' | 'Capital gains' | keyof typeof TAB_OF | 'Needs data' | 'Settings',
) {
  if (name === 'Needs data' || name === 'Settings') {
    fireEvent.click(
      await screen.findByRole('button', { name: name === 'Settings' ? 'Settings' : /^Needs data/ }),
    );
    return;
  }
  if (name in TAB_OF)
    fireEvent.click(await screen.findByRole('tab', { name: TAB_OF[name as keyof typeof TAB_OF] }));
  fireEvent.click(await screen.findByRole('tab', { name }));
}

/** Open Needs data, then the sheet of one kind of item, by the start of its title. */
export async function openItems(title: string) {
  await openView('Needs data');
  const row = (b: HTMLElement) => b.textContent!.replace(/^(Warning|Info): /, '').startsWith(title);
  await waitFor(() => {
    if (!screen.getAllByRole('button').some(row)) throw new Error(`No ${title} in Needs data`);
  });
  fireEvent.click(screen.getAllByRole('button').find(row)!);
  return screen.findByRole('dialog', { name: new RegExp(`^${title.replace(/[()$]/g, '\\$&')}`) });
}

/**
 * Render the tests in the calling describe block at a phone's width (design spec, "Narrow
 * screens"): Wealthfolio's useIsMobile reads the window width, under 768px being a phone.
 */
export function atPhoneWidth() {
  const desktopWidth = window.innerWidth;
  beforeEach(() => {
    window.innerWidth = 375;
  });
  afterEach(() => {
    window.innerWidth = desktopWidth;
  });
}

/** The Year control with a tick box per year (Tax statements, Needs data). */
export const yearTicks = () => screen.getByRole('button', { name: /^Financial years:/ });

/** Tick or untick years in it by name, then close it. */
export async function tickYears(...names: string[]) {
  fireEvent.click(yearTicks());
  for (const name of names) fireEvent.click(await screen.findByRole('menuitemcheckbox', { name }));
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await waitFor(() => {
    if (screen.queryByRole('menu')) throw new Error('The year menu is still open');
  });
}

// The filter pickers and lists measure themselves and scroll, which jsdom can't.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => undefined;

/** What a one-choice control (Taxpayer, Holding type) shows. */
export const selected = (label: string | RegExp) =>
  screen.getByRole('combobox', { name: label }).textContent;

/** What the table row directly under this control's row says. */
export const underRow = (control: HTMLElement) =>
  control.closest('tr')!.nextElementSibling?.textContent ?? '';

/** Open a one-choice control (in one card, when given), list its options, and choose one when named. */
export async function select(label: string | RegExp, option?: string, card?: HTMLElement) {
  fireEvent.click((card ? within(card) : screen).getByRole('combobox', { name: label }));
  const options = await screen.findAllByRole('option');
  const names = options.map((o) => o.textContent);
  if (option) {
    // As with a mouse: the list ignores a click on an option the pointer never moved over.
    const el = options[names.indexOf(option)];
    if (!el) throw new Error(`${label} has no option ${option}: it has ${names.join(', ')}`);
    fireEvent.mouseMove(el);
    fireEvent.pointerDown(el);
    fireEvent.click(el);
  }
  if (!option) fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  await waitFor(() => {
    if (screen.queryByRole('listbox')) throw new Error(`The ${label} list is still open`);
  });
  return names;
}

/** The Account, Holding or Status filter picker, not the table heading of the same name. */
export const filterPicker = (label: string) =>
  screen
    .getAllByRole('button', { name: new RegExp(`^${label}`) })
    .find((b) => b.closest('table') == null)!;

/** What is picked in it, by name; none is all of them. (Its first badge is the count.) */
export const pickedIn = (label: string) =>
  [...filterPicker(label).querySelectorAll('[data-slot="badge"]')]
    .slice(1)
    .map((b) => b.textContent);

/** Open a filter picker, pick or unpick options by name, close it, and say what it offered. */
export async function pickFilter(label: string, ...names: string[]) {
  fireEvent.click(filterPicker(label));
  const offered = (await screen.findAllByRole('option'))
    .map((o) => o.textContent)
    .filter((name) => name !== 'Clear filters');
  // Status has a count after each name.
  for (const name of names)
    fireEvent.click(
      screen.getAllByRole('option').find((o) => o.textContent!.replace(/\d+$/, '') === name) ??
        screen.getByRole('option', { name }),
    );
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => {
    if (screen.queryByRole('dialog')) throw new Error(`The ${label} filter is still open`);
  });
  return offered;
}

/** VAS bought twice, half sold in FY 2025/26, and a dividend that year: a row on every list. */
export const PHONE_ACTIVITIES = (() => {
  const holding = { assetId: 'VAS', symbol: 'VAS', fee: 0 };
  return [
    activity({
      ...holding,
      type: 'BUY',
      date: '2024-03-20',
      quantity: 100,
      unitPrice: 10,
      amount: 1000,
    }),
    activity({
      ...holding,
      type: 'BUY',
      date: '2025-01-20',
      quantity: 100,
      unitPrice: 12,
      amount: 1200,
    }),
    activity({
      ...holding,
      type: 'SELL',
      date: '2026-03-01',
      quantity: 100,
      unitPrice: 15,
      amount: 1500,
    }),
    activity({ ...holding, type: 'DIVIDEND', date: '2025-10-15', amount: 12 }),
  ];
})();

/**
 * Render part of a screen with the fixes the app shell provides (FixProvider), recording each
 * fix it opens.
 */
export function withFixes(
  ui: ReactNode,
  {
    activities = [],
    statements = [],
  }: {
    activities?: TaxActivity[];
    statements?: FixContextValue['statements'];
  } = {},
) {
  const opened: Fix[] = [];
  const value: FixContextValue = {
    adapter: {} as DataAdapter,
    settings: defaultSettings(['acc1']),
    statements,
    accounts: [{ id: 'acc1', name: 'Broker' }],
    activities: new Map(activities.map((a) => [a.id, a])),
    postDirectly: false,
    onRefresh: () => undefined,
    open: (fix) => void opened.push(fix),
    deleteAnnotation: () => undefined,
  };
  render(<FixProvider value={value}>{ui}</FixProvider>);
  return opened;
}

/** A date box by its label (DateField.tsx). It is a group with a part each for day, month and year. */
export const dateBox = (label: string | RegExp, from: HTMLElement = document.body) =>
  within(from).getByRole('group', { name: label });

const datePart = (box: HTMLElement, type: 'day' | 'month' | 'year') =>
  box.querySelector<HTMLElement>(`[role="spinbutton"][data-type="${type}"]`)!;

/** The date in a box as YYYY-MM-DD, with `-` for a blank part; '' when all of it is blank. */
export function dateIn(box: HTMLElement): string {
  const read = (type: 'day' | 'month' | 'year', length: number) => {
    const part = datePart(box, type);
    return part.hasAttribute('data-placeholder')
      ? '-'
      : part.getAttribute('aria-valuenow')!.padStart(length, '0');
  };
  const parts = [read('year', 4), read('month', 2), read('day', 2)];
  return parts.every((p) => p === '-') ? '' : parts.join('-');
}

/** Clear parts of a date box with Backspace. */
export async function clearDate(
  box: HTMLElement,
  parts: ('day' | 'month' | 'year')[] = ['day', 'month', 'year'],
) {
  for (const type of parts) {
    act(() => datePart(box, type).focus());
    for (let i = 0; i < 4 && !datePart(box, type).hasAttribute('data-placeholder'); i++)
      fireEvent.keyDown(datePart(box, type), { key: 'Backspace' });
  }
  // The box notices what isn't a whole date once the page has settled.
  await act(async () => {});
}

/** Type a date (YYYY-MM-DD) into a date box as a user does, or clear it (''), and leave the box. */
export async function setDate(box: HTMLElement, date: string) {
  await clearDate(box);
  if (date !== '') {
    const [year, month, day] = date.split('-') as [string, string, string];
    for (const [type, digits] of [
      ['day', day],
      ['month', month],
      ['year', year],
    ] as const) {
      act(() => datePart(box, type).focus());
      for (const data of digits)
        fireEvent(
          datePart(box, type),
          new InputEvent('beforeinput', {
            data,
            inputType: 'insertText',
            bubbles: true,
            cancelable: true,
          }),
        );
    }
  }
  act(() => (document.activeElement as HTMLElement | null)?.blur());
  await act(async () => {});
}
