// Fixed lists for pickers, so names are consistent (no free-text sources).
import type { AssetStructure, SourceDoc, TaxFieldMeans } from '../../engine';

export const STRUCTURE_OPTIONS = [
  { value: 'ordinary_share', label: 'Company share' },
  { value: 'etf_amit', label: 'ETF or AMIT trust' },
  { value: 'managed_fund', label: 'Managed fund (trust)' },
] as const satisfies readonly { value: AssetStructure; label: string }[];

/** Share registries: who sends payment advices and holding statements. */
export const REGISTRY_OPTIONS = [
  { value: 'computershare', label: 'Computershare' },
  { value: 'mufg', label: 'MUFG Corporate Markets (formerly Link)' },
  { value: 'automic', label: 'Automic' },
  { value: 'boardroom', label: 'Boardroom' },
  { value: 'other', label: 'Other' },
] as const;

/** Fund managers: who issues the annual tax statement (AMMA) for a trust. */
export const ISSUER_OPTIONS = [
  { value: 'vanguard', label: 'Vanguard' },
  { value: 'betashares', label: 'Betashares' },
  { value: 'ishares', label: 'iShares (BlackRock)' },
  { value: 'vaneck', label: 'VanEck' },
  { value: 'spdr', label: 'SPDR (State Street)' },
  { value: 'global_x', label: 'Global X' },
  { value: 'magellan', label: 'Magellan' },
  { value: 'other', label: 'Other' },
] as const;

/**
 * How an issuer prints discounted capital gains, where known. Vanguard prints the
 * gain after the discount plus an "AMIT CGT gross up amount" line.
 */
export const nameOf = (
  options: readonly { value: string; label: string }[],
  value: string | undefined,
) => options.find((o) => o.value === value)?.label;

export const PAYMENT_SOURCE_OPTIONS = [
  { value: 'payment_advice', label: 'Payment advice (dividend statement)' },
  { value: 'holding_statement', label: 'Holding or transaction statement' },
  { value: 'estimate', label: 'No statement yet: these are estimates' },
] as const satisfies readonly { value: SourceDoc; label: string }[];

export const SOURCE_DOC_LABEL: Record<SourceDoc, string> = {
  payment_advice: 'Payment advice',
  annual_statement: 'Annual tax statement',
  holding_statement: 'Holding statement',
  estimate: 'Estimate',
};

/** The question asked about a payment's tax amount, in plain words. */
export const TAX_TAKEN_OPTIONS = [
  { value: 'tfn', label: 'Withheld because my TFN wasn’t quoted' },
  { value: 'foreign', label: 'Foreign tax deducted overseas' },
  { value: 'non_resident', label: 'Non-resident withholding' },
  { value: 'none', label: 'It isn’t tax: the Wealthfolio entry is wrong' },
] as const satisfies readonly { value: TaxFieldMeans; label: string }[];

/** Part A of an AMMA, in statement order, with the statement's own wording. */
export const PART_A = [
  {
    label: '13U',
    text: 'Share of net income from trusts, less net capital gains, foreign income and franked distributions',
  },
  { label: '13C', text: 'Franked distributions from trusts' },
  { label: '13Q', text: 'Share of franking credits from franked dividends' },
  { label: '13R', text: 'Share of credit for TFN amounts withheld' },
  { label: '13A', text: 'Share of credit for foreign resident withholding amounts' },
  { label: '18A', text: 'Net capital gain' },
  { label: '18H', text: 'Total current year capital gains' },
  { label: '20E', text: 'Assessable foreign source income' },
  { label: '20M', text: 'Other net foreign source income' },
  { label: '20O', text: 'Foreign income tax offset' },
  {
    label: '20F',
    text: 'Australian franking credits from a New Zealand franking company (if shown)',
  },
] as const;
