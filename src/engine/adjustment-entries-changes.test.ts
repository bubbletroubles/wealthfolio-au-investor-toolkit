// Every order of changing a statement here and its cost base entry in Wealthfolio (design spec,
// "Entries no statement matches"; ITAA 1997 s 104-107B). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { act, amma, buy, divAnn, etf, sell, settings as settingsWith } from './test-helpers';
import { EXCLUDED_TAXPAYER_ID } from './accounts';
import type { AdjustmentRecords, Annotation, Settings, TaxActivity } from './types';

const pay = act({ id: 'pay', type: 'DIVIDEND', date: '2026-01-16', amount: 100 });
const held = buy('2024-07-01', 100, 10);
/** As the add-on adds it for FY 2025/26. */
const added = (extra: Partial<TaxActivity> = {}) =>
  act({
    type: 'ADJUSTMENT',
    subtype: 'RETURN_OF_CAPITAL',
    date: '2026-06-30',
    amount: 10,
    notes:
      'FY 2025/26 AMIT excess. Added by AU Investor Toolkit, ref AUIT-7K3F9Q. Keep this text; notes can go before or after.',
    ...extra,
  });
const typed = (extra: Partial<TaxActivity> = {}) => added({ notes: null, ...extra });
const st = (amit: { excess?: number; shortfall?: number } = { excess: 10 }) =>
  amma([pay], { amit });

function run(
  entries: TaxActivity[],
  statements: Annotation[],
  extra: { drafts?: TaxActivity[]; records?: AdjustmentRecords; settings?: Settings } = {},
) {
  const r = computeTax({
    activities: [held, pay, ...entries],
    annotations: statements,
    assetDefaults: [etf],
    fingerprint: activityFingerprint,
    draftActivities: extra.drafts ?? [],
    adjustmentRecords: extra.records,
    settings: extra.settings,
  });
  return {
    ...r,
    /** Entries listed as matching no statement. */
    listed: r.issues
      .filter((i) => i.code === 'amit_adjustment_no_statement')
      .map((i) => i.activityId),
    offered: r.statements.flatMap((s) => s.amitDrafts.map((d) => [d.side, d.amount])),
    codes: r.issues.map((i) => i.code),
  };
}

describe('the entry is changed in Wealthfolio (s 104-107B)', () => {
  it.each([
    ['its amount', { amount: 12 }],
    ['its type, to a notional distribution', { subtype: 'NOTIONAL_DISTRIBUTION' }],
  ])('%s: listed, and nothing is added on top', (_, change) => {
    const e = added(change);
    const r = run([e], [st()]);
    expect(r.listed).toEqual([e.id]);
    expect(r.offered).toEqual([]);
    expect(r.statements[0]!.costBase?.status).toBe('needs_review');
  });

  it('by a cent of rounding: still matched', () => {
    const r = run([added({ amount: 10.01 })], [st()]);
    expect(r.listed).toEqual([]);
    expect(r.offered).toEqual([]);
  });

  it('its date, within the year: still matched', () => {
    const r = run([added({ date: '2025-09-15' })], [st()]);
    expect(r.listed).toEqual([]);
    expect(r.offered).toEqual([]);
  });

  it.each(['2025-06-30', '2027-06-30'])(
    'its date, outside the year (%s): the statement still knows its own, so none is offered',
    (date) => {
      const e = added({ date });
      const r = run([e], [st()]);
      expect(r.listed).toEqual([e.id]);
      expect(r.offered).toEqual([]);
    },
  );

  it('its date, with the comment removed too: the saved year still says whose it is', () => {
    const e = typed({ date: '2027-06-30' });
    const r = run([e], [st()], { records: { [e.id]: { made: true, fy: 2026 } } });
    expect(r.listed).toEqual([e.id]);
    expect(r.offered).toEqual([]);
  });

  it('its date, on one added by 1.8.0: the year is read from that comment', () => {
    const e = added({
      date: '2027-06-30',
      notes:
        'AMIT cost base net amount - excess (reduce cost base), from the FY 2025/26 annual tax statement. Created by Australian Investor Toolkit.',
    });
    expect(run([e], [st()]).offered).toEqual([]);
  });

  it('its account: listed there, and the statement offers its change again', () => {
    const e = added({ accountId: 'acc2' });
    const r = run([e], [st()]);
    expect(r.listed).toEqual([e.id]);
    expect(r.offered).toEqual([['excess', 10]]);
  });

  it('it is deleted: offered again, with nothing listed', () => {
    const r = run([], [st()], { records: { gone: { made: true } } });
    expect(r.listed).toEqual([]);
    expect(r.offered).toEqual([['excess', 10]]);
  });

  it('notes are written around the comment, or it is removed: still known', () => {
    const noted = added({ notes: `Checked.\n${added().notes} See the PDF.` });
    expect(run([noted], []).listed).toEqual([noted.id]);
    const bare = typed();
    expect(run([bare], [], { records: { [bare.id]: { made: true } } }).listed).toEqual([bare.id]);
  });

  it('it is imported again under a new ID: known by its reference', () => {
    const again = added({ id: 'imported-again' });
    expect(
      run([again], [], { records: { old: { made: true, ref: 'AUIT-7K3F9Q' } } }).listed,
    ).toEqual(['imported-again']);
  });
});

describe('the statement is changed in the add-on (s 104-107B)', () => {
  it.each([
    ['raised', { excess: 14 }],
    ['lowered', { excess: 6 }],
    ['made a shortfall', { shortfall: 10 }],
    ['cleared', {}],
  ])('the figure is %s: the old entry is listed', (_, amit) => {
    const e = added();
    const r = run([e], [st(amit)]);
    expect(r.listed).toEqual([e.id]);
    expect(r.offered).toEqual([]);
  });

  it('a shortfall made an excess: the old entry is listed', () => {
    const e = added({ subtype: 'NOTIONAL_DISTRIBUTION' });
    expect(run([e], [st({ excess: 10 })]).listed).toEqual([e.id]);
  });

  it('corrected and then put back: nothing is left to do', () => {
    const r = run([added()], [st()]);
    expect(r.listed).toEqual([]);
    expect(r.statements[0]!.others).toBeUndefined();
    expect(r.codes).not.toContain('amit_adjustment_not_posted');
  });

  it('deleted and entered again with another figure: the old entry is listed', () => {
    const e = added();
    expect(run([e], []).listed).toEqual([e.id]);
    expect(run([e], [st({ excess: 14 })]).listed).toEqual([e.id]);
    expect(run([e], [st()]).listed).toEqual([]);
  });

  it('moved to another account, leaving the entry: listed in the old one', () => {
    const e = added();
    const there = act({ id: 'pay2', type: 'DIVIDEND', date: '2026-01-16', accountId: 'acc2' });
    const r = run([e, there], [amma([there], { accountId: 'acc2', amit: { excess: 10 } })]);
    expect(r.listed).toEqual([e.id]);
    expect(r.offered).toEqual([['excess', 10]]);
  });

  it('one account’s statement is corrected: another account’s is left alone', () => {
    const mine = added();
    const theirs = added({ accountId: 'acc2' });
    const there = act({ id: 'pay2', type: 'DIVIDEND', date: '2026-01-16', accountId: 'acc2' });
    const r = run(
      [mine, theirs, there],
      [st({ excess: 14 }), amma([there], { accountId: 'acc2', amit: { excess: 10 } })],
    );
    expect(r.listed).toEqual([mine.id]);
  });

  it('two years: correcting the earlier one leaves the later one matched', () => {
    const early = added({ date: '2025-06-30', notes: null });
    const late = added();
    const r = run([early, late], [amma([], { fy: 2025, amit: { excess: 14 } }), st()]);
    expect(r.listed).toEqual([early.id]);
    expect(r.statements.find((s) => s.statement.fy === 2026)!.others).toBeUndefined();
  });
});

describe('drafts, typed entries and answers (s 104-107B)', () => {
  it('a draft that no longer matches is listed until it is edited or deleted', () => {
    const d = added();
    expect(run([], [st({ excess: 14 })], { drafts: [d] }).listed).toEqual([d.id]);
    expect(run([], [st({ excess: 14 })]).offered).toEqual([['excess', 14]]);
  });

  it('a draft approved after the statement was corrected is still listed', () => {
    const e = added();
    expect(run([e], [st({ excess: 14 })]).listed).toEqual([e.id]);
  });

  it('two entries already posted: only the one that doesn’t match is listed', () => {
    const [old, fresh] = [added(), added({ amount: 14 })];
    expect(run([old, fresh], [st({ excess: 14 })]).listed).toEqual([old.id]);
  });

  it('two entries with the right amount: the second is listed', () => {
    const [first, second] = [added(), added()];
    expect(run([first, second], [st()]).listed).toEqual([second.id]);
  });

  it('the change typed in as two parts: both are listed', () => {
    const parts = [typed({ amount: 4 }), typed({ amount: 6 })];
    const r = run(parts, [st()]);
    expect(r.listed).toEqual(parts.map((p) => p.id));
    expect(r.offered).toEqual([]);
  });

  it('typed in before the statement was entered, with another figure: listed', () => {
    const e = typed({ amount: 9 });
    expect(run([e], [st()]).listed).toEqual([e.id]);
  });

  it('kept, then the statement’s own change added: nothing is left to do', () => {
    const [other, fresh] = [typed({ amount: 3 }), added()];
    const records = { [other.id]: { kept: activityFingerprint(other) } };
    const r = run([other, fresh], [st()], { records });
    expect(r.listed).toEqual([]);
    expect(r.offered).toEqual([]);
    expect(r.codes).not.toContain('amit_adjustment_unmatched');
    expect(r.statements[0]!.costBase?.status).not.toBe('needs_review');
  });

  it('in an account in no tax return: left out with everything else there', () => {
    const e = added({ accountId: 'acc2' });
    const set = settingsWith({
      accounts: [{ accountId: 'acc2', taxpayerId: EXCLUDED_TAXPAYER_ID, ownershipPct: 100 }],
    });
    expect(run([e], [], { settings: set }).listed).toEqual([]);
  });
});

describe('updating from 1.7.1, with its statements and entries (s 104-107B)', () => {
  const old = () =>
    added({
      notes:
        'AMIT cost base net amount - excess (reduce cost base), from the FY 2025/26 annual tax statement. Created by Australian Investor Toolkit.',
    });

  it('before correcting anything, says nothing new', () => {
    const r = run([old()], [st()]);
    expect(r.listed).toEqual([]);
    expect(r.offered).toEqual([]);
  });

  it('after correcting a figure, lists the old entry', () => {
    const e = old();
    expect(run([e], [st({ excess: 14 })]).listed).toEqual([e.id]);
  });

  it('a change already added twice is flagged straight away', () => {
    const [first, second] = [old(), added({ amount: 14 })];
    expect(run([first, second], [st({ excess: 14 })]).listed).toEqual([first.id]);
  });
});

describe('years, kept entries and statements with both sides (s 104-107B)', () => {
  const later = (amit = { excess: 20 }) => amma([], { fy: 2027, amit });

  it('an entry with no statement adds no year of its own to the results (s 104-107B)', () => {
    const r = run([added()], []);
    expect(r.years.map((y) => y.fy).every((fy) => Number.isFinite(fy))).toBe(true);
    expect(r.listed).toHaveLength(1);
  });

  it('a typed entry that could be either year’s is the earlier one’s while it waits (s 104-107B)', () => {
    const e = typed({ date: '2026-08-15' });
    const r = run([e], [st({ excess: 14 }), later()]);
    expect(r.listed).toEqual([e.id]);
    expect(r.issues.find((i) => i.code === 'amit_adjustment_no_statement')!.fy).toBe(2026);
    // The later year has its own item and its own change to add.
    expect(r.offered).toEqual([['excess', 20]]);
    expect(r.statements.find((s) => s.statement.fy === 2027)!.others).toBeUndefined();
  });

  it('a year with no change to make doesn’t take it from the year it is dated in (s 104-107B)', () => {
    const [mine, e] = [
      typed({ date: '2027-06-30', amount: 20 }),
      typed({ date: '2026-08-15', amount: 7 }),
    ];
    const r = run([mine, e], [st({}), later()]);
    expect(r.statements.find((s) => s.statement.fy === 2026)!.others).toBeUndefined();
    expect(r.statements.find((s) => s.statement.fy === 2027)!.others).toHaveLength(1);
  });

  it('a kept entry whose year is still a guess stays Estimated, with nothing to do (s 104-107B)', () => {
    const e = typed({ date: '2026-08-15' });
    const records = { [e.id]: { kept: activityFingerprint(e) } };
    const r = run([e], [], { records });
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('estimated');
    expect(r.codes).not.toContain('amit_adjustment_unmatched');
  });

  it('but not a year whose own change is already there (s 104-107B)', () => {
    const [mine, e] = [added(), typed({ date: '2026-08-15', amount: 7 })];
    const r = run([mine, e], [st(), later()]);
    expect(r.listed).toEqual([e.id]);
    expect(r.statements.find((s) => s.statement.fy === 2026)!.others).toBeUndefined();
    expect(r.offered).toEqual([]);
  });

  it('a kept entry is never counted as the statement’s change (s 104-107B)', () => {
    const e = typed();
    const records = { [e.id]: { kept: activityFingerprint(e) } };
    const r = run([e], [st()], { records });
    expect(r.offered).toEqual([['excess', 10]]);
    expect(r.listed).toEqual([]);
    // Settled, so it is not left Estimated with nothing saying why.
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('confirmed');
  });

  it('a statement with both sides still says to correct its figures (s 104-107B)', () => {
    const r = run([typed({ amount: 7 })], [st({ excess: 10, shortfall: 4 })]);
    expect(r.codes).toContain('amit_adjustment_not_posted');
    expect(r.listed).toHaveLength(1);
  });
});

describe('what an entry left over puts in doubt (s 104-107B)', () => {
  const later = sell('2026-09-01', 10, 12);
  const sale = (r: ReturnType<typeof computeTax>) =>
    r.years.flatMap((y) => y.disposals).find((d) => d.activityId === later.id)!;

  it.each([
    ['set as a company share', [{ ...etf, structure: 'ordinary_share' as const }]],
    ['with no type set', []],
  ])('the entry and later sales, on a holding now %s (s 104-107B)', (_, assetDefaults) => {
    const e = added();
    const r = computeTax({
      activities: [held, pay, e, later],
      annotations: [st({})],
      assetDefaults,
      fingerprint: activityFingerprint,
    });
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('needs_review');
    expect(sale(r).status).toBe('needs_review');
    expect(r.parcels[0]!.costBase).toBeCloseTo(891, 6);
  });

  it.each([
    ['a draft left after the change was cleared', {}, [], [added()]],
    ['a draft beside the matching entry', { excess: 10 }, [added()], [added({ amount: 7 })]],
  ])('sales, for %s (s 104-107B)', (_, amit, entries, drafts) => {
    const r = run([...entries, later], [st(amit)], { drafts });
    expect(sale(r).status).toBe('needs_review');
    expect(sale(r).reasons).toContainEqual(
      expect.objectContaining({
        issue: expect.objectContaining({ code: 'amit_adjustment_no_statement' }),
      }),
    );
  });
});

describe('left-over entries beside other problems (s 104-107B)', () => {
  const sold = (date: string) => sell(date, 10, 12);
  const of = (r: ReturnType<typeof computeTax>, id: string) =>
    r.years.flatMap((y) => y.disposals).filter((d) => d.activityId === id);

  it('a sale before the posted change still says to re-date it (s 104-107B)', () => {
    // Only where the holding isn't a trust: a trust's share is applied before the sale anyway.
    const s = sold('2026-09-01');
    const r = computeTax({
      activities: [held, pay, added({ date: '2026-10-01' }), s],
      annotations: [st()],
      assetDefaults: [{ ...etf, structure: 'ordinary_share' }],
      fingerprint: activityFingerprint,
      draftActivities: [added({ amount: 7 })],
    });
    expect(JSON.stringify(of(r, s.id)[0]!.reasons)).toContain('amit_adjustment_no_statement');
    expect(of(r, s.id)[0]!.notes.join(' ')).toContain('date it on or before the sale');
  });

  it('units bought just after the year, which can still take a share of it (s 104-107B)', () => {
    // A June distribution with its record date in July: units bought on 2 July are on it.
    const june = divAnn(pay.id, { periodEnd: '2026-06-30', recordDate: '2026-07-08' });
    const [bought, s] = [buy('2026-07-02', 50, 10), sold('2026-09-01')];
    const gone = sell('2026-07-01', 100, 12);
    const r = run([gone, bought, s], [st(), june], { drafts: [added({ amount: 7 })] });
    expect(of(r, s.id)[0]!.status).toBe('needs_review');
  });

  it('a return of capital shared at its record date, and units sold before it was paid (s 104-107B)', () => {
    const e = added();
    const s = sold('2026-06-15');
    const r = computeTax({
      activities: [held, pay, s, e],
      annotations: [st({}), divAnn(e.id, { recordDate: '2026-06-01' })],
      assetDefaults: [{ ...etf, structure: 'ordinary_share' }],
      fingerprint: activityFingerprint,
    });
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('needs_review');
    // The sale itself, and the gain on the units sold before the return was paid.
    expect(of(r, s.id).map((d) => d.status)).toEqual(['needs_review']);
    expect(of(r, e.id).map((d) => d.status)).toEqual(['needs_review']);
  });
});
