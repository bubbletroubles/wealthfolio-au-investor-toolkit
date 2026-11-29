import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { checkAnnotations } from './integrity';
import { act, divAnn } from './test-helpers';

const share = { assetId: 'VAS', structure: 'ordinary_share' as const };

describe('annotation integrity (design spec, "Integrity")', () => {
  it('an annotation saved against the current activity is neither stale nor orphaned', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const r = checkAnnotations([d], [divAnn('d1', { fingerprint: activityFingerprint(d) })], activityFingerprint);
    expect(r.stale.size).toBe(0);
    expect(r.orphaned).toHaveLength(0);
  });

  it('an activity edited after the annotation was saved makes it stale', () => {
    const before = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const after = { ...before, amount: 75 };
    const r = checkAnnotations([after], [divAnn('d1', { fingerprint: activityFingerprint(before) })], activityFingerprint);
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
    const ann = divAnn('d1', { fingerprint: activityFingerprint(before), frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 });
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
