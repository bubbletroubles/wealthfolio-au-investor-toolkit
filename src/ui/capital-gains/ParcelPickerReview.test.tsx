// @vitest-environment jsdom
// A sale's preview has the status the saved sale will: the annual tax statements (design spec,
// "Entries no statement matches"; ITAA 1997 s 104-107B) and locked periods ("Locking past
// sales"; TD 33 para 3). Synthetic fixtures only.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  activityFingerprint,
  computeTax,
  lockMatching,
  type ComputeResult,
  type TaxActivity,
} from '../../engine';
import { act, amma, buy, etf, sell, settings } from '../../engine/test-helpers';
import type { DataAdapter } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import '../shared/test-utils'; // matchMedia shim, and cleanup after each test
import { ParcelPickerSheet } from './ParcelPickerSheet';

const preview = (result: ComputeResult, sale: TaxActivity) => {
  render(
    <ParcelPickerSheet
      adapter={{ store: new AnnotationStore(new MemoryStore()) } as unknown as DataAdapter}
      sale={sale}
      pool={result.salePools[sale.id]!}
      existing={undefined}
      parcelInput={result.parcelInput}
      reviewSale={result.reviewSale}
      accountName="Broker"
      fyStart="07-01"
      onClose={() => undefined}
      onSaved={() => undefined}
    />,
  );
  return screen.getByText(/Gain or loss on this sale/).textContent;
};

const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 100 });
const bought = buy('2025-07-01', 100, 8, { id: 'b1' });

describe('a preview against the annual tax statement (s 104-107B)', () => {
  it('is Needs review, as the sale is, while an old draft doesn’t match the statement', () => {
    const later = sell('2026-09-01', 100, 10, { id: 's1' });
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
    expect(preview(result, later)).toContain('Needs review');
  });

  it('is Needs review for units moved from the statement’s account, as the sale is', () => {
    const later = sell('2026-09-01', 100, 10, { id: 's1', accountId: 'acc2' });
    const moved = (type: 'TRANSFER_OUT' | 'TRANSFER_IN', accountId: string) =>
      act({ type, date: '2026-08-01', quantity: 100, accountId, sourceGroupId: 'g' });
    const result = computeTax({
      activities: [bought, pay, moved('TRANSFER_OUT', 'acc1'), moved('TRANSFER_IN', 'acc2'), later],
      annotations: [amma([pay], { amit: { excess: 10 } })],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
    });
    expect(preview(result, later)).toContain('Needs review');
  });
});

describe('a preview of a locked sale (TD 33 para 3)', () => {
  const sold = sell('2026-06-01', 100, 10, { id: 's1' });
  const locks = lockMatching(settings(), 'me', '2026-06-30', '2026-12-01T00:00:00Z', [
    bought,
    sold,
  ]);
  const run = (activities: TaxActivity[]) =>
    computeTax({ activities, annotations: [], assetDefaults: [], settings: locks });

  it('is Needs review, as the sale is, once the holding changed since the lock', () => {
    const result = run([{ ...bought, unitPrice: 9, amount: 900 }, sold]);
    expect(result.years[0]!.disposals[0]!.status).toBe('needs_review');
    expect(preview(result, sold)).toContain('Needs review');
  });

  it('stays Confirmed while nothing changed', () => {
    const result = run([bought, sold]);
    expect(preview(result, sold)).not.toContain('Needs review');
  });
});
