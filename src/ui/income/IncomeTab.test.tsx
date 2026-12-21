// @vitest-environment jsdom
// Income: dividends and distributions for the year. Synthetic fixtures only.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { computeTax } from '../../engine';
import { act as activity, amma, etf } from '../../engine/test-helpers';
import {
  atPhoneWidth,
  clearDate,
  dateBox,
  PHONE_ACTIVITIES,
  renderWith,
  setDate,
} from '../shared/test-utils';
import { Income } from './IncomeTab';

describe('on a phone (design spec, "Narrow screens")', () => {
  atPhoneWidth();

  it('lists payments as rows that open in place, with Edit', async () => {
    await renderWith(PHONE_ACTIVITIES);
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    const row = await screen.findByRole('button', { name: /VAS.*Paid 2025-10-15/ });
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(row);
    expect(screen.getByText('45-day rule')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
  });

  it('says when an ETF payment isn’t ticked on the statement entered for its year', () => {
    const pays = ['2025-10-15', '2026-01-16'].map((date) =>
      activity({ type: 'DIVIDEND', date, amount: 70 }),
    );
    const { years, statements } = computeTax({
      activities: pays,
      annotations: [amma([pays[1]!])],
      assetDefaults: [etf],
      asOf: '2026-12-21',
    });
    render(
      <Income
        income={years.flatMap((y) => y.income)}
        statements={statements}
        onEdit={vi.fn()}
        onStatement={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Paid 2025-10-15/ }));
    expect(screen.getByText('Not ticked on the annual tax statement')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View statement' })).toBeTruthy();
  });
});

const paid = activity({ id: 'paid', type: 'DIVIDEND', date: '2025-10-15', amount: 70 });
const share = { assetId: 'VAS', structure: 'ordinary_share' } as const;
const openIncome = async () => fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));

describe('where a payment’s figures are entered', () => {
  const row = async (date = '2025-10-15') =>
    (await screen.findByRole('cell', { name: date })).closest('tr')!;
  const STATEMENT = /annual tax statement · year ended 30 June 2026/;

  it('an ETF payment opens its year’s statement', async () => {
    await renderWith([paid], (s) => s.saveAssetDefaults(etf));
    await openIncome();
    expect(within(await row()).queryByRole('button', { name: 'Edit' })).toBeNull();
    fireEvent.click(within(await row()).getByRole('button', { name: 'Enter statement' }));
    expect(await screen.findByText(STATEMENT)).toBeTruthy();
  });

  it('an ETF payment’s own dates and notes are its payment details', async () => {
    await renderWith([paid], (s) => s.saveAssetDefaults(etf));
    await openIncome();
    fireEvent.click(within(await row()).getByRole('button', { name: 'Payment details' }));
    expect(await screen.findByRole('dialog', { name: /paid 15 Oct 2025/ })).toBeTruthy();
    expect(screen.getByText(/the year is taken from the payment date/)).toBeTruthy();
  });

  it('an ETF payment on a statement views it', async () => {
    await renderWith([paid], async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma([paid]), 2026);
    });
    await openIncome();
    fireEvent.click(within(await row()).getByRole('button', { name: 'View statement' }));
    expect(await screen.findByText(STATEMENT)).toBeTruthy();
  });

  it('an ETF payment its year’s statement leaves unticked views that statement', async () => {
    const ticked = activity({ id: 'ticked', type: 'DIVIDEND', date: '2026-01-16', amount: 70 });
    await renderWith([paid, ticked], async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma([ticked]), 2026);
    });
    await openIncome();
    expect(within(await row()).queryByRole('button', { name: 'Enter statement' })).toBeNull();
    const UNTICKED = 'Not ticked on the annual tax statement';
    expect(within(await row()).getByText(UNTICKED)).toBeTruthy();
    expect(within(await row('2026-01-16')).queryByText(UNTICKED)).toBeNull();
    fireEvent.click(within(await row()).getByRole('button', { name: 'View statement' }));
    expect(await screen.findByText(STATEMENT)).toBeTruthy();
  });

  it('an ETF payment moved to another account opens the statement it is on', () => {
    const moved = { ...paid, accountId: 'acc2' };
    const { years, statements } = computeTax({
      activities: [moved],
      annotations: [amma([paid])],
      assetDefaults: [etf],
      asOf: '2026-12-21',
    });
    const onStatement = vi.fn();
    render(
      <Income
        income={years.flatMap((y) => y.income)}
        statements={statements}
        onEdit={vi.fn()}
        onStatement={onStatement}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'View statement' }));
    expect(onStatement).toHaveBeenCalledWith({
      accountId: paid.accountId,
      assetId: paid.assetId,
      fy: 2026,
    });
  });

  it('an ETF payment that isn’t on a statement entered before its year ended views it, unticked', () => {
    const [october, november] = ['2026-10-15', '2026-11-16'].map((date) =>
      activity({ type: 'DIVIDEND', date, amount: 70 }),
    ) as [typeof paid, typeof paid];
    const { years, statements } = computeTax({
      activities: [october, november],
      annotations: [amma([october], { fy: 2027 })],
      assetDefaults: [etf],
      asOf: '2026-12-21',
    });
    render(
      <Income
        income={years.flatMap((y) => y.income)}
        statements={statements}
        onEdit={vi.fn()}
        onStatement={vi.fn()}
      />,
    );
    expect(screen.queryByText('Annual tax statement not issued yet')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'View statement' })).toHaveLength(2);
    expect(screen.getAllByText('Not ticked on the annual tax statement')).toHaveLength(1);
  });

  it('an ETF payment on two statements opens the one its year comes from', () => {
    const { years, statements } = computeTax({
      activities: [paid],
      annotations: [amma([paid], { fy: 2025 }), amma([paid], { fy: 2026 })],
      assetDefaults: [etf],
      asOf: '2026-12-21',
    });
    const income = years.flatMap((y) => y.income);
    const onStatement = vi.fn();
    render(
      <Income income={income} statements={statements} onEdit={vi.fn()} onStatement={onStatement} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'View statement' }));
    expect(onStatement.mock.calls[0]![0].fy).toBe(income[0]!.fy);
  });

  it('an ETF payment in a year that hasn’t ended has no statement to enter, and says so', () => {
    const { years } = computeTax({
      activities: [{ ...paid, date: '2026-10-15' }],
      annotations: [],
      assetDefaults: [etf],
      asOf: '2026-12-21',
    });
    render(
      <Income income={years[0]!.income} statements={[]} onEdit={vi.fn()} onStatement={vi.fn()} />,
    );
    expect(screen.getByText('Annual tax statement not issued yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /statement/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Payment details' })).toBeTruthy();
  });

  it('a company dividend is edited', async () => {
    await renderWith([paid], (s) => s.saveAssetDefaults(share));
    await openIncome();
    const buttons = within(await row());
    expect(buttons.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(buttons.queryByRole('button', { name: /statement|Payment details/ })).toBeNull();
  });
});

describe('a date half cleared', () => {
  const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
  const edit = async () => {
    const { store } = await renderWith([paid], (s) => s.saveAssetDefaults(share));
    await openIncome();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByLabelText('Franked amount');
    return store;
  };

  it('can’t be saved as the date it was, only finished or cleared', async () => {
    const store = await edit();
    await setDate(dateBox('Ex-dividend date'), '2025-09-30');
    expect(save().disabled).toBe(false);
    await clearDate(dateBox('Ex-dividend date'), ['month']);
    expect(save().disabled).toBe(true);
    await setDate(dateBox('Ex-dividend date'), '2025-09-29');
    fireEvent.click(save());
    await waitFor(async () =>
      expect((await store.loadAll()).find((a) => a.kind === 'dividend')).toMatchObject({
        exDate: '2025-09-29',
      }),
    );
  });

  it('doesn’t stop the rest being saved once its box is hidden', async () => {
    await edit();
    await setDate(dateBox('Date on the document'), '2025-10-01');
    await clearDate(dateBox('Date on the document'), ['day']);
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Where are these figures from?'), {
      target: { value: 'estimate' },
    });
    expect(save().disabled).toBe(false);
  });
});
