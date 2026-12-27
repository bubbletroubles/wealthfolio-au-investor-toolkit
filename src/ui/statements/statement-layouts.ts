// How each fund lays out its annual tax statement (design spec, "AMMA statements"): the same
// figures everywhere, in the order and wording of the fund's own page, so they can be copied
// straight down it. iShares, Betashares and Vanguard follow their 2026 statements.
import type { StatementField } from '../../engine';

export type FormField = Exclude<StatementField, 'payments'>;

/** A box to fill in. */
export interface FieldLine {
  field: FormField;
  text: string;
  help?: string;
  /** Usually several lines on the statement, so a phone's keyboard needs a +. */
  adds?: boolean;
}
/** Lines on the statement that look as if they belong here but have no box, and why. */
export interface NotNeeded {
  notNeeded: string;
}
export interface LayoutSection {
  title: string;
  lines: (FieldLine | NotNeeded)[];
}
export type StatementLayout = LayoutSection[];

const PART_A = 'Part A: tax return items';
const ADD_WITHHOLDING = 'Add both lines if there are two.';
/** Cash paid that isn't income: the AMIT cost base net amount is worked out from it already. */
const IN_COST_BASE: NotNeeded = {
  notNeeded:
    '“Return of capital”, “Tax-deferred amounts” and “Other non-attributable amounts”. The AMIT cost base amounts already cover them.',
};

/** Part A as iShares and Vanguard print it; Betashares has its own order and wording. */
const partA = (netIncome: string): FieldLine[] => [
  { field: '13U', text: netIncome },
  { field: '13C', text: 'Franked distributions from trusts' },
  { field: '13Q', text: 'Share of franking credits from franked dividends' },
  { field: '13R', text: 'Share of credit for TFN amounts withheld' },
  { field: '13A', text: 'Share of credit for foreign resident withholding amounts' },
  { field: '18A', text: 'Net capital gain' },
  { field: '18H', text: 'Total current year capital gains' },
  { field: '20E', text: 'Assessable foreign source income' },
  { field: '20M', text: 'Other net foreign source income' },
  { field: '20O', text: 'Foreign income tax offset' },
];
const NET_INCOME =
  'Share of net income from trusts, less net capital gains, foreign income and franked distributions';
const NZ_CREDIT = 'Australian franking credits from a New Zealand franking company';
const NZ_CREDIT_IF_SHOWN: FieldLine = { field: '20F', text: `${NZ_CREDIT} (if shown)` };
const CFC_IF_SHOWN: FieldLine = { field: '19K', text: 'CFC income (if shown)' };

const gains = (grossUpHelp?: string): LayoutSection => ({
  title: 'Part B: capital gains',
  lines: [
    {
      field: 'discounted',
      text: 'Discounted capital gains',
      help: 'Add up every “Discounted capital gains” line.',
      adds: true,
    },
    {
      field: 'otherMethod',
      text: 'Capital gains - other method',
      help: 'Add up every “other method” line.',
      adds: true,
    },
    { field: 'amitGrossUp', text: 'AMIT CGT gross up amount', help: grossUpHelp },
  ],
});

const COST_BASE: FieldLine[] = [
  { field: 'excess', text: 'AMIT cost base net amount - excess', help: 'Reduces the cost base.' },
  {
    field: 'shortfall',
    text: 'AMIT cost base net amount - shortfall',
    help: 'Increases the cost base.',
  },
];
const WITHHELD_AND_NET: FieldLine[] = [
  { field: 'tfnWithheld', text: 'Less TFN amounts withheld' },
  {
    field: 'nonResidentWithheld',
    text: 'Less non-resident withholding tax',
    help: ADD_WITHHOLDING,
    adds: true,
  },
  { field: 'net', text: 'Net Cash Distribution' },
];

const ISHARES: StatementLayout = [
  {
    title: PART_A,
    lines: [
      ...partA('Share of non-primary production income'),
      { field: '20F', text: NZ_CREDIT },
      CFC_IF_SHOWN,
    ],
  },
  gains(),
  {
    title: 'Part B: foreign income',
    lines: [
      {
        field: 'foreignTotal',
        text: 'Total Foreign income - Tax Attribution column',
        help: 'If there is no total line, add up the lines under “Foreign income” in Part B.',
        adds: true,
      },
    ],
  },
  {
    title: 'Part B: cash and cost base',
    lines: [
      { field: 'nane', text: 'Non-assessable non-exempt amount' },
      { field: 'exemptIncome', text: 'Net exempt income' },
      { field: 'gross', text: 'Gross amount - Cash Distribution column' },
      {
        field: 'attributionTotal',
        text: 'Gross amount - Tax Attribution column',
        help: 'Optional. Helps find a mistyped figure if the checks don’t add up.',
      },
      ...COST_BASE,
      ...WITHHELD_AND_NET,
    ],
  },
];

const VANGUARD: StatementLayout = [
  { title: PART_A, lines: [...partA(NET_INCOME), NZ_CREDIT_IF_SHOWN, CFC_IF_SHOWN] },
  gains(),
  {
    title: 'Part B: cash and cost base',
    lines: [
      { field: 'nane', text: 'Non-assessable non-exempt amount' },
      { field: 'gross', text: 'Gross Amount - Cash Distribution column' },
      {
        field: 'attributionTotal',
        text: 'Gross Amount - Attribution column',
        help: 'Optional. Helps find a mistyped figure if the checks don’t add up.',
      },
      ...COST_BASE,
      ...WITHHELD_AND_NET,
    ],
  },
];

const BETASHARES: StatementLayout = [
  {
    title: PART_A,
    lines: [
      { field: '13U', text: NET_INCOME },
      { field: '13C', text: 'Franked distribution from trusts' },
      { field: '13Q', text: 'Share of franking credits from franked dividends' },
      {
        field: '13R',
        text: 'Share of credit for tax file number amounts withheld from interest, dividends and unit trust distributions',
      },
      {
        field: '13A',
        text: 'Share of credit for foreign resident withholding amounts (excluding capital gains)',
      },
      { field: '18A', text: 'Net capital gain' },
      { field: '18H', text: 'Total current year capital gains' },
      { field: '19K', text: 'CFC Income' },
      { field: '20E', text: 'Assessable foreign source income' },
      { field: '20M', text: 'Other net foreign source income' },
      { field: '20F', text: NZ_CREDIT },
      { field: '20O', text: 'Foreign income tax offset' },
    ],
  },
  {
    title: 'Capital gains tax information (item 18, under Part A)',
    lines: [
      { field: 'discounted', text: 'Capital gains - Discounted method (grossed up amount)' },
      { field: 'otherMethod', text: 'Capital gains - Other method' },
      { notNeeded: 'The capital gains lines in Part B. These are their totals.' },
    ],
  },
  {
    title: 'Part B: foreign income',
    lines: [
      {
        field: 'foreignTotal',
        text: 'Total foreign income - Attributable amount column',
        help: 'The “Total foreign income” line, which includes the New Zealand franking credit, not “Assessable foreign source income”. If there is no total line, add up the lines under “Foreign income” in Part B.',
        adds: true,
      },
    ],
  },
  {
    title: 'Part B: non-assessable amounts',
    lines: [
      { field: 'exemptIncome', text: 'Net exempt income' },
      { field: 'nane', text: 'Non-assessable non-exempt amount' },
      {
        notNeeded:
          '“Return of capital”, “Other non-attributable amounts” and the total. The AMIT cost base amounts already cover them.',
      },
    ],
  },
  {
    title: 'Part B: cash distribution',
    lines: [
      { field: 'gross', text: 'Gross cash distribution' },
      { field: 'tfnWithheld', text: 'Less: TFN amounts withheld' },
      {
        field: 'nonResidentWithheld',
        text: 'Less: Non-resident tax withheld',
        help: 'Add both lines: on interest and dividends, and on fund payments.',
        adds: true,
      },
      { field: 'net', text: 'Net cash distribution' },
    ],
  },
  { title: 'Part B: AMIT cost base', lines: COST_BASE },
];

/** Every box, with the other names funds use, for a fund whose statement hasn't been seen. */
const GENERAL: StatementLayout = [
  { title: PART_A, lines: [...partA(NET_INCOME), CFC_IF_SHOWN, NZ_CREDIT_IF_SHOWN] },
  gains('Leave blank if your statement has no such line.'),
  {
    title: 'Part B: cash and cost base',
    lines: [
      {
        field: 'foreignTotal',
        text: 'Total foreign income (if shown)',
        help: 'The attributed amount, not the tax paid.',
      },
      { field: 'nane', text: 'Non-assessable non-exempt amount' },
      { field: 'exemptIncome', text: 'Net exempt income (if shown)' },
      IN_COST_BASE,
      {
        field: 'gross',
        text: 'Gross Amount - Cash Distribution column',
        help: 'Or “Gross cash distribution”.',
      },
      {
        field: 'attributionTotal',
        text: 'Gross Amount - Attribution column',
        help: 'Optional. Helps find a mistyped figure if the checks don’t add up.',
      },
      ...COST_BASE,
      ...WITHHELD_AND_NET,
    ],
  },
];

const LAYOUTS = new Map<string, StatementLayout>([
  ['ishares', ISHARES],
  ['betashares', BETASHARES],
  ['vanguard', VANGUARD],
]);

/** The fund's own layout, or the general one. `issuer`: an id from ISSUER_OPTIONS. */
export const layoutFor = (issuer: string): StatementLayout => LAYOUTS.get(issuer) ?? GENERAL;

export const isField = (l: FieldLine | NotNeeded): l is FieldLine => 'field' in l;

/** A layout's boxes, top to bottom. */
export const fieldsOf = (layout: StatementLayout): FormField[] =>
  layout.flatMap((s) => s.lines.filter(isField).map((l) => l.field));

/** Every box there is, worded for any fund. */
export const ALL_FIELDS: FieldLine[] = GENERAL.flatMap((s) => s.lines.filter(isField));

/** A box's tax return label, when it has one. */
export const codeOf = (f: FormField) => (/^\d\d[A-Z]$/.test(f) ? f : undefined);
