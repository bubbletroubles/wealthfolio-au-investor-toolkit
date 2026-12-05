// Pre-CGT assets, acquired before 20 September 1985 (ITAA 1997 s 149-10; design spec, "CGT
// changes from 1 July 2027"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { isPreCgt } from './cgt-1985';
import { computeTax } from './compute';
import { parcelOutcome } from './matching';
import { buildParcels } from './parcels';
import { defaultSettings, setMatchingDefault } from './settings';
import { act, buy, sell } from './test-helpers';

describe('isPreCgt (s 149-10(a))', () => {
  it('is pre-CGT only when acquired before 20 September 1985', () => {
    expect(isPreCgt('1985-09-19')).toBe(true);
    expect(isPreCgt('1985-09-20')).toBe(false);
  });
});

describe('a pre-CGT parcel sold before 1 July 2027 (s 104-10(5))', () => {
  it('disregards the gain on a sale (s 104-10(5)(a)), and notes when CGT event K6 could still apply (s 104-230(9))', () => {
    const r = buildParcels({
      activities: [buy('1980-03-01', 100, 2), sell('2026-03-01', 100, 50)],
    });
    const d = r.disposals[0]!;
    expect(d.proceeds).toBeCloseTo(5000);
    expect(d.costBase).toBeCloseTo(200);
    expect(d.gainOrLoss).toBe(0);
    expect(d.discountEligible).toBe(false);
    expect(d.notes.join(' ')).toMatch(/s 104-10\(5\)/);
    expect(d.notes.join(' ')).toMatch(/K6/);
  });

  it('disregards a loss too (s 104-10(5): a capital gain or capital loss)', () => {
    const r = buildParcels({ activities: [buy('1984-01-01', 10, 20), sell('2026-03-01', 10, 5)] });
    expect(r.disposals[0]!.gainOrLoss).toBe(0);
  });

  it('counts the gain on a parcel bought on 20 September 1985, the first post-CGT day', () => {
    const r = buildParcels({
      activities: [buy('1985-09-20', 100, 2), sell('2026-03-01', 100, 50)],
    });
    expect(r.disposals[0]!.gainOrLoss).toBeCloseTo(4800);
    expect(r.disposals[0]!.discountEligible).toBe(true);
  });

  it('disregards the gain from a return of capital larger than the cost base (s 104-135(5), s 104-71(7), s 104-107A(4))', () => {
    const r = buildParcels({
      activities: [
        buy('1982-01-10', 10, 10),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-01-10', amount: 150 }),
      ],
    });
    expect(r.parcels[0]!.costBase).toBe(0);
    const d = r.disposals.find((x) => x.kind === 'capital_return_excess')!;
    expect(d.gainOrLoss).toBe(0);
    expect(d.notes.join(' ')).toMatch(/s 104-135\(5\)/);
  });

  it('leaves the gain out of the year totals (label 18H)', () => {
    const r = computeTax({
      activities: [buy('1980-03-01', 100, 2), sell('2026-03-01', 100, 50)],
      annotations: [],
      assetDefaults: [],
    });
    expect(r.years.find((y) => y.fy === 2026)!.cgt.totalCurrentYearGains).toBe(0);
  });
});

describe('choosing parcels when one is pre-CGT (s 104-10(5)(a))', () => {
  it('Minimise CGT sells the pre-CGT parcel first, since its gain is disregarded: 1980 at $1,000 and 2020 at $9,000, one sold for $10,000', () => {
    const r = computeTax({
      activities: [
        buy('1980-03-01', 1, 1000, { id: 'old' }),
        buy('2020-03-01', 1, 9000, { id: 'recent' }),
        sell('2026-03-01', 1, 10000),
      ],
      annotations: [],
      assetDefaults: [],
      settings: setMatchingDefault(
        defaultSettings(['acc1']),
        'default',
        'minimise_cgt',
        '2000-01-01',
      ),
    });
    const d = r.years.flatMap((y) => y.disposals).find((x) => x.kind === 'sale')!;
    expect(d.parcelId).toBe('p_old');
    expect(d.gainOrLoss).toBe(0);
  });

  it('scores a pre-CGT parcel and its pending E10 gain as $0 before 1 July 2027 (s 104-107A(4)), and as any parcel from then (s 112-175)', () => {
    const [p] = buildParcels({ activities: [buy('1980-03-01', 1, 1000)] }).parcels;
    const sale = (date: string) => ({
      date,
      proceedsPerUnit: 10000,
      discountRate: 0.5,
      excess: { [p!.id]: { perUnit: 50, taxablePerUnit: 25 } },
    });
    expect(parcelOutcome(p!, sale('2026-03-01'))).toEqual({
      gainPerUnit: 0,
      discountEligible: false,
      taxablePerUnit: 0,
    });
    expect(parcelOutcome(p!, sale('2027-09-01')).gainPerUnit).toBe(9050);
  });
});

describe('a pre-CGT parcel sold from 1 July 2027 (s 112-175)', () => {
  it('counts the gain, since the asset stopped being pre-CGT on 30 June 2027, and is Needs review for the reset cost base', () => {
    const r = buildParcels({
      activities: [buy('1980-03-01', 100, 2), sell('2027-09-01', 100, 50)],
    });
    const d = r.disposals[0]!;
    expect(d.gainOrLoss).toBeCloseTo(4800);
    expect(d.status).toBe('needs_review');
    expect(d.notes.join(' ')).toMatch(/s 112-175/);
  });
});
