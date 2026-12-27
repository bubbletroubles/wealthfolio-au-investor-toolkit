// @vitest-environment jsdom
// Settings: the default method from a past date, and locking past sales (design spec,
// "Locking past sales"; TD 33). Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { activityFingerprint, defaultSettings, lockMatching } from '../../engine';
import { buy, sell } from '../../engine/test-helpers';
import {
  dateBox,
  openView,
  renderWith,
  select,
  selected,
  setDate,
  underRow,
} from '../shared/test-utils'; // also cleanup after each test

const activities = [
  buy('2020-01-10', 100, 4, { id: 'b1' }),
  buy('2023-01-10', 100, 12, { id: 'b2' }),
  sell('2024-03-01', 50, 10, { id: 's1' }),
];

const twoTaxpayers = () => {
  const s = defaultSettings(['acc1']);
  return {
    ...s,
    taxpayers: [...s.taxpayers, { id: 'sam', name: 'Sam', entity: 'individual' as const }],
  };
};

/** The Settings card with this title. */
const card = (title: string) => screen.getByText(title).closest<HTMLElement>('[data-slot="card"]')!;

async function addChange(from: string, method: string) {
  await setDate(await screen.findByRole('group', { name: 'From' }), from);
  await select('Method', method);
  fireEvent.click(screen.getByRole('button', { name: 'Add change' }));
}

describe('default method from a past date (TD 33 para 4)', () => {
  it('a change that re-matches past sales is confirmed first, naming the years', async () => {
    const { store } = await renderWith(activities, (s) =>
      s.saveSettings(defaultSettings(['acc1'])),
    );
    await openView('Settings');
    await addChange('2023-07-01', 'Last in, first out');
    expect(await screen.findByText(/1 in FY 2023\/24/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingDefaults ?? []).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Change them' }));
    await waitFor(async () =>
      expect((await store.loadSettings())?.matchingDefaults).toEqual([
        { taxpayerId: 'default', method: 'lifo', from: '2023-07-01' },
      ]),
    );
  });

  it('a sale whose saved parcels no longer fit is on the default, so a change reaching it is confirmed too', async () => {
    const { store } = await renderWith(activities, async (s) => {
      await s.saveSettings(defaultSettings(['acc1']));
      await s.save(
        {
          kind: 'parcel_selection',
          activityId: 's1',
          fingerprint: activityFingerprint(activities[2]!),
          picks: [{ parcelId: 'p_gone', units: 50 }],
          status: 'confirmed',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2024,
      );
    });
    await openView('Settings');
    await addChange('2023-07-01', 'Last in, first out');
    expect(await screen.findByText(/1 in FY 2023\/24/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingDefaults ?? []).toEqual([]);
  });

  it('a change to one of the rows asks under it, whose box shows the new method until cancelled', async () => {
    const { store } = await renderWith(activities, (s) =>
      s.saveSettings({
        ...defaultSettings(['acc1']),
        matchingDefaults: [
          { taxpayerId: 'default', method: 'lifo', from: '2023-07-01' },
          { taxpayerId: 'default', method: 'fifo', from: '2025-07-01' },
        ],
      }),
    );
    await openView('Settings');
    const box = await screen.findByLabelText('Method from 2023-07-01');
    await select('Method from 2023-07-01', 'First in, first out');
    await screen.findByRole('button', { name: 'Change them' });
    expect(underRow(box)).toMatch(/^This changes the parcels used by past sales/);
    expect(selected('Method from 2023-07-01')).toBe('First in, first out');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(selected('Method from 2023-07-01')).toBe('Last in, first out');
    // Removing it asks there too.
    fireEvent.click(within(box.closest('tr')!).getByRole('button', { name: 'Remove' }));
    await screen.findByRole('button', { name: 'Change them' });
    expect(underRow(box)).toMatch(/^This changes the parcels/);
    expect((await store.loadSettings())?.matchingDefaults).toHaveLength(2);
  });

  it('a change waiting for confirmation is dropped when another taxpayer is chosen', async () => {
    const { store } = await renderWith(activities, (s) => s.saveSettings(twoTaxpayers()));
    await openView('Settings');
    await addChange('2023-07-01', 'Last in, first out');
    expect(await screen.findByRole('button', { name: 'Change them' })).toBeTruthy();
    const matching = card('Portfolio default: which parcels a sale uses');
    await select('Taxpayer', 'Sam', matching);
    expect(screen.queryByRole('button', { name: 'Change them' })).toBeNull();
    // Gone, not kept for coming back to.
    await select('Taxpayer', 'Me', matching);
    expect(screen.queryByRole('button', { name: 'Change them' })).toBeNull();
    expect((await store.loadSettings())?.matchingDefaults ?? []).toEqual([]);
  });

  it('a change that reaches no sale is saved straight away', async () => {
    const { store } = await renderWith(activities, (s) =>
      s.saveSettings(defaultSettings(['acc1'])),
    );
    await openView('Settings');
    await addChange('2025-07-01', 'Minimise CGT');
    await waitFor(async () =>
      expect((await store.loadSettings())?.matchingDefaults).toHaveLength(1),
    );
    expect(screen.queryByRole('button', { name: 'Change them' })).toBeNull();
  });
});

describe('locking past sales', () => {
  it('locks up to a date; a change reaching locked sales is refused with the reason', async () => {
    const { store } = await renderWith(activities, (s) =>
      s.saveSettings(defaultSettings(['acc1'])),
    );
    await openView('Settings');
    await setDate(await screen.findByRole('group', { name: 'Lock sales up to' }), '2024-06-30');
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect(await screen.findByText(/Locked up to 2024-06-30/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingLocks?.[0]?.through).toBe('2024-06-30');
    // The parcels the locked sales use are recorded with it, per holding.
    expect((await store.loadSettings())?.matchingLocks?.[0]?.sales?.map((x) => x.assetId)).toEqual([
      'VAS',
    ]);
    await addChange('2023-07-01', 'Last in, first out');
    expect(await screen.findByText(/Sales up to 2024-06-30 are locked/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingDefaults ?? []).toEqual([]);
  });

  it('unlocking is confirmed first', async () => {
    const { store } = await renderWith(activities, (s) =>
      s.saveSettings(
        lockMatching(
          defaultSettings(['acc1']),
          'default',
          '2024-06-30',
          '2026-12-01T00:00:00Z',
          activities,
        ),
      ),
    );
    await openView('Settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock' }));
    const confirm = screen
      .getByText(/Unlock Me's sales up to 2024-06-30\?/)
      .closest('div')!.parentElement!;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByText('Nothing is locked.')).toBeTruthy();
    expect((await store.loadSettings())?.matchingLocks?.at(-1)?.through).toBeNull();
  });

  it('says which holdings changed in the locked period since the lock', async () => {
    const edited = [activities[0]!, { ...activities[1]!, unitPrice: 13 }, activities[2]!];
    await renderWith(edited, (s) =>
      s.saveSettings(
        lockMatching(
          defaultSettings(['acc1']),
          'default',
          '2024-06-30',
          '2026-12-01T00:00:00Z',
          activities,
        ),
      ),
    );
    await openView('Settings');
    expect(await screen.findByText(/changed since the lock for VAS/)).toBeTruthy();
  });

  const lockedAt = () =>
    lockMatching(twoTaxpayers(), 'default', '2024-06-30', '2026-12-01T00:00:00Z', activities);

  it('an unlock asked for one taxpayer is dropped when another is chosen', async () => {
    const { store } = await renderWith(activities, (s) => s.saveSettings(lockedAt()));
    await openView('Settings');
    const locks = card('Locking past sales');
    fireEvent.click(within(locks).getByRole('button', { name: 'Unlock' }));
    expect(within(locks).getByText(/Unlock Me's sales/)).toBeTruthy();
    await select('Taxpayer', 'Sam', locks);
    expect(within(locks).queryByText(/Unlock .*sales/)).toBeNull();
    await select('Taxpayer', 'Me', locks);
    expect(within(locks).queryByText(/Unlock .*sales/)).toBeNull();
    expect((await store.loadSettings())?.matchingLocks?.at(-1)?.through).toBe('2024-06-30');
  });

  it('confirming an earlier lock date saves the date asked about, never an empty one', async () => {
    const { store } = await renderWith(activities, (s) => s.saveSettings(lockedAt()));
    await openView('Settings');
    const locks = card('Locking past sales');
    const date = dateBox('Lock sales up to', locks);
    await setDate(date, '2023-06-30');
    fireEvent.click(within(locks).getByRole('button', { name: 'Lock' }));
    await setDate(date, '');
    const confirm = within(locks)
      .getByText(/Unlock Me's sales from 2023-06-30/)
      .closest('div')!.parentElement!;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Unlock' }));
    await waitFor(async () =>
      expect((await store.loadSettings())?.matchingLocks?.at(-1)?.through).toBe('2023-06-30'),
    );
  });

  it('an unlock is refused if the lock changed after it was asked for (saves apply to the settings as stored)', async () => {
    const { store } = await renderWith(activities, (s) => s.saveSettings(lockedAt()));
    await openView('Settings');
    const locks = card('Locking past sales');
    fireEvent.click(within(locks).getByRole('button', { name: 'Unlock' }));
    // Locked again elsewhere (another save) before the confirmation is pressed.
    await store.saveSettings(
      lockMatching(lockedAt(), 'default', '2025-06-30', '2026-12-02T00:00:00Z', activities),
    );
    const confirm = within(locks)
      .getByText(/Unlock Me's sales/)
      .closest('div')!.parentElement!;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Unlock' }));
    expect(await within(locks).findByText(/The lock changed meanwhile/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingLocks?.at(-1)?.through).toBe('2025-06-30');
  });

  it('a lock is refused if how parcels are matched changed after the figures it records were worked out', async () => {
    const { store } = await renderWith(activities, (s) => s.saveSettings(twoTaxpayers()));
    await openView('Settings');
    await screen.findByText('Locking past sales');
    const locks = card('Locking past sales');
    // A method change saved just before (another save in the queue).
    await store.saveSettings({
      ...twoTaxpayers(),
      matchingDefaults: [{ taxpayerId: 'default', method: 'lifo', from: '2020-01-01' }],
    });
    await setDate(dateBox('Lock sales up to', locks), '2024-06-30');
    fireEvent.click(within(locks).getByRole('button', { name: 'Lock' }));
    expect(await within(locks).findByText(/The parcels changed meanwhile/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingLocks ?? []).toEqual([]);
  });
});
