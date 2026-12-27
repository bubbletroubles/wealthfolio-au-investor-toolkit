// What makes up each label on the Summary (design spec, "What makes up a label"): the holdings,
// or accounts for interest, whose amounts add up to it, and the working of the labels that can't
// be split because losses and the discount apply to all of a year's gains at once (ITAA 1997
// s 102-5(1)).
import { netCapitalGain } from './cgt';
import type { TaxYearResult } from './compute-types';
import {
  buildLabels,
  estimateUnpublishedLabels,
  foreignTaxPaid,
  FITO_DE_MINIMIS_AUD,
  type LabelLine,
} from './labels';
import { roundCents } from './money';
import { combine, type Reviewed, withReasons } from './review';
import { trustGainItems } from './statements';
import type { ReviewReason, Status } from './types';

/** One holding's part of a label, or one account's for interest. */
export interface LabelPart {
  /** Null for interest, and for a dividend Wealthfolio has no holding for. */
  assetId: string | null;
  symbol: string | null;
  /** The account, where the label is split by account. */
  accountId: string | null;
  amountAud: number;
  status: Status;
  reasons?: ReviewReason[];
}

/** One line of a label's working. A loss or discount taken off is negative. */
export interface LabelStep {
  text: string;
  amountAud: number;
}

export interface LabelBreakdown {
  /** Together they are the label's amount, or for 20O the foreign tax paid. */
  parts: LabelPart[];
  /** How the label is worked out from there, where it isn't simply their total. */
  working: LabelStep[];
}

/** Interest has no holding: it is split by account. */
const BY_ACCOUNT = new Set(['10L', '10M']);
/** Worked out from the year's gains and losses together (s 102-5(1), s 102-15). */
const NOT_SPLIT = new Set(['18A', '18V']);

type Shown = (accountId: string, assetId: string | null | undefined) => boolean;

/**
 * Every label's parts. Each is what the label itself would be with that holding alone in that
 * account, so parts and label follow the same rules and carry the same kind of status.
 */
export function labelBreakdown(
  year: TaxYearResult,
  /** The Account and Holding filters: the parts to list. They never change the label. */
  shown: Shown = () => true,
): Map<string, LabelBreakdown> {
  const { groups: alone, symbols } = labelsAlone(year);
  return new Map(
    year.labels.map((l) => {
      const parts = NOT_SPLIT.has(l.label)
        ? []
        : toTheCent(
            alone.flatMap(({ accountId, assetId, labels }) => {
              const own = labels.get(l.label);
              // A $0 that needs review is why the label does: a trust with no statement, say.
              return own && (own.amountAud !== 0 || own.status === 'needs_review')
                ? [{ accountId, assetId, amountAud: own.amountAud, review: own as Reviewed }]
                : [];
            }),
            l.label === '20O' ? foreignTaxPaid(year.income, year.statements) : l.amountAud,
          ).filter((p) => shown(p.accountId, p.assetId));
      return [
        l.label,
        { parts: merged(parts, BY_ACCOUNT.has(l.label), symbols), working: workingOf(year, l) },
      ];
    }),
  );
}

/** The year's labels for each holding in each account by itself, and the holdings' names. */
export function labelsAlone(year: TaxYearResult) {
  const symbols = new Map<string, string>();
  const groups = new Map<string, { accountId: string; assetId: string | null }>();
  const add = (accountId: string, assetId: string | null, symbol?: string | null) => {
    groups.set(JSON.stringify([accountId, assetId]), { accountId, assetId });
    if (assetId && symbol) symbols.set(assetId, symbol);
  };
  for (const i of year.income) add(i.accountId, i.assetId ?? null, i.symbol);
  for (const d of year.disposals) add(d.accountId, d.assetId, d.symbol);
  for (const s of year.statements)
    add(s.statement.accountId, s.statement.assetId, s.payments[0]?.symbol);
  for (const i of year.interest) add(i.accountId, null);

  return {
    groups: [...groups.values()].map((g) => ({ ...g, labels: labelsOf(year, g) })),
    symbols,
  };
}

interface AlonePart {
  accountId: string;
  assetId: string | null;
  amountAud: number;
  review: Reviewed;
}

/** The year's labels, for one holding in one account and nothing else. */
function labelsOf(
  year: TaxYearResult,
  g: { accountId: string; assetId: string | null },
): Map<string, LabelLine> {
  const own = (x: { accountId: string; assetId?: string | null }) =>
    x.accountId === g.accountId && (x.assetId ?? null) === g.assetId;
  const statements = year.statements.filter((s) => own(s.statement));
  const labels = buildLabels(
    netCapitalGain({
      disposals: year.disposals.filter(own),
      trustGains: statements.flatMap((s) => trustGainItems(s.statement, s)),
      priorYearLosses: 0,
      entity: year.taxpayer.entity,
    }),
    year.income.filter(own),
    g.assetId == null ? year.interest.filter((i) => i.accountId === g.accountId) : [],
    statements,
    year.trustCreditStatus && {
      status: year.trustCreditStatus,
      reasons: year.trustCreditReasons,
    },
    // The $1,000 is for the whole year (s 770-75(2)), so a part is the tax paid.
    (paid) => paid,
    [],
    year.trustCreditClaim,
  );
  return new Map(estimateUnpublishedLabels(labels, year.fy).map((l) => [l.label, l]));
}

/** Parts are rounded apart from the label: what that leaves over goes to the largest. */
function toTheCent(parts: AlonePart[], total: number): AlonePart[] {
  const over = roundCents(total - parts.reduce((t, p) => t + p.amountAud, 0));
  if (over === 0 || parts.length === 0) return parts;
  const largest = parts.reduce((a, b) => (Math.abs(b.amountAud) > Math.abs(a.amountAud) ? b : a));
  return parts.map((p) =>
    p === largest ? { ...p, amountAud: roundCents(p.amountAud + over) } : p,
  );
}

/** One line per holding, whichever accounts it is in, or per account; largest first. */
function merged(
  parts: AlonePart[],
  byAccount: boolean,
  symbols: ReadonlyMap<string, string>,
): LabelPart[] {
  const lines = new Map<string | null, AlonePart[]>();
  for (const p of parts) {
    const key = byAccount ? p.accountId : p.assetId;
    lines.set(key, [...(lines.get(key) ?? []), p]);
  }
  return [...lines.values()]
    .map((xs) => ({
      assetId: byAccount ? null : xs[0]!.assetId,
      symbol: byAccount || !xs[0]!.assetId ? null : (symbols.get(xs[0]!.assetId) ?? null),
      accountId: byAccount ? xs[0]!.accountId : null,
      amountAud: roundCents(xs.reduce((t, p) => t + p.amountAud, 0)),
      ...withReasons(combine(xs.map((p) => p.review))),
    }))
    .sort((a, b) => b.amountAud - a.amountAud);
}

function workingOf(year: TaxYearResult, line: LabelLine): LabelStep[] {
  const { cgt } = year;
  /** The last step takes whatever cent the others' rounding leaves, so they add up to the label. */
  const steps = (first: LabelStep[], last: string): LabelStep[] => [
    ...first,
    {
      text: last,
      amountAud: roundCents(line.amountAud - first.reduce((t, s) => t + s.amountAud, 0)) || 0,
    },
  ];
  const less = (amountAud: number) => -amountAud || 0;
  switch (line.label) {
    // The method statement's steps (s 102-5(1); s 115-100 for the percentage).
    case '18A': {
      const gains = { text: 'Capital gains (18H)', amountAud: cgt.totalCurrentYearGains };
      const losses = {
        text: 'This year’s capital losses used',
        amountAud: less(cgt.currentYearLossesApplied),
      };
      const earlier = 'Earlier years’ capital losses used';
      // A company gets no discount.
      if (cgt.discountPercentage === 0) return steps([gains, losses], earlier);
      return steps(
        [gains, losses, { text: earlier, amountAud: less(cgt.priorYearLossesApplied) }],
        `CGT discount (${roundCents(cgt.discountPercentage * 100)}%) on gains that get it`,
      );
    }
    // Losses no gain has used carry forward (s 102-10, s 102-15).
    case '18V':
      return steps(
        [
          { text: 'Capital losses from earlier years', amountAud: cgt.priorYearLosses },
          { text: 'This year’s capital losses', amountAud: cgt.currentYearLosses },
        ],
        'Used against this year’s gains',
      );
    // Over $1,000 the claim is the taxpayer's answer (s 770-75(2)).
    case '20O': {
      const paid = foreignTaxPaid(year.income, year.statements);
      return paid > FITO_DE_MINIMIS_AUD
        ? steps([{ text: 'Foreign tax paid', amountAud: paid }], 'Not claimed')
        : [];
    }
    default:
      return [];
  }
}
