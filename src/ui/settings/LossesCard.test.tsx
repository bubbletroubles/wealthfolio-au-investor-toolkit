// @vitest-environment jsdom
// Settings → Carried-forward capital losses (s 102-15): an error shows where the change was made
// (design spec, "Questions and errors in Settings"). Synthetic data only.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultSettings, setCarriedLoss } from '../../engine';
import { openView, PHONE_ACTIVITIES, renderWith, underRow } from '../shared/test-utils';

describe('a carried-forward loss that can’t be saved', () => {
  it('says so under its row when removing it failed', async () => {
    const settings = setCarriedLoss(defaultSettings(['acc1']), 'default', 2025, 500);
    const { store } = await renderWith(PHONE_ACTIVITIES, (s) => s.saveSettings(settings));
    await openView('Settings');
    const cell = await screen.findByText('Into FY 2024/25');
    const save = vi.spyOn(store, 'saveSettings');
    save.mockRejectedValueOnce(new Error('disk full'));
    const remove = () =>
      fireEvent.click(within(cell.closest('tr')!).getByRole('button', { name: 'Remove' }));
    remove();
    await screen.findByText('Could not save: disk full');
    expect(underRow(cell)).toBe('Could not save: disk full');
    // Trying again clears it.
    remove();
    await waitFor(() => expect(screen.queryByText('Into FY 2024/25')).toBeNull());
    expect(screen.queryByText(/Could not save/)).toBeNull();
  });
});
