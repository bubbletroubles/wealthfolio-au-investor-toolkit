// The tax return as myTax asks for it: a record for each bank account, company and managed fund,
// in the order of its sections (design spec, "By holding"). myTax 2026 instructions: Interest
// (QC 106663), Dividends (QC 106906), Managed funds (QC 106664), Capital gains or losses
// (QC 106913).
import { gainParts } from './cgt-2027-sales';
import type { TaxYearResult } from './compute-types';
import { isTrustStructure } from './franking';
import { labelsAlone, labelsOf } from './label-breakdown';
import { FITO_DE_MINIMIS_AUD, foreignTaxPaid, type LabelLine } from './labels';
import { roundCents } from './money';
import { combine, type Reviewed, withReasons } from './review';
import { FIRST_POST_2027_FY, grossedUpDiscounted, trustGainItems } from './statements';
import type { DistributionAnnotation, ReviewReason, Status } from './types';

export type ReturnSection =
  | 'interest'
  | 'dividends'
  | 'funds'
  | 'foreign'
  | 'foreign_tax_offset'
  | 'capital_gains';

/** One record to enter, or for capital gains one holding's part of the totals. */
export interface ReturnEntry {
  section: ReturnSection;
  /** Null for interest, a dividend with no holding, and the whole return's capital gains. */
  assetId: string | null;
  symbol: string | null;
  /** Null for the whole return's capital gains. */
  accountId: string | null;
  /** What to enter. Empty while that isn't known: see `missing`. */
  lines: ReturnLine[];
  /** What is still to come: a fund's annual tax statement, or how much foreign tax is claimed. */
  missing?: 'statement' | 'statement_not_due' | 'foreign_tax_claim';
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
  // Over $1,000 the offset is worked out for the whole return (s 770-75(2)), so a record has only
  // the foreign tax it paid, and the claim is a record of its own.
  const overLimit = foreignTaxPaid(year.income, year.statements) > FITO_DE_MINIMIS_AUD;
  for (const { accountId, assetId, labels: all } of groups) {
    if (!shown(accountId, assetId)) continue;
    const own = (x: { accountId: string; assetId?: string | null }) =>
      x.accountId === accountId && (x.assetId ?? null) === assetId;
    const pick = (codes: string[], labels: Map<string, LabelLine>, extra: LabelLine[] = []) =>
      codes.flatMap((code) => {
        const line = extra.find((l) => l.label === code) ?? labels.get(code);
        if (!line || (ONLY_WITH_AMOUNT.has(code) && line.amountAud === 0)) return [];
        return overLimit && code === '20O'
          ? [{ ...line, description: 'Foreign tax paid, not the amount to claim' }]
          : [line];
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
      add('interest', pick(INTEREST, all));

    const income = year.income.filter(own);
    const company = income.filter((i) => !isTrustStructure(i.structure));
    const trust = income.filter((i) => isTrustStructure(i.structure));
    // Each record from its own source only: a holding can have both dividends and a statement,
    // if its type was changed, and selling units doesn't make a statement less sure.
    const only = (part: Partial<TaxYearResult>) =>
      labelsOf({ ...year, disposals: [], ...part }, { accountId, assetId });
    const dividends = only({ income: company, statements: [] });
    const fund = only({ income: trust });
    const foreign = company.some((i) => i.taxFieldMeans === 'foreign');
    // TFN withheld goes at 11V wherever the dividend goes (buildLabels).
    if (
      company.some((i) => i.taxFieldMeans !== 'foreign') ||
      (foreign && (dividends.get('11V')?.amountAud ?? 0) !== 0)
    )
      add('dividends', pick(DIVIDEND, dividends));
    if (foreign) add('foreign', pick(FOREIGN, dividends));

    const statements = year.statements.filter((s) => own(s.statement));
    for (const { statement } of statements)
      add('funds', pick(FUND, fund, fundGains(statement, fund.get('18H')!)));
    if (trust.length > 0 && statements.length === 0)
      add('funds', [], {
        missing: trust.every((i) => i.statementNotDue) ? 'statement_not_due' : 'statement',
        ...withReasons(fund.get('13U')!),
      });

    const gains = ownGains(year, own);
    if (gains.length > 0) add('capital_gains', gains);
  }
  const at = (e: ReturnEntry) => SECTION_ORDER.indexOf(e.section);
  const name = (e: ReturnEntry) => e.symbol ?? e.assetId ?? '';
  entries.sort((a, b) => at(a) - at(b) || name(a).localeCompare(name(b)));
  const wholeReturn = (
    section: ReturnSection,
    lines: LabelLine[],
    more: Partial<ReturnEntry> = {},
  ) =>
    entries.push({
      section,
      assetId: null,
      symbol: null,
      accountId: null,
      lines,
      ...withReasons(combine(lines)),
      ...more,
    });
  if (overLimit) {
    const claim = year.labels.filter((l) => l.label === '20O');
    // Until the taxpayer answers, 20O is the tax paid: not an amount to enter.
    if (year.issues.some((i) => i.code === 'foreign_tax_over_limit'))
      wholeReturn('foreign_tax_offset', [], {
        missing: 'foreign_tax_claim',
        ...withReasons(combine(claim)),
      });
    else wholeReturn('foreign_tax_offset', claim);
  }
  const totals = year.labels.filter((l) => ['18H', '18A', '18V'].includes(l.label));
  // A fund with no statement leaves them at $0 and unsure: there is still something to enter.
  if (
    year.disposals.length + year.statements.length > 0 ||
    totals.some((l) => l.amountAud !== 0 || l.status !== 'confirmed')
  )
    wholeReturn('capital_gains', totals);
  // Each section together, with the whole return's record last.
  return entries.sort((a, b) => at(a) - at(b));
}

const SECTION_ORDER: ReturnSection[] = [
  'interest',
  'dividends',
  'funds',
  'foreign',
  'foreign_tax_offset',
  'capital_gains',
];

/**
 * The fund's own 18A and 18H, as its statement prints them, else from the gains entered. 18A is
 * after the fund's discount but before any loss of the taxpayer's, so the funds' 18A don't add up
 * to the return's (ITAA 1997 s 115-215(3), s 102-5(1)).
 */
function fundGains(s: DistributionAnnotation, review: Reviewed): LabelLine[] {
  const { discounted = 0, discountedShownAs, otherMethod = 0 } = s.capitalGains;
  const grossedUp = grossedUpDiscounted(s);
  // No discount in income years from 1 July 2027, as in the return's own (trustGainItems).
  const net =
    s.fy >= FIRST_POST_2027_FY
      ? grossedUp
      : discountedShownAs === 'grossed_up'
        ? discounted / 2
        : discounted;
  const line = (label: string, description: string, amount: number): LabelLine => ({
    label,
    description,
    amountAud: roundCents(amount),
    ...withReasons(review),
  });
  return [
    line('18A', 'Net capital gain', s.labels['18A'] ?? net + otherMethod),
    line('18H', 'Total current year capital gains', s.labels['18H'] ?? grossedUp + otherMethod),
  ];
}

/** A holding's part of the return's capital gains, before losses and the discount (s 102-5(1)). */
function ownGains(
  year: TaxYearResult,
  own: (x: { accountId: string; assetId: string }) => boolean,
): ReturnLine[] {
  const disposals = year.disposals.filter(own);
  const sales = disposals.filter((d) => d.kind === 'sale');
  const parts = sales.flatMap(gainParts).map((p) => p.amount);
  // CGT events G1, E4 and E10: a gain with nothing sold (s 104-135, s 104-70, s 104-107A).
  const returns = disposals.filter((d) => d.kind === 'capital_return_excess');
  const fund = year.statements
    .filter((s) => own(s.statement))
    .map((s) => ({ s, gains: trustGainItems(s.statement, s) }));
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
    ...line('Gains on units sold', sum(parts.filter((p) => p > 0)), sales),
    ...line('Losses on units sold', sum(parts.filter((p) => p < 0)), sales),
    ...line('Return of capital over cost base', sum(returns.map((d) => d.gainOrLoss)), returns),
    ...fund.flatMap(({ s, gains }) =>
      line(
        'Gains distributed by the fund (its 18H)',
        sum(gains.map((g) => g.amount)),
        // Each gain says when its category isn't read yet, as from 1 July 2027.
        [s, ...gains],
      ),
    ),
  ];
}
