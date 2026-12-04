import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { checkAnnotations } from './integrity';
import { act, buy, divAnn, sell } from './test-helpers';
import type { ParcelSelection } from './types';

const share = { assetId: 'VAS', structure: 'ordinary_share' as const };

describe('annotation integrity (design spec, "Integrity")', () => {
  it('an annotation saved against the current activity is neither stale nor orphaned', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const r = checkAnnotations(
      [d],
      [divAnn('d1', { fingerprint: activityFingerprint(d) })],
      activityFingerprint,
    );
    expect(r.stale.size).toBe(0);
    expect(r.orphaned).toHaveLength(0);
  });

  it('an activity edited after the annotation was saved makes it stale', () => {
    const before = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const after = { ...before, amount: 75 };
    const r = checkAnnotations(
      [after],
      [divAnn('d1', { fingerprint: activityFingerprint(before) })],
      activityFingerprint,
    );
    expect([...r.stale]).toEqual(['dividend:d1']);
    expect(r.issues[0]).toMatchObject({ code: 'annotation_stale', annotationKey: 'dividend:d1' });
  });

  it('an annotation whose activity is gone is orphaned', () => {
    const r = checkAnnotations([], [divAnn('gone')], activityFingerprint);
    expect(r.orphaned.map((a) => ('activityId' in a ? a.activityId : ''))).toEqual(['gone']);
    expect(r.issues[0]?.code).toBe('annotation_orphaned');
  });

  it('a stale dividend annotation still applies but its amounts become Needs review', () => {
    const before = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const after = { ...before, date: '2026-03-02' };
    const ann = divAnn('d1', {
      fingerprint: activityFingerprint(before),
      frankedAud: 70,
      unfrankedAud: 0,
      frankingCreditAud: 30,
    });
    const r = computeTax({
      activities: [after],
      annotations: [ann],
      assetDefaults: [share],
      fingerprint: activityFingerprint,
    });
    const line = r.years[0]!.income[0]!;
    expect(line.frankingCreditAud).toBe(30);
    expect(line.amountsStatus).toBe('needs_review');
    expect(r.issues.map((i) => i.code)).toContain('annotation_stale');
  });

  it('without a fingerprint function no integrity check runs (engine unit tests use placeholder fingerprints)', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const r = computeTax({ activities: [d], annotations: [divAnn('d1')], assetDefaults: [share] });
    expect(r.integrity.stale.size).toBe(0);
  });
});

describe('stale parcel selections need review (design spec, "Integrity")', () => {
  it('a Confirmed selection for a sale edited in Wealthfolio becomes Needs review', () => {
    const b = buy('2023-01-10', 100, 10, { id: 'b1' });
    const s = sell('2024-06-10', 100, 15, { id: 's1' });
    const selection: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: activityFingerprint({ ...s, date: '2024-06-01' }), // saved before the date was edited
      status: 'confirmed',
      updatedAt: '',
      picks: [{ parcelId: 'p_b1', units: 100 }],
    };
    const r = computeTax({
      activities: [b, s],
      annotations: [selection],
      assetDefaults: [],
      fingerprint: activityFingerprint,
    });
    expect(r.years[0]!.disposals[0]!.status).toBe('needs_review');
  });
});
