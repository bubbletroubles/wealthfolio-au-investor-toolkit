// @vitest-environment jsdom
// A payment's status in its editor is the one its row has in the list, with why (design spec,
// "45-day holding period rule"). Made-up figures (CLAUDE.md, "Data privacy").
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { activityFingerprint, type DistributionAnnotation } from '../../engine';
import { act as activity, amma, divAnn } from '../../engine/test-helpers';
import { noRelatedPayments, renderWith } from '../shared/test-utils';

const paid = activity({
  id: 'co',
  type: 'DIVIDEND',
  date: '2025-10-14',
  assetId: 'CO',
  symbol: 'CO',
  amount: 70,
});
const fund = activity({
  id: 'fund',
  type: 'DIVIDEND',
  date: '2025-10-22',
  symbol: 'FUND',
  amount: 10,
});
const details = divAnn('co', {
  fingerprint: activityFingerprint(paid),
  frankedAud: 70,
  unfrankedAud: 0,
  frankingCreditAud: 30,
});

const open = async (statement?: Partial<DistributionAnnotation>, answered = true) => {
  await renderWith(
    statement ? [paid, fund] : [paid],
    async (s) => {
      if (answered) await noRelatedPayments(s);
      await s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
      await s.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit', issuer: 'ishares' });
      await s.save(details, 2026);
      if (statement) await s.save(amma([fund], statement), 2026);
    },
    {},
    'income',
  );
  const row = (await screen.findAllByRole('row')).find((r) => r.textContent!.includes('CO'))!;
  fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
  await screen.findByLabelText('Franked amount');
  const sheet = screen.getByRole('dialog', { name: /· paid/ });
  const STATUSES = ['Confirmed', 'Estimated', 'Needs review'];
  const statusIn = (el: HTMLElement) =>
    STATUSES.filter((s) => within(el).queryAllByText(s).length > 0);
  return { list: () => statusIn(row), editor: () => statusIn(sheet), sheet };
};
const labels = { '13U': 10, '13Q': 3, '20E': 40, '20M': 40 };

describe('a franked dividend’s status in its editor', () => {
  it('is Confirmed in both with nothing else in doubt', async () => {
    const { list, editor } = await open({ labels, foreignTotal: 40 });
    expect([list(), editor()]).toEqual([['Confirmed'], ['Confirmed']]);
  });

  it('is Confirmed in both while a fund’s statement only lacks its total foreign income', async () => {
    const { list, editor } = await open({ labels });
    expect([list(), editor()]).toEqual([['Confirmed'], ['Confirmed']]);
  });

  it('is Estimated in both while a fund’s franking credits need checking, and names the fund (former ITAA 1936 s 160APHT)', async () => {
    const { list, editor, sheet } = await open({ labels, foreignTotal: 40, cash: { net: 99 } });
    expect([list(), editor()]).toEqual([['Estimated'], ['Estimated']]);
    expect(sheet.textContent).toContain('could still change, as FUND needs checking');
  });

  it('is Needs review in both while the year’s related payments question has no answer (s 207-145)', async () => {
    const { list, editor, sheet } = await open(undefined, false);
    expect([list(), editor()]).toEqual([['Needs review'], ['Needs review']]);
    // Needs review opens to why, so the summary doesn't take a line to say it too.
    expect(sheet.textContent).not.toContain('No related payments answer for the year');
    const why = 'Say whether you made any related payments in';
    expect(document.body.textContent).not.toContain(why);
    fireEvent.click(within(sheet).getByRole('button', { name: /Needs review/ }));
    await waitFor(() => expect(document.body.textContent).toContain(why));
  });

  it('follows what is typed: no franking credit leaves nothing in doubt', async () => {
    const { editor } = await open(undefined, false);
    fireEvent.change(screen.getByLabelText('Franked amount'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Unfranked amount'), { target: { value: '70' } });
    fireEvent.change(screen.getByLabelText('Franking credit'), { target: { value: '0' } });
    await waitFor(() => expect(editor()).toEqual(['Confirmed']));
  });
});
