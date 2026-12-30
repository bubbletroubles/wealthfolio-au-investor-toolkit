// @vitest-environment jsdom
// A sale's preview against the annual tax statements (design spec, "Entries no statement
// matches"; ITAA 1997 s 104-107B). Synthetic fixtures only.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { activityFingerprint, computeTax } from '../../engine';
import { act, amma, buy, etf, sell } from '../../engine/test-helpers';
import type { DataAdapter } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import '../shared/test-utils'; // matchMedia shim, and cleanup after each test
import { ParcelPickerSheet } from './ParcelPickerSheet';

describe('a preview against the annual tax statement (s 104-107B)', () => {
  it('is Needs review, as the sale is, while an old draft doesn’t match the statement', () => {
    const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 100 });
    const later = sell('2026-09-01', 100, 10, { id: 's1' });
    const bought = buy('2025-07-01', 100, 8, { id: 'b1' });
    const draft = act({
      type: 'ADJUSTMENT',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2026-06-30',
      amount: 10,
    });
    const result = computeTax({
      activities: [bought, pay, later],
      annotations: [amma([pay], { amit: {} })],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
      draftActivities: [draft],
    });
    render(
      <ParcelPickerSheet
        adapter={{ store: new AnnotationStore(new MemoryStore()) } as unknown as DataAdapter}
        sale={later}
        pool={result.salePools['s1']!}
        existing={undefined}
        parcelInput={result.parcelInput}
        statementReview={result.statementReview}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    expect(screen.getByText(/Gain or loss on this sale/).textContent).toContain('Needs review');
  });
});
