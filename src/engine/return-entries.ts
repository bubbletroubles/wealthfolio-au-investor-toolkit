// The tax return as myTax asks for it: a record for each bank account, company and managed fund,
// in the order of its sections (design spec, "By holding"). myTax 2026 instructions: Interest
// (QC 106663), Dividends (QC 106906), Managed funds (QC 106664), Capital gains or losses
// (QC 106913).
import { gainParts } from './cgt-2027-sales';
import type { TaxYearResult } from './compute-types';
import { isTrustStructure } from './franking';
import { labelsAlone } from './label-breakdown';
import type { LabelLine } from './labels';
import { roundCents } from './money';
import { combine, type Reviewed, withReasons } from './review';
import { grossedUpDiscounted, trustGainItems } from './statements';
import type { DistributionAnnotation, ReviewReason, Status } from './types';

export type ReturnSection = 'interest' | 'dividends' | 'funds' | 'foreign' | 'capital_gains';

/** One record to enter, or for capital gains one holding's part of the totals. */
export interface ReturnEntry {
  section: ReturnSection;
  /** Null for interest, a dividend with no holding, and the whole return's capital gains. */
  assetId: string | null;
  symbol: string | null;
  /** Null for the whole return's capital gains. */
  accountId: string | null;
  /** What to enter. Empty for a fund whose annual tax statement isn't entered. */
  lines: ReturnLine[];
  /** A fund with no annual tax statement: its figures come from nowhere else. */
  statement?: 'missing' | 'not_due';
  status: Status;
  reasons?: ReviewReason[];
}

/** `label` is empty for a holding's own gains and losses, which have no label of their own. */
export type ReturnLine = LabelLine;

const INTEREST = ['10L', '10M'];
const DIVIDEND = ['11S', '11T', '11U', '11V'];
/** As an annual tax statement lists them. The last two only when there are some. */
const FUND = ['13U', '13C', '13Q', '13R', '13A', '18A', '18H', '20E', '20M', '20O', '19K', '20F'];
/** A share in a foreign company, New Zealand's included: myTax's Other foreign income. */
const FOREIGN = ['20E', '20M', '20O', '20F'];
const ONLY_WITH_AMOUNT = new Set(['19K', '20F']);

type Shown = (accountId: string, assetId: string | null | undefined) => boolean;

export function returnEntries(year: TaxYearResult, shown: Shown = () => true): ReturnEntry[] {
  const { groups, symbols } = labelsAlone(year);
  const entries: ReturnEntry[] = [];
  for (const { accountId, assetId, labels } of groups) {
    if (!shown(accountId, assetId)) continue;
    const own = (x: { accountId: string; assetId?: string | null }) =>
      x.accountId === accountId && (x.assetId ?? null) === assetId;
    const pick = (codes: string[], extra: LabelLine[] = []) =>
      codes.flatMap((code) => {
        const line = extra.find((l) => l.label === code) ?? labels.get(code);
        return line && !(ONLY_WITH_AMOUNT.has(code) && line.amountAud === 0) ? [line] : [];
      });
    const add = (section: ReturnSection, lines: ReturnLine[], more: Partial<ReturnEntry> = {}) =>
      entries.push({
        section,
        assetId,
        symbol: assetId ? (symbols.get(assetId) ?? null) : null,
        accountId,
        lines,
        ...withReasons(combine(lines)),
        ...more,
      });

    if (assetId == null && year.interest.some((i) => i.accountId === accountId))
      add('interest', pick(INTEREST));

    const income = year.income.filter(own);
    const company = income.filter((i) => !isTrustStructure(i.structure));
    const foreign = company.some((i) => i.taxFieldMeans === 'foreign');
    // TFN withheld goes at 11V wherever the dividend goes (buildLabels).
    if (
      company.some((i) => i.taxFieldMeans !== 'foreign') ||
      (foreign && (labels.get('11V')?.amountAud ?? 0) !== 0)
    )
      add('dividends', pick(DIVIDEND));
    if (foreign) add('foreign', pick(FOREIGN));

    const statements = year.statements.filter((s) => own(s.statement));
    if (statements.length > 0)
      add(
        'funds',
        pick(
          FUND,
          fundGains(
            statements.map((s) => s.statement),
            combine([labels.get('18H')!]),
          ),
        ),
      );
    const waiting = income.filter((i) => isTrustStructure(i.structure));
    if (waiting.length > 0 && statements.length === 0)
      add('funds', [], {
        statement: waiting.every((i) => i.statementNotDue) ? 'not_due' : 'missing',
        ...withReasons(combine([labels.get('13U')!])),
      });

    const gains = ownGains(year, own);
    if (gains.length > 0) add('capital_gains', gains);
  }
  const at = (e: ReturnEntry) => SECTION_ORDER.indexOf(e.section);
  const name = (e: ReturnEntry) => e.symbol ?? e.assetId ?? '';
  entries.sort((a, b) => at(a) - at(b) || name(a).localeCompare(name(b)));
  const totals = year.labels.filter((l) => ['18H', '18A', '18V'].includes(l.label));
  if (year.disposals.length + year.statements.length > 0 || totals.some((l) => l.amountAud !== 0))
    entries.push({
      section: 'capital_gains',
      assetId: null,
      symbol: null,
      accountId: null,
      lines: totals,
      ...withReasons(combine(totals)),
    });
  return entries;
}

const SECTION_ORDER: ReturnSection[] = [
  'interest',
  'dividends',
  'funds',
  'foreign',
  'capital_gains',
];

/**
 * The fund's own 18A and 18H, as its statement prints them, else from the gains entered. 18A is
 * after the fund's discount but before any loss of the taxpayer's, so the funds' 18A don't add up
 * to the return's (ITAA 1997 s 115-215(3), s 102-5(1)).
 */
function fundGains(statements: DistributionAnnotation[], review: Reviewed): LabelLine[] {
  const sum = (of: (s: DistributionAnnotation) => number) =>
    statements.reduce((t, s) => t + of(s), 0);
  const net = (s: DistributionAnnotation) => {
    const { discounted = 0, discountedShownAs, otherMethod = 0 } = s.capitalGains;
    return (discountedShownAs === 'grossed_up' ? discounted / 2 : discounted) + otherMethod;
  };
  const line = (label: string, description: string, amount: number): LabelLine => ({
    label,
    description,
    amountAud: roundCents(amount),
    ...withReasons(review),
  });
  return [
    line(
      '18A',
      'Net capital gain',
      sum((s) => s.labels['18A'] ?? net(s)),
    ),
    line(
      '18H',
      'Total current year capital gains',
      sum((s) => s.labels['18H'] ?? grossedUpDiscounted(s) + (s.capitalGains.otherMethod ?? 0)),
    ),
  ];
}

/** A holding's part of the return's capital gains, before losses and the discount (s 102-5(1)). */
function ownGains(
  year: TaxYearResult,
  own: (x: { accountId: string; assetId: string }) => boolean,
): ReturnLine[] {
  const disposals = year.disposals.filter(own);
  const parts = disposals.flatMap(gainParts).map((p) => p.amount);
  const fund = year.statements
    .filter((s) => own(s.statement))
    .map((s) => ({ s, gains: trustGainItems(s.statement, s).reduce((t, g) => t + g.amount, 0) }));
  const line = (description: string, amount: number, figures: Reviewed[]): ReturnLine[] =>
    amount === 0
      ? []
      : [
          {
            label: '',
            description,
            amountAud: roundCents(amount),
            ...withReasons(combine(figures)),
          },
        ];
  const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
  return [
    ...line('Gains on units sold', sum(parts.filter((p) => p > 0)), disposals),
    ...line('Losses on units sold', sum(parts.filter((p) => p < 0)), disposals),
    ...fund.flatMap(({ s, gains }) => line('Gains distributed by the fund (its 18H)', gains, [s])),
  ];
}
