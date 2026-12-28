// The statement form: its lines, field order and scrolling (design spec, "AMMA statements").
import type { ReactNode } from 'react';
import {
  activityFingerprint,
  discountStyleFrom,
  type DistributionAnnotation,
  STATEMENT_LABELS,
  type StatementLabel,
  type TaxActivity,
} from '../../engine';
import { isDate } from '../shared/DateField';
import { amountOk, amountText, parseAmount } from '../shared/forms';
import type { FormField } from './statement-layouts';

export type Amounts = Record<FormField, string>;

/** Scroll the nearest scrolling ancestor (overflow auto/scroll only) back to the top. */
export function scrollToTop(el: HTMLElement | null) {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollTop > 0) {
      p.scrollTop = 0;
      return;
    }
  }
  if (window.scrollY > 0) window.scrollTo(0, 0);
}

/**
 * Bring a field into view in the nearest scrolling ancestor and focus it, without
 * scrollIntoView or a scrolling focus (see scrollToTop).
 */
export function showField(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  let scrolled = false;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) {
      p.scrollTop +=
        el.getBoundingClientRect().top - p.getBoundingClientRect().top - p.clientHeight / 3;
      scrolled = true;
      break;
    }
  }
  if (!scrolled) window.scrollBy(0, el.getBoundingClientRect().top - window.innerHeight / 3);
  el.focus({ preventScroll: true });
}

/**
 * An amount box's text as a number. Amounts joined with + are added, for figures a statement
 * prints over several lines; one still being typed ("1.50 +") is left out of the sum.
 */
export function parseSum(text: string): number | undefined {
  const parts = text.split('+').flatMap((t) => parseAmount(t) ?? []);
  if (parts.length === 0) return undefined;
  // One amount is kept as typed: only adding up needs rounding.
  if (parts.length === 1) return parts[0];
  return Math.round(parts.reduce((t, n) => t + n, 0) * 100) / 100;
}

/** Blank, or one or more amounts of zero or more joined with +. Only the last can be missing. */
export function sumOk(text: string): boolean {
  const parts = text.split('+');
  return (
    parts.every(amountOk) &&
    (parts.length === 1 || parts.slice(0, -1).every((t) => parseAmount(t) != null))
  );
}

/** One statement line: the label or wording on the left, the amount on the right (as printed). */
export function Line({
  id,
  code,
  text,
  help,
  invalid,
  missing,
  children,
}: {
  id: string;
  code?: string;
  text: string;
  help?: string;
  invalid?: boolean;
  /** Blank, and a check needs it: amber, not red (red wins). */
  missing?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b py-2 last:border-b-0">
      <label
        htmlFor={id}
        className={
          invalid
            ? 'text-destructive flex-1 text-sm'
            : missing
              ? 'text-warning flex-1 text-sm'
              : 'flex-1 text-sm'
        }
      >
        {code && <span className="me-2 inline-block w-9 font-mono font-medium">{code}</span>}
        {text}
        {help && <span className="text-muted-foreground block text-xs">{help}</span>}
      </label>
      <div className="w-36 shrink-0">{children}</div>
    </div>
  );
}

/** The boxes as a saved statement fills them; blank for a new one. */
export function amountsFrom(s: DistributionAnnotation | undefined): Amounts {
  return {
    ...(Object.fromEntries(
      STATEMENT_LABELS.map((label) => [label, amountText(s?.labels[label])]),
    ) as Record<StatementLabel, string>),
    discounted: amountText(s?.capitalGains.discounted),
    otherMethod: amountText(s?.capitalGains.otherMethod),
    amitGrossUp: amountText(s?.capitalGains.amitGrossUp),
    gross: amountText(s?.cash.gross),
    tfnWithheld: amountText(s?.cash.tfnWithheld),
    nonResidentWithheld: amountText(s?.cash.nonResidentWithheld),
    net: amountText(s?.cash.net),
    nane: amountText(s?.nane),
    exemptIncome: amountText(s?.exemptIncome),
    foreignTotal: amountText(s?.foreignTotal),
    attributionTotal: amountText(s?.attributionTotal),
    excess: amountText(s?.amit.excess),
    shortfall: amountText(s?.amit.shortfall),
  };
}

/** The statement the form holds, covering `payments`. */
export function statementFrom(
  head: {
    accountId: string;
    assetId: string;
    fy: number;
    statementDate: string;
    notes: string;
  },
  n: (k: FormField) => number | undefined,
  payments: TaxActivity[],
): DistributionAnnotation {
  const { accountId, assetId, fy, statementDate, notes } = head;
  const labels: Partial<Record<StatementLabel, number>> = {};
  for (const label of STATEMENT_LABELS) {
    const v = n(label);
    if (v != null) labels[label] = v;
  }
  const pick = <K extends FormField>(...ks: K[]) =>
    Object.fromEntries(ks.map((k) => [k, n(k)]).filter(([, v]) => v != null)) as Partial<
      Record<K, number>
    >;
  return {
    kind: 'distribution',
    accountId,
    assetId,
    fy,
    status: 'confirmed',
    sourceDoc: 'annual_statement',
    ...(isDate(statementDate) && { statementDate }),
    ...(notes.trim() && { notes: notes.trim() }),
    updatedAt: new Date().toISOString(),
    labels,
    capitalGains: {
      discountedShownAs: discountStyleFrom(n('amitGrossUp')),
      ...pick('discounted', 'otherMethod', 'amitGrossUp'),
    },
    cash: pick('gross', 'tfnWithheld', 'nonResidentWithheld', 'net'),
    ...pick('nane', 'exemptIncome', 'foreignTotal', 'attributionTotal'),
    amit: pick('excess', 'shortfall'),
    payments: payments.map((a) => ({ activityId: a.id, fingerprint: activityFingerprint(a) })),
  };
}
