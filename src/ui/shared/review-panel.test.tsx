// @vitest-environment jsdom
// Why a figure needs review (design spec, "Why a figure needs review"): Needs review opens a panel
// of the figure's reasons, each with a way to its fix. Synthetic data only.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { useState } from 'react';
import { defaultSettings, issueKey, type Issue, type ReviewReason } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import type { AnnotationStore } from '../../store/annotations';
import { MAX_REASONS, ReviewReasons } from './ReviewPanel';
import { Inbox } from '../inbox/InboxTab';
import { atPhoneWidth, openView, renderApp, renderWith, withFixes } from './test-utils';

const dividend = activity({
  type: 'DIVIDEND',
  date: '2025-10-15',
  assetId: 'CO',
  symbol: 'CO',
  amount: 12,
});
const shares = (s: AnnotationStore) =>
  s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
const PANEL = 'Why this needs review';

describe('Needs review opens why', () => {
  it('lists the reason with its fix, and the fix opens with the panel closed', async () => {
    await renderWith([dividend], shares);
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Needs review' }));
    expect(await screen.findByText(PANEL)).toBeTruthy();
    expect(screen.getByText('Dividends without franking details')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }));
    expect(await screen.findByRole('dialog', { name: /^CO · paid/ })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(PANEL)).toBeNull());
  });

  it('Confirmed and Estimated stay plain labels', async () => {
    const bought = activity({
      type: 'BUY',
      date: '2024-01-10',
      quantity: 10,
      unitPrice: 10,
      amount: 100,
      fee: 0,
    });
    const sold = activity({
      type: 'SELL',
      date: '2025-08-01',
      quantity: 10,
      unitPrice: 15,
      amount: 150,
      fee: 0,
    });
    await renderWith([bought, sold]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    expect(await screen.findByText('Confirmed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirmed' })).toBeNull();
  });

  it('a missing price opens the holding’s Price History in Wealthfolio', async () => {
    const openPriceHistory = vi.fn(async () => undefined);
    await renderWith(
      [activity({ type: 'BUY', date: '2024-01-10', quantity: 10, unitPrice: 10, amount: 100 })],
      undefined,
      { quoteHistory: async () => [], openPriceHistory },
      'reports',
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unrealised CGT' }));
    const chips = await screen.findAllByRole('button', { name: 'Needs review' });
    fireEvent.click(chips[0]!);
    expect(await screen.findByText('Needs a price in Wealthfolio')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a price in Wealthfolio' }));
    expect(openPriceHistory).toHaveBeenCalledWith('VAS');
    await waitFor(() => expect(screen.queryByText(PANEL)).toBeNull());
  });

  it('a holding that has paid since its last price asks for a newer one, and opens where to add it', async () => {
    const openPriceHistory = vi.fn(async () => undefined);
    await renderWith(
      [
        activity({ type: 'BUY', date: '2024-01-10', quantity: 10, unitPrice: 10, amount: 100 }),
        activity({ type: 'DIVIDEND', date: '2025-02-10', amount: 5 }),
      ],
      undefined,
      {
        quoteHistory: async () => [{ date: '2024-06-03', close: 10, currency: 'AUD' }] as never,
        openPriceHistory,
      },
      'reports',
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unrealised CGT' }));
    // The page's own chip, first, is for its setup items; the parcel's row is last.
    fireEvent.click((await screen.findAllByRole('button', { name: 'Needs review' })).at(-1)!);
    const add = await screen.findByRole('button', { name: 'Add a price in Wealthfolio' });
    expect(screen.getAllByText(/This has paid you since the last price/)).not.toHaveLength(0);
    fireEvent.click(add);
    expect(openPriceHistory).toHaveBeenCalledWith('VAS');
  });

  it('a missing price also opens Wealthfolio’s Data Health, which lists every one', async () => {
    const openDataHealth = vi.fn(async () => undefined);
    await renderWith(
      [activity({ type: 'BUY', date: '2024-01-10', quantity: 10, unitPrice: 10, amount: 100 })],
      undefined,
      { quoteHistory: async () => [], openDataHealth },
      'reports',
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unrealised CGT' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Needs review' }))[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'See all in Data Health' }));
    expect(openDataHealth).toHaveBeenCalledTimes(1);
  });

  it('on AU Reports, a fix opens AU Investor on it', async () => {
    const openInvestor = vi.fn(async () => undefined);
    await renderWith([dividend], shares, { openInvestor }, 'reports');
    fireEvent.click(await screen.findByRole('button', { name: 'Taxable income' }));
    const row = (await screen.findAllByRole('row')).find((r) => within(r).queryByText('CO'))!;
    fireEvent.click(within(row).getByRole('button', { name: 'Needs review' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }));
    expect(openInvestor).toHaveBeenCalledTimes(1);
    cleanup();
    await renderWith([dividend], shares);
    expect(await screen.findByRole('dialog', { name: /^CO · paid/ })).toBeTruthy();
  });
});

describe('Needs review in a sentence opens why, when a figure is behind it', () => {
  const within_ = (text: RegExp) => within(screen.getByText(text).closest('p')!);

  it('the count of items on AU Reports opens the items', async () => {
    await renderWith([dividend], shares, {}, 'reports');
    await screen.findByText(/item to\s+fix/);
    fireEvent.click(within_(/item to\s+fix/).getByRole('button', { name: 'Needs review' }));
    expect(await screen.findByText('Dividends without franking details')).toBeTruthy();
  });

  it('the chart’s note on a holding left out opens its missing price', async () => {
    await renderWith(
      [activity({ type: 'BUY', date: '2024-01-10', quantity: 10, unitPrice: 10, amount: 100 })],
      undefined,
      { quoteHistory: async () => [] },
      'reports',
    );
    await screen.findByText(/The chart can't be drawn/);
    fireEvent.click(
      within_(/The chart can't be drawn/).getByRole('button', { name: 'Needs review' }),
    );
    expect(await screen.findByText('Needs a price in Wealthfolio')).toBeTruthy();
  });

  it('an explanation of what the statuses mean stays a plain label', async () => {
    await renderWith([dividend], shares);
    // The disclaimer's own explanation of the statuses has no figure behind it.
    fireEvent.click(await screen.findByRole('button', { name: 'Full notice' }));
    const notice = await screen.findByRole('alertdialog');
    expect(within(notice).queryByRole('button', { name: 'Needs review' })).toBeNull();
  });
});

describe('what each panel opens from', () => {
  it('the dividend editor’s preview says why a payment on a statement in review needs review', async () => {
    await renderApp();
    // A net cash distribution of $200 against the $12 paid: the statement doesn't add up, and
    // can still be saved.
    fireEvent.change(screen.getByLabelText(/^13U/), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText(/^Net Cash Distribution/), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Payments' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Payment details' }));
    const sheet = await screen.findByRole('dialog', { name: /^ETF · paid/ });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Needs review' }));
    expect(
      await screen.findByText('Annual tax statements whose figures don’t add up'),
    ).toBeTruthy();
    // Its fix opens the statement with the dividend editor closed, not left over it.
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByText(/annual tax statement · year ended 30 June 2026/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^ETF · paid/ })).toBeNull());
  });

  it('with unsaved changes in the dividend editor, its panel says to save first, and offers no way out', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText(/^13U/), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText(/^Net Cash Distribution/), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Payments' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Payment details' }));
    const sheet = await screen.findByRole('dialog', { name: /^ETF · paid/ });
    // A change not saved: going to the statement would close the editor and lose it.
    fireEvent.change(within(sheet).getByLabelText(/^Notes/), { target: { value: 'Checked.' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Needs review' }));
    expect(await screen.findByText(/Save the payment first/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
    expect(screen.getByRole('dialog', { name: /^ETF · paid/ })).toBeTruthy();
  });

  it('text typed in the dividend editor that isn’t an amount yet still counts as unsaved', async () => {
    // A US dollar dividend, Needs review for its currency, with blank amounts.
    const paid = activity({
      type: 'DIVIDEND',
      date: '2025-10-15',
      assetId: 'CO',
      symbol: 'CO',
      amount: 70,
      currency: 'USD',
    });
    await renderWith([paid], async (s) =>
      s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' }),
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const sheet = await screen.findByRole('dialog', { name: /paid/ });
    fireEvent.change(within(sheet).getByLabelText('Franked amount'), { target: { value: '12x' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Needs review' }));
    // Every reason says so, in place of its way to a fix.
    expect((await screen.findAllByText(/Save the payment first/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Open in Needs data/ })).toBeNull();
  });

  it('in a row that opens on a click or a key, the chip opens only the panel', async () => {
    const moved = activity({ type: 'TRANSFER_IN', date: '2025-01-10', quantity: 10 });
    await renderWith([moved]);
    await openView('Parcels');
    const chip = await screen.findByRole('button', { name: 'Needs review' });
    const parcelSheet = () => screen.queryByRole('dialog', { name: /parcel bought/ });
    fireEvent.click(chip);
    expect(await screen.findByText(PANEL)).toBeTruthy();
    expect(parcelSheet()).toBeNull();
    // Enter on the chip doesn't reach the row, which would open the parcel instead.
    fireEvent.keyDown(chip, { key: 'Enter' });
    expect(parcelSheet()).toBeNull();
  });

  it('Needs data scrolls to the item a panel opened once, not on every redraw', () => {
    const items: Issue[] = [
      { code: 'cost_adjustment_by_units', assetId: 'VAS', message: 'Spread.' },
      { code: 'cost_adjustment_by_units', assetId: 'CO', message: 'Also spread.' },
    ];
    // jsdom has no scrollIntoView: count the calls with a stand-in, removed after.
    const scrolled = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrolled;
    onTestFinished(() => {
      delete (window.HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
    function Redrawn() {
      const [n, setN] = useState(0);
      return (
        <>
          <button onClick={() => setN(n + 1)}>Redraw</button>
          <Inbox
            issues={[...items]}
            activities={[]}
            settings={defaultSettings(['acc1'])}
            view={{ code: items[1]!.code, focus: issueKey(items[1]!) }}
            onView={() => undefined}
            checkedAt={0}
            onRefresh={() => undefined}
          />
        </>
      );
    }
    withFixes(<Redrawn />);
    fireEvent.click(screen.getByRole('button', { name: 'Redraw', hidden: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Redraw', hidden: true }));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });
});

describe('what the panel lists', () => {
  const note = (n: number): ReviewReason => ({ kind: 'no_fix', message: `Note ${n}.` });

  it(`shows ${MAX_REASONS} at first, and the rest in the panel when asked, missing prices included`, () => {
    // The rest may not be Needs data items (a missing price isn't), so they stay in the panel.
    const reasons = [
      ...Array.from({ length: MAX_REASONS }, (_, n) => note(n)),
      { kind: 'no_price' as const, assetId: 'VAS', date: '2026-06-30', message: 'No price.' },
      note(99),
    ];
    const opened = withFixes(<ReviewReasons reasons={reasons} onLeave={() => undefined} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(MAX_REASONS);
    expect(screen.getByText(/And 2 more/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Show all ${MAX_REASONS + 2}` }));
    expect(screen.getAllByRole('listitem')).toHaveLength(MAX_REASONS + 2);
    expect(screen.getByText('Needs a price in Wealthfolio')).toBeTruthy();
    expect(opened).toEqual([]);
  });

  it('something the add-on can’t work out says so, with nothing to press', () => {
    withFixes(<ReviewReasons reasons={[note(1)]} onLeave={() => undefined} />);
    expect(screen.getByText('Note 1.')).toBeTruthy();
    expect(screen.getByText(/Nothing in the add-on fixes this/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('an item whose transaction isn’t there to fix opens Needs data on it', () => {
    const item: Issue = { code: 'dividend_without_franking', assetId: 'VAS', message: 'None.' };
    const opened = withFixes(
      <ReviewReasons reasons={[{ kind: 'issue', issue: item }]} onLeave={() => undefined} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open in Needs data' }));
    expect(opened).toEqual([{ kind: 'inbox', key: expect.stringContaining('dividend_without') }]);
  });

  it('groups the reasons by holding when they cover more than one', () => {
    const a = activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'AAA', symbol: 'AAA' });
    const b = activity({ type: 'DIVIDEND', date: '2025-10-16', assetId: 'BBB', symbol: 'BBB' });
    const item = (id: string): ReviewReason => ({
      kind: 'issue',
      issue: { code: 'dividend_without_franking', activityId: id, message: 'No franking.' },
    });
    withFixes(<ReviewReasons reasons={[item(a.id), item(b.id)]} onLeave={() => undefined} />, {
      activities: [a, b],
    });
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['AAA', 'BBB']);
  });
});

describe('on a phone', () => {
  atPhoneWidth();

  it('the panel opens from the bottom of the screen, and the row stays as it was', async () => {
    await renderWith([dividend], shares);
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Needs review' }));
    expect(await screen.findByRole('dialog', { name: PANEL })).toBeTruthy();
    // The chip is drawn over the row's own button, not inside it, so the row didn't open.
    const row = screen.getByRole('button', { name: /CO/, hidden: true });
    expect(row.getAttribute('aria-expanded')).toBe('false');
  });
});
