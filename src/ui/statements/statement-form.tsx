// The statement form: its lines, field order and scrolling (design spec, "AMMA statements").
import type { ReactNode } from 'react';
import { PART_A } from '../shared/options';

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

/** The amount fields in the order they appear on the form, top to bottom. */
export const FIELD_ORDER: string[] = [
  ...PART_A.map((p) => p.label),
  'discounted',
  'otherMethod',
  'amitGrossUp',
  'nane',
  'gross',
  'attributionTotal',
  'excess',
  'shortfall',
  'tfnWithheld',
  'nonResidentWithheld',
  'net',
];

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
        {code && <span className="mr-2 inline-block w-9 font-mono font-medium">{code}</span>}
        {text}
        {help && <span className="text-muted-foreground block text-xs">{help}</span>}
      </label>
      <div className="w-36 shrink-0">{children}</div>
    </div>
  );
}
