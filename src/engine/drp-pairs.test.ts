// A dividend partly reinvested, recorded as two activities (design spec, "Reinvested dividends").
// Made-up figures (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { otherPartOf, tfnForParts } from './drp-pairs';
import { activityFingerprint } from './fingerprint';
import { act, amma, buy, divAnn } from './test-helpers';
import type { Annotation, AssetDefaults, DividendAnnotation, TaxActivity } from './types';

const share: AssetDefaults = { assetId: 'VAS', structure: 'ordinary_share' };
const held = buy('2025-01-10', 1000, 1);
const drip = act({
  id: 'drip',
  type: 'DIVIDEND',
  subtype: 'DRIP',
  date: '2025-09-26',
  quantity: 34,
  unitPrice: 2,
  amount: 68,
});
const cash = act({ id: 'cash', type: 'DIVIDEND', date: '2025-09-26', amount: 2 });

const details = (
  on: TaxActivity,
  other: TaxActivity | undefined,
  extra: Partial<DividendAnnotation> = {},
) =>
  divAnn(on.id, {
    frankedAud: 70,
    unfrankedAud: 0,
    frankingCreditAud: undefined,
    exDate: '2025-09-10',
    fingerprint: activityFingerprint(on),
    ...(other && { pairedWith: { activityId: other.id, fingerprint: activityFingerprint(other) } }),
    ...extra,
  });

const compute = (activities: TaxActivity[], annotations: Annotation[], assets = [share]) => {
  const r = computeTax({
    activities: [held, ...activities],
    annotations,
    assetDefaults: assets,
    fingerprint: activityFingerprint,
    asOf: '2026-12-21',
  });
  return { ...r, income: r.years.flatMap((y) => y.income) };
};
const codes = (r: ReturnType<typeof compute>) => r.issues.map((i) => i.code);

describe('the reinvested and cash parts saved as one dividend (ITAA 1936 s 44(1))', () => {
  it.each([
    ['cash', cash, drip],
    ['reinvested', drip, cash],
  ])('are one payment of the whole amount, saved on the %s part', (_, on, other) => {
    const r = compute([drip, cash], [details(on, other)]);
    expect(r.income).toHaveLength(1);
    expect(r.income[0]).toMatchObject({
      activityId: on.id,
      cashAud: 70,
      frankedAud: 70,
      unfrankedAud: 0,
      frankingCreditAud: 30,
      amountsStatus: 'confirmed',
      parts: { otherId: other.id, reinvestedAud: 68, cashAud: 2 },
    });
    expect(codes(r)).not.toContain('dividend_without_franking');
    // Counted once in the return (item 11T, franked amounts).
    const label = r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '11T')!;
    expect(label.amountAud).toBe(70);
  });

  it('leave the shares and their cost base as the reinvested activity has them (ATO, "Dividend reinvestment plans")', () => {
    const bought = (annotations: Annotation[]) =>
      compute([drip, cash], annotations).parcels.find((p) => p.sourceActivityId === 'drip');
    expect(bought([details(cash, drip)])).toMatchObject({ units: 34, costBase: 68 });
    expect(bought([details(cash, drip)])).toEqual(bought([]));
  });

  it('count the tax taken from either part', () => {
    const taxed = { ...cash, amount: 1, tax: 1 };
    const r = compute([drip, taxed], [details(taxed, drip, { taxFieldMeans: 'tfn' })]);
    expect(r.income[0]).toMatchObject({ tfnWithheldAud: 1, amountsStatus: 'confirmed' });
  });

  it('still need review when the statement’s figures don’t come to both, saying by how much', () => {
    const r = compute([drip, cash], [details(cash, drip, { frankedAud: 75 })]);
    expect(r.income[0]!.amountsStatus).toBe('needs_review');
    const issue = r.issues.find((i) => i.code === 'dividend_amounts_mismatch')!;
    expect(issue.message).toContain('$5.00 more than Wealthfolio shows');
    expect(issue.message).not.toContain('combine');
  });
});

describe('two parts not saved as one', () => {
  it('stay two payments, the item naming the other part', () => {
    const r = compute([drip, cash], [details(cash, undefined)]);
    expect(r.income.map((i) => i.activityId).sort()).toEqual(['cash', 'drip']);
    const issue = r.issues.find((i) => i.code === 'dividend_amounts_mismatch')!;
    expect(issue.message).toContain('$68.00 more than Wealthfolio shows');
    expect(issue.message).toContain('$68.00 reinvested from this holding that day');
    expect(r.issues.find((i) => i.code === 'dividend_without_franking')!.message).toContain(
      '$2.00 in cash',
    );
  });

  it('a leftover balance that fell: one reinvested activity of the dividend, less than its shares cost', () => {
    // $70 paid and $0.90 of the balance brought forward buy $70.90 of shares.
    const whole = { ...drip, quantity: 35.45, amount: 70 };
    const r = compute([whole], [details(whole, undefined)]);
    expect(r.income[0]).toMatchObject({ cashAud: 70, amountsStatus: 'confirmed' });
    expect(r.parcels.find((p) => p.sourceActivityId === 'drip')!.costBase).toBeCloseTo(70.9);
  });
});

describe('a change in Wealthfolio after the parts were saved as one', () => {
  const saved = [details(cash, drip)];

  it('to the other part’s amount: still one payment, Needs review', () => {
    const r = compute([{ ...drip, amount: 60 }, cash], saved);
    expect(r.income).toHaveLength(1);
    expect(r.income[0]).toMatchObject({ cashAud: 62, amountsStatus: 'needs_review' });
    expect(codes(r)).toContain('annotation_stale');
  });

  it('the other part deleted: only what is left is counted, Needs review', () => {
    const r = compute([cash], saved);
    expect(r.income).toHaveLength(1);
    expect(r.income[0]).toMatchObject({ cashAud: 2, amountsStatus: 'needs_review' });
    expect(r.issues.find((i) => i.code === 'annotation_stale')!.message).toContain(
      'no longer in Wealthfolio',
    );
  });

  it('the part with the details deleted: the other is a payment again, and the details an orphan', () => {
    const r = compute([drip], saved);
    expect(r.income.map((i) => i.activityId)).toEqual(['drip']);
    expect(codes(r)).toContain('annotation_orphaned');
  });

  it('the part left has no details, so it is Needs review even with a usual franking %', () => {
    const usual = [{ ...share, frankingPct: 0 }];
    const r = compute([drip], saved, usual);
    expect(r.income[0]).toMatchObject({ activityId: 'drip', amountsStatus: 'needs_review' });
    const item = r.issues.find((i) => i.code === 'annotation_stale' && i.activityId === 'drip')!;
    expect(r.income[0]!.reasons).toContainEqual({ kind: 'issue', issue: item });
    // Until it has its own.
    const own = details(drip, undefined, { frankedAud: 68 });
    expect(compute([drip], [...saved, own], usual).income[0]!.amountsStatus).toBe('confirmed');
    // Or is never combined.
    const trust: AssetDefaults[] = [{ assetId: 'VAS', structure: 'etf_amit' }];
    expect(codes(compute([drip], saved, trust))).not.toContain('annotation_stale');
  });

  it.each([
    ['day', { date: '2025-10-01' }],
    ['account', { accountId: 'other' }],
    ['kind', { subtype: null }],
  ])('the other part’s %s: two payments again, Needs review', (_, change) => {
    const r = compute([{ ...drip, ...change }, cash], saved);
    expect(r.income).toHaveLength(2);
    expect(r.income.find((i) => i.activityId === 'cash')!.amountsStatus).toBe('needs_review');
  });
});

describe('one part counts for one dividend only', () => {
  it('details on both parts (a restored backup): counted separately, Needs review', () => {
    const r = compute([drip, cash], [details(cash, drip), details(drip, cash)]);
    expect(r.income).toHaveLength(2);
    for (const i of r.income) expect(i.amountsStatus).toBe('needs_review');
  });

  it.each([
    ['moved to another account', { accountId: 'other' }],
    ['no longer a dividend', { type: 'INTEREST' as const }],
  ])('details on a payment since %s don’t stop another taking its place', (_, change) => {
    const again = { ...cash, id: 'again' };
    const r = compute(
      [drip, { ...cash, ...change }, again],
      [details(cash, drip), details(again, drip)],
    );
    expect(r.income.find((i) => i.activityId === 'again')).toMatchObject({
      cashAud: 70,
      amountsStatus: 'confirmed',
    });
    expect(r.income.some((i) => i.activityId === 'drip')).toBe(false);
  });

  it('details left from a cash dividend deleted and entered again don’t stop the new one', () => {
    const again = { ...cash, id: 'again' };
    const r = compute([drip, again], [details(cash, drip), details(again, drip)]);
    expect(r.income).toHaveLength(1);
    expect(r.income[0]).toMatchObject({ cashAud: 70, amountsStatus: 'confirmed' });
    expect(codes(r)).not.toContain('annotation_stale');
  });

  it('two cash dividends saved with the same reinvested one: none is combined', () => {
    const second = { ...cash, id: 'cash2' };
    const r = compute([drip, cash, second], [details(cash, drip), details(second, drip)]);
    expect(r.income).toHaveLength(3);
  });
});

it('parts combined before the holding was set as an ETF: the pair is ignored, not Needs review', () => {
  const r = compute(
    [{ ...drip, amount: 60 }, cash],
    [
      details(cash, drip),
      details(drip, undefined, { fingerprint: activityFingerprint({ ...drip, amount: 60 }) }),
    ],
    [{ assetId: 'VAS', structure: 'etf_amit' }],
  );
  expect(r.income).toHaveLength(2);
  expect(codes(r)).not.toContain('annotation_stale');
});

it('an ETF’s parts stay two payments, whose figures come from its annual statement', () => {
  const r = compute(
    [drip, cash],
    [details(cash, drip), amma([drip, cash])],
    [{ assetId: 'VAS', structure: 'etf_amit' }],
  );
  expect(r.income).toHaveLength(2);
});

describe('what is suggested as the other part', () => {
  it('is the only other dividend of the holding in the account that day, one of them reinvested', () => {
    expect(otherPartOf(cash, [drip, cash])?.id).toBe('drip');
    expect(otherPartOf(drip, [drip, cash])?.id).toBe('cash');
  });

  it.each([
    ['another day', [{ ...drip, date: '2025-09-27' }]],
    ['another account', [{ ...drip, accountId: 'b' }]],
    ['another holding', [{ ...drip, assetId: 'X' }]],
    ['another currency', [{ ...drip, currency: 'USD' }]],
    ['two cash dividends', [{ ...cash, id: 'c2' }]],
    ['a return of capital', [{ ...cash, id: 'c2', subtype: 'RETURN_OF_CAPITAL' }]],
    ['more than two that day', [drip, { ...cash, id: 'c2' }]],
  ])('not %s', (_, others) => {
    expect(otherPartOf(cash, [cash, ...others])).toBeUndefined();
  });
});

describe('TFN withheld entered from a statement (TAA 1953 Sch 1 s 12-140)', () => {
  const own = { ...cash, tax: 1 };
  const other = { ...drip, tax: 2 };
  const base = { activity: own, other: undefined, otherSaved: undefined, fieldIsTfn: true };
  const entered = (tfnWithheldAud: number) => details(own, undefined, { tfnWithheldAud });
  const otherSaved = details(other, undefined, { tfnWithheldAud: 5 });
  /** The details as saved for both parts. */
  const together = (p: Pick<Parameters<typeof tfnForParts>[0], 'saved' | 'otherSaved'>) => {
    const r = tfnForParts({ ...base, ...p, other });
    const saved = details(own, other, { tfnWithheldAud: r.tfnWithheldAud });
    return { ...saved, pairedWith: { ...saved.pairedWith!, tfn: r.entered! } };
  };

  it('adds what was entered for the other part, else its tax, when they are combined', () => {
    expect(together({ saved: entered(1), otherSaved: undefined }).tfnWithheldAud).toBe(3);
    expect(together({ saved: entered(1), otherSaved }).tfnWithheldAud).toBe(6);
    expect(together({ saved: undefined, otherSaved }).tfnWithheldAud).toBe(6);
    // Tax of another kind isn't TFN withholding.
    expect(
      tfnForParts({ ...base, saved: entered(1), other, fieldIsTfn: false }).tfnWithheldAud,
    ).toBe(1);
  });

  it('is kept while the parts stay the same', () => {
    const saved = together({ saved: entered(1), otherSaved });
    expect(tfnForParts({ ...base, saved, other })).toEqual({
      tfnWithheldAud: 6,
      entered: { own: 1, other: 5 },
    });
    expect(tfnForParts({ ...base, saved: entered(4) }).tfnWithheldAud).toBe(4);
  });

  it('goes back to each part when they are separated, whatever its tax is now', () => {
    const both = together({ saved: entered(1), otherSaved });
    expect(tfnForParts({ ...base, saved: both })).toEqual({ tfnWithheldAud: 1, givenBack: 5 });
    // Only entered for one: the other goes back to its tax field.
    const one = together({ saved: entered(1), otherSaved: undefined });
    expect(tfnForParts({ ...base, saved: one })).toEqual({ tfnWithheldAud: 1 });
    const theirs = together({ saved: undefined, otherSaved });
    expect(tfnForParts({ ...base, saved: theirs })).toEqual({ givenBack: 5 });
  });

  it('counts each part once when combined from the other part after a save was cut off', () => {
    // The first part's details already cover both, and the other part's were never removed.
    const swap = { ...base, activity: other, other: own };
    const both = together({ saved: entered(1), otherSaved });
    expect(tfnForParts({ ...swap, saved: otherSaved, otherSaved: both })).toEqual({
      tfnWithheldAud: 6,
      entered: { own: 5, other: 1 },
    });
    // Entered for one part only: the other's is its tax.
    const theirs = together({ saved: undefined, otherSaved });
    expect(tfnForParts({ ...swap, saved: undefined, otherSaved: theirs })).toEqual({
      tfnWithheldAud: 6,
      entered: { own: 5 },
    });
  });

  it('is left to the tax fields when nothing was entered', () => {
    expect(tfnForParts({ ...base, saved: undefined, other }).tfnWithheldAud).toBeUndefined();
  });
});
