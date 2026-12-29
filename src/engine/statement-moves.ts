// What became of the payments a saved annual tax statement covers: moved to another account,
// deleted or edited in Wealthfolio, and whether the statement can follow them (design spec,
// "A statement whose payments moved").
import { fingerprintMatches } from './fingerprint';
import { SUBTYPE_RETURN_OF_CAPITAL } from './activity-steps';
import { attributeFy } from './income';
import { agrees } from './nz-credit';
import type { DividendAnnotation, DistributionAnnotation, TaxActivity } from './types';

const isPayment = (a: TaxActivity) =>
  a.type === 'DIVIDEND' && a.subtype !== SUBTYPE_RETURN_OF_CAPITAL;

/**
 * Payments a new statement probably covers: trust distributions for the holding in
 * the account whose estimated year is the statement's year (the July payment
 * belongs to the June period), and not already on another statement.
 */
export function suggestPayments(input: {
  accountId: string;
  assetId: string;
  fy: number;
  activities: TaxActivity[];
  dividendAnnotations: Map<string, DividendAnnotation>;
  linkedElsewhere: Set<string>;
  fyStart?: string;
}): TaxActivity[] {
  return input.activities.filter(
    (a) =>
      isPayment(a) &&
      a.accountId === input.accountId &&
      a.assetId === input.assetId &&
      !input.linkedElsewhere.has(a.id) &&
      attributeFy(a, 'etf_amit', input.dividendAnnotations.get(a.id), { fyStart: input.fyStart })
        .fy === input.fy,
  );
}

export interface StatementPaymentChanges {
  /** Payments it covers that are now in another account. */
  elsewhere: TaxActivity[];
  /** How many are now under another holding, in any account. */
  otherHolding: number;
  /** Accounts among those of `elsewhere` that are in no tax return. */
  leftOut: string[];
  /** How many it covers that are no longer in Wealthfolio. */
  gone: number;
  /** How many are still in place but changed since the statement was saved. */
  edited: number;
  /** Where the statement belongs now, when none of its payments are left where it is. */
  move?: {
    accountId: string;
    /** The payments it would cover there. */
    payments: TaxActivity[];
    /** That account already has a statement for this holding and year. */
    taken: boolean;
  };
}

export function statementPaymentChanges(
  s: DistributionAnnotation,
  input: {
    activities: TaxActivity[];
    activityById: Map<string, TaxActivity>;
    /** Every activity, those in accounts left out of tax included: they are not deleted. */
    recorded: TaxActivity[];
    statements: DistributionAnnotation[];
    dividendAnnotations: Map<string, DividendAnnotation>;
    fyStart: string;
    fingerprint?: (a: TaxActivity) => string;
  },
): StatementPaymentChanges | undefined {
  const { activities, activityById, statements, fingerprint } = input;
  const elsewhere: TaxActivity[] = [];
  let here = 0;
  let otherHolding = 0;
  let gone = 0;
  let edited = 0;
  for (const p of s.payments) {
    const a = activityById.get(p.activityId) ?? input.recorded.find((x) => x.id === p.activityId);
    if (!a) gone++;
    else if (a.assetId !== s.assetId) otherHolding++;
    else if (a.accountId !== s.accountId) elsewhere.push(a);
    else {
      here++;
      if (fingerprint && !fingerprintMatches(a, p.fingerprint, fingerprint)) edited++;
    }
  }
  if (!elsewhere.length && !otherHolding && !gone && !edited) return undefined;
  const leftOut = [
    ...new Set(elsewhere.filter((a) => !activityById.has(a.id)).map((a) => a.accountId)),
  ];
  const changes: StatementPaymentChanges = { elsewhere, leftOut, otherHolding, gone, edited };
  if (here > 0 || otherHolding > 0 || s.payments.length === 0) return changes;

  let found: { accountId: string; payments: TaxActivity[] } | undefined;
  const to = elsewhere[0]?.accountId;
  if (
    to != null &&
    gone === 0 &&
    // Still payments, in an account that counts for tax.
    elsewhere.every((a) => a.accountId === to && isPayment(a) && activityById.has(a.id))
  ) {
    found = { accountId: to, payments: elsewhere };
  } else if (!elsewhere.length && s.cash.net != null) {
    // Deleted and entered again (a re-import, say): the one other account whose payments for
    // the year add up to the statement's net cash.
    const linked = new Set(
      statements.filter((x) => x !== s).flatMap((x) => x.payments.map((p) => p.activityId)),
    );
    const unlinkedIn = (accountId: string) =>
      suggestPayments({
        accountId,
        assetId: s.assetId,
        fy: s.fy,
        activities,
        dividendAnnotations: input.dividendAnnotations,
        linkedElsewhere: linked,
        fyStart: input.fyStart,
      });
    // Payments entered again in its own account are there to tick: they haven't moved.
    if (unlinkedIn(s.accountId).length > 0) return changes;
    const fits = [...new Set(activities.map((a) => a.accountId))]
      .filter((accountId) => accountId !== s.accountId)
      .map((accountId) => ({ accountId, payments: unlinkedIn(accountId) }))
      .filter(
        (c) =>
          c.payments.length > 0 &&
          agrees(
            s.cash.net!,
            c.payments.reduce((t, p) => t + Math.abs(p.amount ?? 0), 0),
          ),
      );
    if (fits.length === 1) found = fits[0];
  }
  if (!found) return changes;
  const taken = statements.some(
    (x) => x.accountId === found.accountId && x.assetId === s.assetId && x.fy === s.fy,
  );
  return { ...changes, move: { ...found, taken } };
}

/** None of its payments are left in its account, so nothing is to be added there. */
export const statementMovedAway = (
  c: StatementPaymentChanges | undefined,
  s: DistributionAnnotation,
) => c != null && (c.move != null || c.elsewhere.length + c.otherHolding === s.payments.length);

/** Why there is no move to an account in no tax return, and what would offer one. */
export const leftOutAdvice = (c: StatementPaymentChanges, accountName: (id: string) => string) =>
  c.leftOut.length === 0
    ? ''
    : `${c.leftOut.map(accountName).join(' and ')} ${c.leftOut.length === 1 ? 'is' : 'are'} in no tax return: assign it to one in Settings to move the statement there. `;

/** The statement's Needs data item: what happened to its payments, and what to do. */
export function paymentChangesMessage(
  c: StatementPaymentChanges,
  accountName: (id: string) => string,
): string {
  if (c.move) {
    const name = accountName(c.move.accountId);
    return c.move.taken
      ? `its payments are now in ${name}, which already has a statement for this year. Open both and delete the one that is wrong.`
      : `its payments are now in ${name}. Open it to move the statement there.`;
  }
  const parts: string[] = [];
  if (c.elsewhere.length) {
    const names = [...new Set(c.elsewhere.map((a) => accountName(a.accountId)))].join(' and ');
    parts.push(
      `${c.elsewhere.length} of the payments it covers ${c.elsewhere.length === 1 ? 'is' : 'are'} now in ${names}`,
    );
  }
  if (c.otherHolding)
    parts.push(
      `${c.otherHolding} of the payments it covers ${c.otherHolding === 1 ? 'is' : 'are'} now under another holding`,
    );
  if (c.gone)
    parts.push(
      `${c.gone} of the payments it covers ${c.gone === 1 ? 'is' : 'are'} no longer in Wealthfolio`,
    );
  if (c.edited)
    parts.push(
      `${c.edited} of the payments it covers ${c.edited === 1 ? 'was' : 'were'} changed in Wealthfolio`,
    );
  return `${parts.join('; ')}. ${leftOutAdvice(c, accountName)}Open it to see what saving it would do.`;
}

/** Payments a statement saved under another account can be moved to, by that account's name. */
export function paymentsOfMoves(
  statements: { statement: DistributionAnnotation; changes?: StatementPaymentChanges }[],
  accountName: (id: string) => string,
) {
  const offered = statements.flatMap(({ statement, changes }) =>
    changes?.move && !changes.move.taken
      ? changes.move.payments.map((p) => [p.id, accountName(statement.accountId)] as const)
      : [],
  );
  // Where two could move there, the first is named: the one `statementToOpen` opens.
  return new Map(offered.reverse());
}

/**
 * The statement to open for an account, holding and year: where there is none but one saved
 * under another account can move there, that one, so it isn't entered twice.
 */
export function statementToOpen<T extends { accountId: string; assetId: string; fy: number }>(
  statements: { statement: DistributionAnnotation; changes?: StatementPaymentChanges }[],
  target: T,
): T {
  const same = (s: DistributionAnnotation) => s.assetId === target.assetId && s.fy === target.fy;
  if (statements.some(({ statement: s }) => same(s) && s.accountId === target.accountId))
    return target;
  const saved = statements.find(
    ({ statement: s, changes }) =>
      same(s) && changes?.move?.accountId === target.accountId && !changes.move.taken,
  );
  return saved ? { ...target, accountId: saved.statement.accountId } : target;
}
