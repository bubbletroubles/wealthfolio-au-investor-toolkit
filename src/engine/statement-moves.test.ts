// A saved annual tax statement whose payments moved, went or changed in Wealthfolio (design spec,
// "A statement whose payments moved"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { act, amma, buy, etf } from './test-helpers';
import type { Annotation, TaxActivity } from './types';

const pay = (date: string, amount: number, extra: Partial<TaxActivity> = {}) =>
  act({ type: 'DIVIDEND', date, amount, ...extra });
const moved = (a: TaxActivity, accountId = 'acc2'): TaxActivity => ({ ...a, accountId });

const first = pay('2026-01-16', 120);
const second = pay('2026-07-16', 80);
const statement = amma([first, second], { amit: { excess: 10 } });
const adjustment = (accountId: string) =>
  act({
    type: 'ADJUSTMENT',
    subtype: 'RETURN_OF_CAPITAL',
    date: '2026-06-30',
    amount: 10,
    accountId,
  });

const run = (activities: TaxActivity[], annotations: Annotation[] = [statement]) =>
  computeTax({
    activities,
    annotations,
    assetDefaults: [etf],
    fingerprint: activityFingerprint,
    accountNames: { acc1: 'Old broker', acc2: 'New broker' },
  });
const messages = (r: ReturnType<typeof run>) =>
  r.issues.filter((i) => i.code === 'statement_payments_changed').map((i) => i.message);
const codes = (r: ReturnType<typeof run>) => r.issues.map((i) => i.code);
const held = (accountId: string) => buy('2025-07-01', 100, 10, { accountId });

describe('payments moved to another account', () => {
  const r = run([held('acc2'), moved(first), moved(second)]);
  const st = r.statements[0]!;

  it('says where they are, and that the statement can follow them', () => {
    expect(st.status).toBe('needs_review');
    expect(st.changes?.move).toMatchObject({ accountId: 'acc2', taken: false });
    expect(messages(r)).toEqual([
      'FY 2025/26 annual tax statement: its payments are now in New broker. Open it to move the statement there.',
    ]);
  });

  it('offers no cost base adjustment for the account they left (s 104-107B)', () => {
    expect(st.amitDrafts).toEqual([]);
    expect(codes(r)).not.toContain('amit_adjustment_not_posted');
  });

  it('flags the adjustment left behind, in an account with no units', () => {
    const left = adjustment('acc1');
    const out = run([held('acc2'), moved(first), moved(second), left]);
    expect(
      out.issues.some(
        (i) => i.code === 'cost_adjustment_without_parcels' && i.activityId === left.id,
      ),
    ).toBe(true);
    expect(out.statements[0]!.amitPosted.ids).toEqual([left.id]);
  });

  it('the account already has a statement for the year: says so', () => {
    const out = run(
      [held('acc2'), moved(first), moved(second)],
      [statement, amma([], { accountId: 'acc2' })],
    );
    expect(out.statements.find((s) => s.statement.accountId === 'acc1')!.changes?.move?.taken).toBe(
      true,
    );
  });

  it('only some moved: the statement stays, and says how many went', () => {
    const out = run([held('acc1'), first, moved(second)]);
    expect(out.statements[0]!.changes?.move).toBeUndefined();
    expect(messages(out)[0]).toContain('1 of the payments it covers is now in New broker.');
  });
});

describe('payments deleted and entered again (a re-import)', () => {
  const again = [
    pay('2026-01-16', 120, { accountId: 'acc2' }),
    pay('2026-07-16', 80, { accountId: 'acc2' }),
  ];

  it('finds the account whose payments add up to the statement’s net cash', () => {
    const r = run([held('acc2'), ...again]);
    expect(r.statements[0]!.changes?.move?.payments.map((p) => p.id)).toEqual(
      again.map((p) => p.id),
    );
  });

  it('two accounts that would fit: it doesn’t guess', () => {
    const other = again.map((p) => ({ ...p, id: `${p.id}x`, accountId: 'acc3' }));
    const r = run([held('acc2'), ...again, ...other]);
    expect(r.statements[0]!.changes?.move).toBeUndefined();
    expect(messages(r)[0]).toContain('2 of the payments it covers are no longer in Wealthfolio.');
  });
});

describe('a payment edited in place', () => {
  it('says it was changed, not moved', () => {
    const r = run([held('acc1'), { ...first, amount: 121 }, second]);
    expect(messages(r)[0]).toContain('1 of the payments it covers was changed in Wealthfolio.');
  });
});
