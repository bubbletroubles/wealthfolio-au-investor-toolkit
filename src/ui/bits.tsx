import { Alert, AlertDescription, Badge } from '@wealthfolio/ui';
import type { Status } from '../engine';

const STATUS_LABEL: Record<Status, string> = {
  confirmed: 'Confirmed',
  estimated: 'Estimated',
  needs_review: 'Needs review',
};

const STATUS_VARIANT = {
  confirmed: 'success-subtle',
  estimated: 'info-subtle',
  needs_review: 'warning-subtle',
} as const;

export function StatusChip({ status }: { status: Status }) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export function Money({ value }: { value: number }) {
  return <span className="tabular-nums">{aud.format(value)}</span>;
}

export const formatUnits = (u: number) => u.toLocaleString('en-AU', { maximumFractionDigits: 6 });

/** Shown on every page that reports figures (CLAUDE.md, "Not tax advice"). */
export function DisclaimerBanner() {
  return (
    <Alert variant="warning">
      <AlertDescription>
        A calculation aid, not tax advice. Check every figure against your statements and a registered tax agent before
        you lodge.
      </AlertDescription>
    </Alert>
  );
}

/** Bump to ask everyone to accept the disclaimer again after a material change. */
export const DISCLAIMER_VERSION = 1;

/** Full text: first-run dialog and Settings (design spec, "Disclaimer placement"). */
export const DISCLAIMER_PARAGRAPHS = [
  'AU Tax Tracker is a calculation aid, not tax advice. It is not a registered tax agent and does not lodge anything for you.',
  'Figures are worked out from the transactions in Wealthfolio and the details you enter. They are only as complete and accurate as that data, and the rules are applied as written in the add-on, which may be wrong or out of date.',
  'Every figure is marked Confirmed, Estimated or Needs review. Estimated and Needs review figures are guesses or have missing information, and must not be lodged as they are. Confirmed means the add-on has the data it needs, not that the figure is correct for your circumstances.',
  'Check every figure against your statements (payment advices, AMMA statements, contract notes) and get advice from a registered tax agent before you lodge.',
] as const;
