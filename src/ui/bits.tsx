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
