// @vitest-environment jsdom
// Settings: the default method from a past date, and locking past sales (design spec,
// "Locking past sales"; TD 33). Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { defaultSettings, lockMatching } from '../../engine';
import { buy, sell } from '../../engine/test-helpers';
import { openView, renderWith } from '../shared/test-utils'; // also cleanup after each test

const activities = [
  buy('2020-01-10', 100, 4, { id: 'b1' }),
  buy('2023-01-10', 100, 12, { id: 'b2' }),
  sell('2024-03-01', 50, 10, { id: 's1' }),
];

async function addChange(from: string, method: string) {
  fireEvent.change(await screen.findByLabelText('From'), { target: { value: from } });
  fireEvent.change(screen.getByLabelText('Method'), { target: { value: method } });
  fireEvent.click(screen.getByRole('button', { name: 'Add change' }));
}

describe('default method from a past date (TD 33 para 4)', () => {
  it('a change that re-matches past sales is confirmed first, naming the years', async () => {
    const { store } = await renderWith(activities, (s) =>
      s.saveSettings(defaultSettings(['acc1'])),
    );
    await openView('Settings');
    await addChange('2023-07-01', 'lifo');
    expect(await screen.findByText(/1 in FY 2023\/24/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingDefaults ?? []).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Change them' }));
    await waitFor(async () =>
      expect((await store.loadSettings())?.matchingDefaults).toEqual([
        { taxpayerId: 'default', method: 'lifo', from: '2023-07-01' },
      ]),
    );
  });

  it('a change that reaches no sale is saved straight away', async () => {
    const { store } = await renderWith(activities, (s) =>
      s.saveSettings(defaultSettings(['acc1'])),
    );
    await openView('Settings');
    await addChange('2025-07-01', 'minimise_cgt');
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
    fireEvent.change(await screen.findByLabelText('Lock sales up to'), {
      target: { value: '2024-06-30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect(await screen.findByText(/Locked up to 2024-06-30/)).toBeTruthy();
    expect((await store.loadSettings())?.matchingLocks?.[0]?.through).toBe('2024-06-30');
    await addChange('2023-07-01', 'lifo');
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
      .getByText(/Unlock sales up to 2024-06-30\?/)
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
});
