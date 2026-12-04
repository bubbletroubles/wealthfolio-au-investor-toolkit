// @vitest-environment jsdom
// Opening parcels form (design spec, "Onboarding existing holdings"). Synthetic fixtures only.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { activityFingerprint, type OpeningParcel } from '../../engine';
import { act } from '../../engine/test-helpers';
import type { DataAdapter } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { OpeningParcelSheet } from './OpeningParcelSheet';
import '../shared/test-utils'; // matchMedia shim, and cleanup after each test

describe('opening parcel ids never move (a sale’s parcel selection refers to them)', () => {
  it('re-saving keeps each parcel’s id even when sorting by date changes the order, and a new row gets an id not used before', async () => {
    const transfer = act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'X' });
    const op = (parcelId: string, acquired: string): OpeningParcel => ({
      kind: 'opening_parcel',
      activityId: 'X',
      fingerprint: activityFingerprint(transfer),
      parcelId,
      acquired,
      units: 50,
      costBaseAud: 500,
      status: 'confirmed',
      updatedAt: '2026-01-01T00:00:00Z',
    });
    // op_X_1 was bought after op_X_2: shown sorted by date, so op_X_2 is the first row.
    const existing = [op('op_X_1', '2020-05-04'), op('op_X_2', '2019-03-01')];
    const store = new AnnotationStore(new MemoryStore());
    for (const p of existing) await store.save(p, 2026);
    const adapter = { store } as unknown as DataAdapter;
    render(
      <OpeningParcelSheet
        adapter={adapter}
        activity={transfer}
        existing={existing}
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add another parcel' }));
    fireEvent.change(screen.getByLabelText('Bought on', { selector: '#au-op-date-2' }), {
      target: { value: '2018-01-02' },
    });
    fireEvent.change(screen.getByLabelText('Units', { selector: '#au-op-units-2' }), {
      target: { value: '10' },
    });
    fireEvent.change(screen.getByLabelText('Cost base (AUD)', { selector: '#au-op-cost-2' }), {
      target: { value: '90' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const saved = (await store.loadAll()).filter(
        (a): a is OpeningParcel => a.kind === 'opening_parcel',
      );
      const byId = Object.fromEntries(saved.map((p) => [p.parcelId, p.acquired]));
      expect(saved).toHaveLength(3);
      expect(byId).toMatchObject({ op_X_1: '2020-05-04', op_X_2: '2019-03-01' });
      const added = saved.find((p) => p.acquired === '2018-01-02')!;
      expect(added.parcelId).toMatch(/^op_X_/);
      expect(['op_X_1', 'op_X_2']).not.toContain(added.parcelId);
    });
  });

  it('a deleted parcel’s id is never given to a parcel added later', async () => {
    const transfer = act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 50, id: 'X' });
    const op = (parcelId: string, acquired: string): OpeningParcel => ({
      kind: 'opening_parcel',
      activityId: 'X',
      fingerprint: activityFingerprint(transfer),
      parcelId,
      acquired,
      units: 50,
      costBaseAud: 500,
      status: 'confirmed',
      updatedAt: '2026-01-01T00:00:00Z',
    });
    // op_X_2 was deleted in an earlier save; only op_X_1 is left. A sale may still name op_X_2.
    const existing = [op('op_X_1', '2020-05-04')];
    const store = new AnnotationStore(new MemoryStore());
    await store.save(existing[0]!, 2026);
    const adapter = { store } as unknown as DataAdapter;
    render(
      <OpeningParcelSheet
        adapter={adapter}
        activity={transfer}
        existing={existing}
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add another parcel' }));
    fireEvent.change(screen.getByLabelText('Bought on', { selector: '#au-op-date-1' }), {
      target: { value: '2018-01-02' },
    });
    fireEvent.change(screen.getByLabelText('Units', { selector: '#au-op-units-1' }), {
      target: { value: '10' },
    });
    fireEvent.change(screen.getByLabelText('Cost base (AUD)', { selector: '#au-op-cost-1' }), {
      target: { value: '90' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const saved = (await store.loadAll()).filter(
        (a): a is OpeningParcel => a.kind === 'opening_parcel',
      );
      expect(saved).toHaveLength(2);
      expect(saved.map((p) => p.parcelId)).not.toContain('op_X_2');
    });
  });
});

describe('opening parcel dates', () => {
  it('the day of the transfer itself cannot be the purchase date', () => {
    const transfer = act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100 });
    const adapter = { store: new AnnotationStore(new MemoryStore()) } as unknown as DataAdapter;
    render(
      <OpeningParcelSheet
        adapter={adapter}
        activity={transfer}
        existing={[]}
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    fireEvent.change(screen.getByLabelText('Bought on'), { target: { value: '2025-08-01' } });
    fireEvent.change(screen.getByLabelText('Cost base (AUD)'), { target: { value: '100' } });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/Bought on or after the day of the transfer/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Bought on'), { target: { value: '2025-07-31' } });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
  });
});
