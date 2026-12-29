// Cost base entries in Wealthfolio that no annual tax statement matches: a statement corrected,
// deleted or moved after its AMIT change was added (design spec, "Entries no statement matches";
// ITAA 1997 s 104-107B). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { act, amma, buy, etf, sell } from './test-helpers';
import type { AdjustmentRecords, Annotation, TaxActivity } from './types';

const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 100 });
const entry = (amount: number, extra: Partial<TaxActivity> = {}) =>
  act({
    type: 'ADJUSTMENT',
    subtype: 'RETURN_OF_CAPITAL',
    date: '2026-06-30',
    amount,
    ...extra,
  });
const ours = (amount: number) =>
  entry(amount, {
    notes: 'FY 2025/26 AMIT excess. Added by AU Investor Toolkit, ref AUIT-7K3F9Q. Keep this text.',
  });
const held = buy('2025-07-01', 100, 10);

const run = (
  activities: TaxActivity[],
  statements: Annotation[],
  extra: { drafts?: TaxActivity[]; records?: AdjustmentRecords } = {},
) =>
  computeTax({
    activities: [held, pay, ...activities],
    annotations: statements,
    assetDefaults: [etf],
    fingerprint: activityFingerprint,
    draftActivities: extra.drafts ?? [],
    adjustmentRecords: extra.records,
  });
const said = (r: ReturnType<typeof run>) =>
  r.issues.filter((i) => i.code === 'amit_adjustment_no_statement');
const codes = (r: ReturnType<typeof run>) => r.issues.map((i) => i.code);
const statement = (amit: { excess?: number; shortfall?: number }) => amma([pay], { amit });

describe('a statement corrected after its entry was added (s 104-107B)', () => {
  const old = entry(10);
  const r = run([old, sell('2026-03-01', 10, 12)], [statement({ excess: 14 })]);
  const st = r.statements[0]!;

  it('names the old entry and what the statement says now', () => {
    expect(said(r)).toHaveLength(1);
    expect(said(r)[0]).toMatchObject({ activityId: old.id, fy: 2026, annotationKey: st.key });
    expect(said(r)[0]!.message).toContain('$10.00 return of capital');
    expect(said(r)[0]!.message).toContain('$14.00 excess');
  });

  it('offers no second change, and says nothing else about it', () => {
    expect(st.amitDrafts).toEqual([]);
    expect(st.others?.map((i) => i.activityId)).toEqual([old.id]);
    expect(codes(r)).not.toContain('amit_adjustment_not_posted');
    expect(codes(r)).not.toContain('amit_adjustment_unmatched');
  });

  it('marks the cost base and the sale, not the statement’s own figures', () => {
    expect(st.costBase?.status).toBe('needs_review');
    expect(st.status).toBe('confirmed');
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('needs_review');
    expect(r.years.find((y) => y.fy === 2026)!.disposals[0]!.status).toBe('needs_review');
  });

  it('changes no figure', () => {
    const unflagged = run([old, sell('2026-03-01', 10, 12)], []);
    expect(r.parcels[0]!.costBase).toBe(unflagged.parcels[0]!.costBase);
  });
});

describe('other ways an entry is left over (s 104-107B)', () => {
  it('excess corrected to a shortfall', () => {
    const r = run([entry(10)], [statement({ shortfall: 10 })]);
    expect(said(r)[0]!.message).toContain('$10.00 shortfall');
    expect(r.statements[0]!.amitDrafts).toEqual([]);
  });

  it('corrected to nothing', () => {
    const r = run([entry(10)], [statement({})]);
    expect(said(r)[0]!.message).toContain('no cost base change');
    expect(r.statements[0]!.costBase?.status).toBe('needs_review');
  });

  it('a second one added: the one that no longer matches is named', () => {
    const old = entry(10);
    const r = run([old, entry(14)], [statement({ excess: 14 })]);
    expect(said(r).map((i) => i.activityId)).toEqual([old.id]);
  });

  it('a draft not yet approved', () => {
    const draft = entry(10);
    const r = run([], [statement({ excess: 14 })], { drafts: [draft] });
    expect(said(r)[0]!.message).toContain('draft');
    expect(r.statements[0]!.amitDrafts).toEqual([]);
  });

  it('the statement deleted: an entry the toolkit added is still found', () => {
    const left = ours(10);
    const r = run([left], []);
    expect(said(r).map((i) => i.activityId)).toEqual([left.id]);
    expect(codes(r)).not.toContain('amit_adjustment_unmatched');
  });

  it('one added by 1.7.1 is known by its comment, or by the saved ID once that is gone', () => {
    const old = entry(10, { notes: 'AMIT … Created by Australian Investor Toolkit.' });
    expect(said(run([old], []))).toHaveLength(1);
    const bare = entry(10);
    expect(said(run([bare], [], { records: { [bare.id]: { made: true } } }))).toHaveLength(1);
  });

  it('one typed in by hand with no statement is left to the “enter the statement” item', () => {
    const r = run([entry(10)], []);
    expect(said(r)).toEqual([]);
    expect(codes(r)).toContain('amit_adjustment_unmatched');
  });
});

describe('an entry kept as something else (s 104-107B)', () => {
  const old = entry(10);
  const records = { [old.id]: { kept: activityFingerprint(old) } };

  it('lets the statement’s change be added', () => {
    const r = run([old], [statement({ excess: 14 })], { records });
    expect(said(r)).toEqual([]);
    expect(r.statements[0]!.amitDrafts.map((d) => d.amount)).toEqual([14]);
    expect(codes(r)).not.toContain('amit_adjustment_unmatched');
  });

  it('is asked about again once it changes in Wealthfolio', () => {
    const r = run([{ ...old, amount: 11 }], [statement({ excess: 14 })], { records });
    expect(said(r)).toHaveLength(1);
  });
});

describe('a statement that matches its entry (s 104-107B)', () => {
  it('says nothing', () => {
    const r = run([ours(10)], [statement({ excess: 10 })]);
    expect(said(r)).toEqual([]);
    expect(r.statements[0]!.others).toBeUndefined();
  });
});
