// @vitest-environment jsdom
// The reminder to export a backup (design spec, "Backup reminder"). Synthetic data only.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AnnotationStore } from '../../store/annotations';
import type { View } from '../shared/sections';
import { PHONE_ACTIVITIES as activities, renderWith } from '../shared/test-utils';

const TITLE = 'Back up your saved details';
const open = (view: View, setup?: (s: AnnotationStore) => Promise<void>) =>
  renderWith(activities, setup, {}, view);

describe('the backup reminder', () => {
  it.each(['performance', 'summary'] as const)(
    'shows on %s when nothing has been exported, and leads to Settings',
    async (view) => {
      await open(view);
      expect(await screen.findByText(TITLE)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Export in Settings' }));
      expect(await screen.findByRole('tabpanel', { name: 'Settings' })).toBeTruthy();
    },
  );

  it('is not repeated on the other reports', async () => {
    await open('taxable');
    expect(await screen.findByText(/^Taxable income - /)).toBeTruthy();
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('goes once a backup is exported', async () => {
    await open('performance', (s) => s.saveLastBackup(new Date().toISOString()));
    expect(await screen.findByRole('region', { name: 'Performance chart' })).toBeTruthy();
    expect(screen.queryByText(TITLE)).toBeNull();
  });
});
