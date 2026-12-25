// @vitest-environment jsdom
// A dividend whose reinvested and cash parts are two activities (design spec, "Reinvested
// dividends"). Made-up figures (CLAUDE.md, "Data privacy").
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { activityFingerprint, type DividendAnnotation } from '../../engine';
import { act as activity, divAnn } from '../../engine/test-helpers';
import type { AnnotationStore } from '../../store/annotations';
import { atPhoneWidth, openItems, renderWith } from '../shared/test-utils';

const drip = activity({
  id: 'drip',
  type: 'DIVIDEND',
  subtype: 'DRIP',
  date: '2025-09-26',
  quantity: 34,
  unitPrice: 2,
  amount: 68,
});
const cash = activity({ id: 'cash', type: 'DIVIDEND', date: '2025-09-26', amount: 2 });
const own = (id: string, a: typeof cash, extra: Partial<DividendAnnotation> = {}) =>
  divAnn(id, {
    fingerprint: activityFingerprint(a),
    frankingCreditAud: undefined,
    frankedAud: 70,
    unfrankedAud: 0,
    ...extra,
  });
const share = { assetId: 'VAS', structure: 'ordinary_share' } as const;

const openWith = async (activities: (typeof cash)[], ...saved: DividendAnnotation[]) => {
  const { store } = await renderWith(activities, async (s) => {
    await s.saveAssetDefaults(share);
    for (const a of saved) await s.save(a, 2026);
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
  await screen.findAllByRole('button', { name: 'Edit' });
  return store;
};
const open = (...saved: DividendAnnotation[]) => openWith([drip, cash], ...saved);
const edit = async (amount: string) => {
  const row = (await screen.findAllByRole('row')).find(
    (r) => within(r).queryAllByText(amount).length > 0,
  )!;
  fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
  await screen.findByLabelText('Franked amount');
};
const combine = () => screen.getByRole('checkbox', { name: /are one dividend$/ });
const ticked = () => combine().getAttribute('aria-checked') === 'true';
const franked = () => screen.getByLabelText('Franked amount') as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const dividends = async (store: AnnotationStore) =>
  (await store.loadAll()).filter((a) => a.kind === 'dividend');

describe('a dividend partly reinvested', () => {
  it('is entered once for both parts, then shown as one payment', async () => {
    const store = await open();
    await edit('$2.00');
    expect(ticked()).toBe(true);
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(/^From Wealthfolio/).textContent).toBe(
      'From Wealthfolio: $68.00 reinvested and $2.00 received in cash.',
    );
    fireEvent.change(franked(), { target: { value: '70' } });
    expect(within(sheet).getByText('Confirmed')).toBeTruthy();
    save();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1));
    const row = screen.getByRole('button', { name: 'Edit' }).closest('tr')!;
    expect(row.textContent).toContain('$70.00$68.00 reinvested$2.00 cash');
    expect(await dividends(store)).toMatchObject([
      {
        activityId: 'cash',
        frankedAud: 70,
        pairedWith: { activityId: 'drip', fingerprint: activityFingerprint(drip) },
      },
    ]);
  });

  it('saved before with the whole statement on one part: the item says so, and ticking fixes it', async () => {
    const store = await open(own('cash', cash));
    const items = await openItems('Dividends whose franked');
    expect(items.textContent).toContain('$68.00 reinvested from this holding that day');
    fireEvent.click(within(items).getByRole('button', { name: 'Fix' }));
    await screen.findByLabelText('Franked amount');
    expect(ticked()).toBe(false);
    fireEvent.click(combine());
    save();
    await waitFor(async () =>
      expect((await dividends(store))[0]).toMatchObject({ pairedWith: { activityId: 'drip' } }),
    );
    await waitFor(() => expect(screen.queryByText(/Dividends whose franked/)).toBeNull());
    expect(screen.queryByText('Dividends without franking details')).toBeNull();
  });

  it('with details on both parts: says the other’s are replaced, and replaces them', async () => {
    const store = await open(own('cash', cash), own('drip', drip, { frankedAud: 68 }));
    await edit('$2.00');
    expect(ticked()).toBe(false);
    expect(screen.queryByText(/Saving these replaces them/)).toBeNull();
    fireEvent.click(combine());
    expect(screen.getByText(/Saving these replaces them/)).toBeTruthy();
    save();
    await waitFor(async () =>
      expect((await dividends(store)).map((a) => a.activityId)).toEqual(['cash']),
    );
  });

  it('doesn’t replace the other part’s details if they changed since they were shown', async () => {
    const store = await open(own('cash', cash), own('drip', drip, { frankedAud: 68 }));
    await edit('$2.00');
    fireEvent.click(combine());
    // On another device, say.
    await store.save(own('drip', drip, { frankedAud: 60 }), 2026);
    save();
    expect(
      await screen.findByText(/Could not save: The other entry’s details have changed/),
    ).toBeTruthy();
    expect(await dividends(store)).toContainEqual(expect.objectContaining({ frankedAud: 60 }));
    // Now that they are shown, trying again without agreeing to it still doesn't.
    const note = await screen.findByText(/saved or changed since the two were combined/);
    expect(note.textContent).toContain('franked $60.00');
    save();
    await screen.findByText(/Could not save/);
    expect(await dividends(store)).toHaveLength(2);
    fireEvent.click(combine());
    fireEvent.click(combine());
    expect(screen.queryByText(/saved or changed since the two were combined/)).toBeNull();
    save();
    await waitFor(async () => expect(await dividends(store)).toHaveLength(1));
  });

  it('reopened after the other part got details of its own: asks before replacing them', async () => {
    const pairedWith = { activityId: 'drip', fingerprint: activityFingerprint(drip) };
    const theirs = own('drip', drip, { frankedAud: 60 });
    const store = await open(own('cash', cash, { pairedWith }), theirs);
    await edit('$2.00');
    expect(ticked()).toBe(true);
    const note = screen.getByText(/saved or changed since the two were combined/);
    expect(note.textContent).toContain('franked $60.00');
    save();
    await screen.findByText(/Could not save/);
    expect(await dividends(store)).toContainEqual(theirs);
    fireEvent.click(combine());
    fireEvent.click(combine());
    save();
    await waitFor(async () => expect(await dividends(store)).toHaveLength(1));
  });

  it('asks again when a different payment has taken the other part’s place', async () => {
    const pairedWith = { activityId: 'deleted', fingerprint: activityFingerprint(drip) };
    await open(own('cash', cash, { pairedWith }));
    await edit('$2.00');
    expect(ticked()).toBe(false);
  });

  it('counted with another payment already: says so, and doesn’t show the two as one', async () => {
    const third = { ...drip, id: 'third' };
    const link = (a: typeof cash) => ({ activityId: a.id, fingerprint: activityFingerprint(a) });
    await renderWith([drip, cash, third], async (s) => {
      await s.saveAssetDefaults(share);
      await s.save(own('drip', drip, { pairedWith: link(cash) }), 2026);
      await s.save(own('third', third, { pairedWith: link(cash) }), 2026);
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    await edit('$68.00');
    expect(ticked()).toBe(true);
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(/^Another payment that day is saved as one/)).toBeTruthy();
    expect(within(sheet).queryByText('Confirmed')).toBeNull();
    // Its $70 is checked against this entry's $68 alone.
    expect(within(sheet).getByText(/\$2\.00 more than Wealthfolio shows/)).toBeTruthy();
    fireEvent.click(combine());
    expect(within(sheet).queryByText(/^Another payment that day is saved as one/)).toBeNull();
  });

  it('with tax of different kinds saved on the two parts: says one answer covers both', async () => {
    const parts = [
      { ...drip, tax: 3 },
      { ...cash, tax: 1 },
    ] as const;
    await openWith(
      [...parts],
      own('cash', parts[1], { taxFieldMeans: 'tfn' }),
      own('drip', parts[0], { taxFieldMeans: 'none' }),
    );
    await edit('$2.00');
    const warning = () => screen.queryByText(/keep them separate/);
    expect(warning()).toBeNull();
    fireEvent.click(combine());
    expect(warning()!.textContent).toContain('It isn’t tax');
  });

  it('from the part with no tax: says so when the other part’s tax was saved as something else', async () => {
    const taxed = { ...drip, tax: 3 };
    await openWith([taxed, cash], own('drip', taxed, { taxFieldMeans: 'none' }));
    await edit('$2.00');
    fireEvent.click(combine());
    const warning = () => screen.queryByText(/check “Tax taken out” below/);
    expect(warning()!.textContent).toContain('It isn’t tax');
  });

  it('isn’t offered when the edited part has TFN withheld saved apart from its tax field', async () => {
    const store = await open(own('cash', cash, { frankedAud: 7, tfnWithheldAud: 5 }));
    await edit('$2.00');
    expect(screen.queryByRole('checkbox', { name: /are one dividend$/ })).toBeNull();
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await dividends(store)).toMatchObject([{ activityId: 'cash', tfnWithheldAud: 5 }]);
  });

  it.each(['deleted', 'drip'])(
    'a saved link to %s doesn’t replace TFN withheld saved on the other part',
    async (id) => {
      const pairedWith = { activityId: id, fingerprint: activityFingerprint(drip) };
      await open(
        own('cash', cash, { pairedWith }),
        own('drip', drip, { frankedAud: 73, tfnWithheldAud: 5 }),
      );
      await edit('$2.00');
      expect(screen.queryByRole('checkbox', { name: /are one dividend$/ })).toBeNull();
    },
  );

  it('isn’t offered when either part has TFN withheld saved apart from its tax field', async () => {
    const store = await open(own('drip', drip, { frankedAud: 73, tfnWithheldAud: 5 }));
    await edit('$2.00');
    expect(screen.queryByRole('checkbox', { name: /are one dividend$/ })).toBeNull();
    fireEvent.change(franked(), { target: { value: '2' } });
    save();
    await waitFor(async () => expect(await dividends(store)).toHaveLength(2));
    expect(await dividends(store)).toContainEqual(expect.objectContaining({ tfnWithheldAud: 5 }));
  });

  it('can be separated again', async () => {
    const pairedWith = { activityId: 'drip', fingerprint: activityFingerprint(drip) };
    const store = await open(own('cash', cash, { pairedWith }));
    await edit('$70.00');
    expect(ticked()).toBe(true);
    fireEvent.click(combine());
    fireEvent.change(franked(), { target: { value: '2' } });
    save();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2));
    expect((await dividends(store))[0]).not.toHaveProperty('pairedWith');
  });
});

describe('on a phone', () => {
  atPhoneWidth();

  it('says what each part was', async () => {
    const pairedWith = { activityId: 'drip', fingerprint: activityFingerprint(drip) };
    await renderWith([drip, cash], async (s) => {
      await s.saveAssetDefaults(share);
      await s.save(own('cash', cash, { pairedWith }), 2026);
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: /VAS.*Paid 2025-09-26/ }));
    expect(screen.getByText('Paid as').nextElementSibling?.textContent).toBe(
      '$68.00 reinvested, $2.00 cash',
    );
  });
});
