// AMMA statement fields: which figures a failed check points at, and which checks could not
// run for want of a figure (design spec, "AMMA statements").
import type { DistributionAnnotation } from './types';
import { nzCreditInE } from './nz-credit';
import { type StatementCheck, type StatementCheckId, type StatementField } from './statements';

const v = (n: number | undefined) => n ?? 0;

/** A check that could not run because a figure it needs is blank. */
export interface UncheckedStatementCheck {
  id: StatementCheckId | 'nz_credit';
  label: string;
  /** What to enter so the check can run, naming only the blank figures. */
  need: string;
  /** The blank figures that would let it run (any one of a pair, such as excess or shortfall). */
  fields: StatementField[];
}

/**
 * Figures to look at when checks fail: those used by a failing check and by no
 * passing one (a figure that makes another check add up is probably right). If
 * every such figure is also in a passing check, all the failing checks' figures.
 */
export function suspectFields(checks: StatementCheck[]): Set<StatementField> {
  const failing = checks.filter((c) => !c.ok);
  if (failing.length === 0) return new Set();
  const trusted = new Set(checks.filter((c) => c.ok).flatMap((c) => c.vouches ?? c.fields));
  const all = failing.flatMap((c) => c.fields);
  const narrowed = all.filter((f) => !trusted.has(f));
  return new Set(narrowed.length > 0 ? narrowed : all);
}

/** Whose statements print a total foreign income: ids from ISSUER_OPTIONS, as saved with a holding. */
const PRINTS_FOREIGN_TOTAL: ReadonlySet<string> = new Set(['ishares', 'betashares']);

/**
 * The statement has an amount at a foreign income label (ATO questions 19 and 20) and its fund
 * prints the total, but it wasn't entered: a figure left out, not one the statement doesn't have.
 * 19K, 20M or 20O alone counts, as 20E may be what was missed. Where it wasn't (20O can be foreign
 * tax on a capital gain, s 770-10), the total is 0.
 */
export const foreignTotalMissing = (
  s: Pick<DistributionAnnotation, 'labels' | 'foreignTotal'>,
  issuer: string | undefined,
): boolean =>
  s.foreignTotal == null &&
  (['19K', '20E', '20M', '20O', '20F'] as const).some((label) => v(s.labels[label]) !== 0) &&
  PRINTS_FOREIGN_TOTAL.has(issuer ?? '');

/**
 * Whether a passing check confirms 20F (see StatementCheck.vouches). A failing check
 * doesn't: it says something is wrong, not that 20F is right.
 */
export function nzCreditConfirmed(checks: StatementCheck[]): boolean {
  return checks.some((c) => c.ok && (c.vouches ?? c.fields).includes('20F'));
}

/**
 * Checks that could not run because a figure they need is blank, so a statement
 * whose checks all pass isn't shown as fully checked when it wasn't. Blank is often
 * right (not every statement prints an attribution total), so these are notes, not
 * failures. 20F is listed when no check confirms it: depending on how the statement
 * prints it, only the total foreign income and the attribution total, or only the AMIT
 * balance, can.
 *
 * `printed`: the figures this fund's statement has, so one it never prints isn't asked for.
 * Not given, it could have any.
 */
export function uncheckedStatement(
  s: DistributionAnnotation,
  checks: StatementCheck[],
  printed?: ReadonlySet<StatementField>,
): UncheckedStatementCheck[] {
  const { labels, cash, capitalGains: cg } = s;
  const out: UncheckedStatementCheck[] = [];
  const prints = (f: StatementField) => printed == null || printed.has(f);
  const has = (id: StatementCheckId) => checks.some((c) => c.id === id);
  const enter = (parts: (string | false)[]) => `enter ${parts.filter(Boolean).join(' and ')}`;
  const blank = (...pairs: [StatementField, number | undefined][]) =>
    pairs.filter(([, x]) => x == null).map(([f]) => f);

  if (!has('net_cash')) {
    out.push({
      id: 'net_cash',
      label: 'Net cash = gross cash − TFN − non-resident withholding',
      need: enter([cash.gross == null && 'the gross cash', cash.net == null && 'the net cash']),
      fields: blank(['gross', cash.gross], ['net', cash.net]),
    });
  }
  if (
    cg.discounted == null &&
    cg.otherMethod == null &&
    (labels['18A'] != null || labels['18H'] != null)
  ) {
    out.push({
      id: 'net_capital_gain',
      label: '18A and 18H against the capital gains',
      need: 'enter the discounted or other method gains',
      fields: ['discounted', 'otherMethod'],
    });
  }
  const attribution: UncheckedStatementCheck | undefined =
    has('attribution_total') || !prints('attributionTotal')
      ? undefined
      : {
          id: 'attribution_total',
          label: 'Attribution total',
          need: 'enter the attribution total if the statement shows one',
          fields: ['attributionTotal'],
        };
  if (attribution) out.push(attribution);
  const amitEntered = s.amit.excess != null || s.amit.shortfall != null;
  const amit: UncheckedStatementCheck | undefined = has('amit_balance')
    ? undefined
    : {
        id: 'amit_balance',
        label: 'AMIT shortfall − excess against the other figures',
        need: enter([
          cash.gross == null && 'the gross cash',
          !amitEntered && 'the AMIT excess or shortfall (0 if neither)',
        ]),
        fields: [
          ...blank(['gross', cash.gross]),
          ...(amitEntered ? [] : (['excess', 'shortfall'] as const)),
        ],
      };
  if (amit) out.push(amit);
  if (!has('payments')) {
    out.push({
      id: 'payments',
      label: 'Net cash = payments recorded in Wealthfolio',
      need: 'enter the net cash',
      fields: ['net'],
    });
  }

  // 20F: with 20F inside 20E only the AMIT balance confirms it, printed apart only the total
  // foreign income or the attribution total; when the layout can't be told yet, any would.
  if (v(labels['20F']) !== 0) {
    if (!nzCreditConfirmed(checks)) {
      const layout = nzCreditInE(s);
      const foreign = !has('foreign_total') &&
        prints('foreignTotal') && {
          need: 'enter the total foreign income',
          fields: ['foreignTotal'] as StatementField[],
        };
      // Entered, but the other figures show it wrong (StatementCheck.cause).
      const correct = checks.some((c) => c.cause != null) && {
        need: 'correct the total foreign income',
        fields: ['foreignTotal'] as StatementField[],
      };
      const ways = [
        correct,
        layout !== 'included' && foreign,
        layout !== 'included' && attribution,
        layout !== 'separate' && amit,
      ].filter((w) => !!w);
      out.push({
        id: 'nz_credit',
        label: '20F against the other figures',
        need:
          ways.length > 0
            ? ways.map((w) => w.need.replace(/ if the statement shows one$/, '')).join(', or ')
            : 'no figure entered confirms it; check it against the statement',
        fields: [...new Set(ways.flatMap((w) => w.fields))],
      });
    }
  }
  return out;
}

/**
 * A difference that divides by 9 (in cents) is the classic sign of two digits
 * swapped when copying, e.g. 18.31 typed as 18.13 is off by 0.18.
 */
export function looksTransposed(difference: number): boolean {
  const cents = Math.round(Math.abs(difference) * 100);
  return cents > 0 && cents % 9 === 0;
}
