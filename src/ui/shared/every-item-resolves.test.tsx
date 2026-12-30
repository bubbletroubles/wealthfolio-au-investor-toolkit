// @vitest-environment jsdom
// Every kind of Needs data item has a way to resolve it (design spec, "Needs data"): a button, a
// question, or its group's button. Synthetic data only.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type Issue, type IssueCode, type TaxActivity } from '../../engine';
import { act as activity, amma, buy, divAnn, sell } from '../../engine/test-helpers';
import { IssueActions, IssueQuestion } from './FixActions';
import { groupFix, INBOX_TITLES } from './fixes';
import { dateBox, dateIn, openItems, openView, renderWith, setDate, withFixes } from './test-utils';

const dividend = activity({ id: 'pay', type: 'DIVIDEND', date: '2025-10-15', amount: 12 });
const bought = buy('2024-01-10', 1000, 1, { id: 'buy' });
const sold = sell('2025-08-01', 10, 15, { id: 'sale' });
const movedIn = activity({ id: 'in', type: 'TRANSFER_IN', date: '2025-08-01', quantity: 10 });
const returned = activity({
  id: 'roc',
  type: 'DIVIDEND',
  subtype: 'RETURN_OF_CAPITAL',
  date: '2025-11-11',
  amount: 47,
});
const statement = { accountId: 'acc1', assetId: 'VAS', fy: 2026, annotationKey: 'k' };
const year = { taxpayerId: 'default', fy: 2026, amountAud: 1200 };

/** One of each kind as the engine raises it. The type check fails for a kind left out. */
const EXAMPLES: Record<IssueCode, [TaxActivity | null, Partial<Issue>?]> = {
  oversold: [sold],
  transfer_unpaired: [movedIn],
  transfer_between_taxpayers: [movedIn],
  transfer_split_mismatch: [movedIn],
  split_without_ratio: [bought],
  cost_adjustment_without_parcels: [returned],
  cost_adjustment_by_units: [returned],
  return_record_date_missing: [returned],
  return_without_units: [{ ...returned, type: 'ADJUSTMENT' }],
  cost_base_unknown: [bought],
  proceeds_unknown: [sold],
  asset_structure_unknown: [dividend],
  dividend_without_franking: [dividend],
  dividend_amounts_mismatch: [dividend],
  franking_credit_mismatch: [dividend],
  trust_distribution_without_period_end: [dividend],
  tax_field_unknown: [dividend],
  tax_field_inferred: [dividend],
  trust_statement_missing: [dividend, statement],
  statement_net_cash_missing: [null, statement],
  statement_foreign_total_missing: [null, statement],
  statement_does_not_add_up: [null, statement],
  statement_payments_changed: [null, statement],
  statement_20f_unconfirmed: [null, statement],
  amit_adjustment_not_posted: [null, statement],
  annotation_stale: [bought, { annotationKey: 'dividend:buy' }],
  annotation_orphaned: [null, { annotationKey: 'dividend:gone' }],
  ex_date_missing: [dividend],
  related_payments_undeclared: [null, year],
  related_payment_unsure: [dividend],
  trust_credits_over_threshold: [null, year],
  foreign_tax_over_limit: [null, year],
  holding_period_no_units: [dividend],
  dividend_without_holding: [dividend],
  amit_apportionment_estimated: [returned],
  record_date_missing: [dividend],
  missing_opening_parcel: [movedIn],
  opening_parcel_units_mismatch: [movedIn],
  non_aud_currency: [dividend],
  fx_rate_check: [bought],
  transition_value_missing: [null],
  cpi_missing: [sold],
  amit_adjustment_unmatched: [returned, statement],
  amit_adjustment_no_statement: [returned, { ...statement, entryFingerprint: 'fp' }],
  amit_share_unapplied: [returned],
  amit_ex_date_estimated: [dividend],
  bad_parcel_selection: [sold],
  parcel_choice_changed: [sold],
  amit_record_dates_missing: [sold, statement],
  locked_sales_changed: [null],
  account_new: [null, { accountId: 'acc1' }],
  account_owner_unknown: [null, { accountId: 'acc1' }],
};

describe('every kind of Needs data item can be resolved', () => {
  it.each(Object.entries(EXAMPLES) as [IssueCode, (typeof EXAMPLES)[IssueCode]][])(
    '%s',
    (code, [a, extra]) => {
      const issue: Issue = {
        code,
        ...(a && { activityId: a.id, assetId: a.assetId }),
        message: '',
        ...extra,
      };
      const statements = [
        {
          key: 'k',
          statement: amma([dividend], { amit: { shortfall: 10 } }),
          payments: [],
          amitPosted: { excess: false, shortfall: false },
          amitDrafts: [
            { side: 'shortfall', subtype: 'NOTIONAL_DISTRIBUTION', amount: 10, date: '2026-06-30' },
          ],
          checks: [],
        },
      ] as never;
      withFixes(
        <>
          <IssueActions issue={issue} activity={a ?? undefined} />
          <IssueQuestion issue={issue} />
        </>,
        { activities: a ? [a] : [], statements },
      );
      const ways =
        screen.queryAllByRole('button').length +
        screen.queryAllByRole('checkbox').length +
        (groupFix(code) ? 1 : 0);
      expect(ways, INBOX_TITLES[code]).toBeGreaterThan(0);
    },
  );
});

describe('saved details for a transaction that is now another kind', () => {
  it('can be deleted, as no form edits them', () => {
    withFixes(
      <IssueActions
        issue={{
          code: 'annotation_stale',
          activityId: bought.id,
          annotationKey: 'dividend:buy',
          message: '',
        }}
        activity={bought}
      />,
    );
    expect(screen.getByRole('button', { name: 'Delete saved details' })).toBeTruthy();
  });

  it('can be deleted when it is now a dividend, whose form edits only dividend details', () => {
    const stale = (annotationKey: string) =>
      withFixes(
        <IssueActions
          issue={{ code: 'annotation_stale', activityId: dividend.id, annotationKey, message: '' }}
          activity={dividend}
        />,
      );
    stale('parcel_selection:pay');
    expect(screen.getByRole('button', { name: 'Delete saved details' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fix' })).toBeNull();
    cleanup();
    stale('dividend:pay');
    expect(screen.getByRole('button', { name: 'Fix' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete saved details' })).toBeNull();
  });
});

describe('a return of capital', () => {
  const share = async (s: { saveAssetDefaults: (d: never) => Promise<void> }) =>
    s.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' } as never);
  const TITLE = 'Returns of capital needing a record date or ex-date';

  it('is resolved by entering its record date, which the parcel then opens to change', async () => {
    const { store } = await renderWith([bought, returned], share as never);
    const items = await openItems(TITLE);
    fireEvent.click(within(items).getByRole('button', { name: 'Enter record date' }));
    const sheet = await screen.findByRole('dialog', { name: /return of capital paid 2025-11-11/ });
    const save = within(sheet).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await setDate(dateBox('Record date'), '2025-12-01');
    expect(await within(sheet).findByText(/can’t be after the payment date/)).toBeTruthy();
    expect(save.disabled).toBe(true);
    await setDate(dateBox('Record date'), '2025-10-31');
    expect(within(sheet).queryByRole('group', { name: 'Ex-date' })).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await store.loadAll())[0]).toMatchObject({
      kind: 'dividend',
      activityId: 'roc',
      recordDate: '2025-10-31',
    });
    expect(await screen.findByText('Nothing needs data')).toBeTruthy();
    await openView('Parcels');
    fireEvent.click(await screen.findByRole('button', { name: 'VAS bought 2024-01-10: details' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Record date' }));
    await screen.findByRole('dialog', { name: /return of capital paid 2025-11-11/ });
    expect(dateIn(dateBox('Record date'))).toBe('2025-10-31');
  });

  it('with every unit sold first, entered as an adjustment too, takes the date and shows it again on Capital gains', async () => {
    const all = sell('2025-11-05', 1000, 2, { id: 'all' });
    await renderWith([bought, all, { ...returned, type: 'ADJUSTMENT' }], share as never);
    const items = await openItems(INBOX_TITLES.return_without_units);
    fireEvent.click(within(items).getByRole('button', { name: 'Enter record date' }));
    const sheet = await screen.findByRole('dialog', { name: /return of capital paid/ });
    await setDate(dateBox('Record date'), '2025-10-31');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openView('Capital gains');
    fireEvent.click(await screen.findByRole('button', { name: 'Record date' }));
    await screen.findByRole('dialog', { name: /return of capital paid/ });
    expect(dateIn(dateBox('Record date'))).toBe('2025-10-31');
  });

  it('that was saved as one dividend with another payment is resolved by its dates, and the other payment still asks for its own details', async () => {
    const drip = activity({
      id: 'drip',
      type: 'DIVIDEND',
      subtype: 'DRIP',
      date: '2025-11-11',
      quantity: 1,
      amount: 5,
    });
    await renderWith([bought, returned, drip], async (s) => {
      await s.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
      await s.save(divAnn('roc', { pairedWith: { activityId: 'drip', fingerprint: 'fp' } }), 2026);
    });
    const items = await openItems(INBOX_TITLES.annotation_stale);
    fireEvent.click(within(items).getByRole('button', { name: 'Check dates' }));
    const sheet = await screen.findByRole('dialog', { name: /return of capital paid/ });
    await setDate(dateBox('Record date'), '2025-10-31');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Check dates' })).toBeNull());
    expect(screen.getByText(INBOX_TITLES.annotation_stale)).toBeTruthy();
  });

  it('saved after its sheet was closed and opened again leaves the new one open', async () => {
    const { store } = await renderWith([bought, returned], share as never);
    let finish = () => {};
    vi.spyOn(store, 'updateDividend').mockReturnValue(
      new Promise<void>((resolve) => (finish = resolve)) as never,
    );
    await openItems(TITLE);
    const open = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enter record date' }));
      return screen.findByRole('dialog', { name: /return of capital paid/ });
    };
    const first = await open();
    await setDate(dateBox('Record date'), '2025-10-31');
    fireEvent.click(within(first).getByRole('button', { name: 'Save' }));
    fireEvent.click(within(first).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(first.isConnected).toBe(false));
    await open();
    await setDate(dateBox('Record date'), '2025-10-30');
    await act(async () => finish());
    expect(dateIn(dateBox('Record date'))).toBe('2025-10-30');
  });

  it('asks for the ex-date only when units changed just before the record date', async () => {
    const late = buy('2025-10-29', 100, 1);
    await renderWith([bought, late, returned], share as never);
    const items = await openItems(TITLE);
    fireEvent.click(within(items).getByRole('button', { name: 'Enter record date' }));
    await screen.findByRole('dialog', { name: /return of capital paid/ });
    await setDate(dateBox('Record date'), '2025-10-31');
    expect(await screen.findByRole('group', { name: 'Ex-date' })).toBeTruthy();
  });
});

describe('trust franking credits over $5,000 (s 207-150)', () => {
  it('are resolved by saying what is claimed, which the Summary then shows and can change', async () => {
    const pay = activity({ id: 'big', type: 'DIVIDEND', date: '2025-10-15', amount: 14000 });
    await renderWith([buy('2024-01-10', 1000, 100), pay], async (s) => {
      await s.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' });
      await s.save(
        amma([pay], {
          labels: { '13C': 20000, '13Q': 6000 },
          cash: { gross: 14000, net: 14000 },
        }),
        2026,
      );
    });
    const items = await openItems(INBOX_TITLES.trust_credits_over_threshold);
    fireEvent.click(within(items).getByRole('button', { name: 'Not all' }));
    const amount = within(items).getByLabelText('VAS, Broker: 13Q');
    const claim = within(items).getByRole('button', {
      name: 'Claim these amounts',
    }) as HTMLButtonElement;
    fireEvent.change(amount, { target: { value: '7000' } });
    expect(claim.disabled).toBe(true);
    expect(within(items).getByText(/can’t be more than the credit/)).toBeTruthy();
    fireEvent.change(amount, { target: { value: '1500' } });
    fireEvent.click(claim);
    await waitFor(() =>
      expect(screen.queryByText(INBOX_TITLES.trust_credits_over_threshold)).toBeNull(),
    );
    await openView('Summary');
    expect(await screen.findByText(/Claimed:/)).toBeTruthy();
    const row = () => screen.getByText('13Q').closest('tr')!.textContent;
    expect(row()).toContain('$1,500.00');
    fireEvent.click(screen.getByRole('button', { name: 'Yes, claim all' }));
    await waitFor(() => expect(row()).toContain('$6,000.00'));
    // Claiming none still leaves the year's related payments question to answer, on this page.
    fireEvent.click(screen.getByRole('button', { name: 'Not all' }));
    fireEvent.change(screen.getByLabelText('VAS, Broker: 13Q'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Claim these amounts' }));
    await waitFor(() => expect(screen.getByText(/Claimed:/).textContent).toContain('$0.00'));
    expect(screen.getAllByText(/related payment/i).length).toBeGreaterThan(0);
  });
});

describe('an item put right in Wealthfolio', () => {
  it('opens the transaction there', async () => {
    const openActivity = vi.fn(async () => undefined);
    const noPrice = activity({ id: 'np', type: 'BUY', date: '2024-01-10', quantity: 10 });
    await renderWith([noPrice], undefined, { openActivity });
    const items = await openItems(INBOX_TITLES.cost_base_unknown);
    fireEvent.click(within(items).getByRole('button', { name: 'Open in Wealthfolio' }));
    expect(openActivity).toHaveBeenCalledWith('np');
  });
});

describe('a sale waiting on a CPI figure', () => {
  it('opens Wealthfolio’s Add-ons page, where an update is installed', () => {
    const item: Issue = { code: 'cpi_missing', message: 'CPI', assetId: 'VAS', activityId: 'sale' };
    const opened = withFixes(<IssueActions issue={item} />, { activities: [sold] });
    fireEvent.click(screen.getByRole('button', { name: 'Open Add-ons' }));
    expect(opened).toEqual([{ kind: 'addons' }]);
  });
});
