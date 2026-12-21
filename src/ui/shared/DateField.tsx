// A date to type or pick, in Wealthfolio's own date field (design spec, "Dates"). The browser's
// takes six-digit years and orders the day and month by its own language, not Wealthfolio's setting.
import { DatePickerInput, Label } from '@wealthfolio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { isCalendarDate } from '../../engine';

/**
 * What a half-typed or half-cleared date is reported as: not a date, so nothing that checks
 * `dateOk` can save it. Wealthfolio's field says nothing then, and still holds the date before.
 */
export const UNFINISHED_DATE = 'unfinished';

/** Years a purchase, payment or statement can be in: others are slips such as 0202 or 2205. */
const FIRST_YEAR = 1900;
const LAST_YEAR = 2100;

/** A real day in a likely year. */
export function isDate(date: string): boolean {
  if (!isCalendarDate(date)) return false;
  const year = Number(date.slice(0, 4));
  return year >= FIRST_YEAR && year <= LAST_YEAR;
}

/** Blank, or a date that can be right. */
export const dateOk = (date: string): boolean => date === '' || isDate(date);

const toIso = (d: Date) =>
  [
    String(d.getFullYear()).padStart(4, '0'),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');

interface DateBoxProps {
  /** Said to screen readers, and what tests find it by. */
  label: string;
  /** YYYY-MM-DD, blank, or UNFINISHED_DATE. */
  value: string;
  onChange: (value: string) => void;
  /** Still to be entered: an amber border. */
  needed?: boolean;
  /** Can't be right, for a reason shown beside it. */
  invalid?: boolean;
}

/** The box alone, saying under it when the date is unfinished or its year unlikely. */
export function DateBox({ label, value, onChange, needed, invalid }: DateBoxProps) {
  const box = useRef<HTMLDivElement>(null);
  // The last whole date (or blank), which Wealthfolio's field keeps while one is part typed: given
  // anything else then, it would clear what has been typed.
  const whole = useRef('');
  if (value !== UNFINISHED_DATE) whole.current = value;
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  // Read from its parts, the only place a part typed date shows. However it was changed (keys, an
  // on-screen keyboard, the calendar), the parts change.
  useEffect(() => {
    const read = () => {
      const parts = [...box.current!.querySelectorAll('[role="spinbutton"]')];
      const blank = parts.filter((p) => p.hasAttribute('data-placeholder')).length;
      const { value: now, onChange: tell } = latest.current;
      if (blank > 0 && blank < parts.length) {
        if (now !== UNFINISHED_DATE) tell(UNFINISHED_DATE);
      } else if (now === UNFINISHED_DATE) {
        // Finished as the date it was before, or cleared before it was ever whole: the field
        // reports neither, as its own value hasn't changed.
        tell(blank === 0 ? whole.current : '');
      }
    };
    const parts = new MutationObserver(read);
    parts.observe(box.current!, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-placeholder'],
    });
    return () => parts.disconnect();
  }, []);

  // Said once the box is left, not while a date is first typed: every one is unfinished, then in
  // the year 2, on the way. Then it stays until the date can be right: were it to go when the box is
  // pressed, the page would move under the pointer, and a press on the calendar button be lost.
  const [said, setSaid] = useState(false);
  if (said && dateOk(value)) setSaid(false);
  const problem =
    !said || dateOk(value)
      ? null
      : value === UNFINISHED_DATE
        ? 'Finish this date, or clear it.'
        : 'Check the year.';
  return (
    <div
      ref={box}
      className="space-y-1.5"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setSaid(!dateOk(value));
      }}
    >
      <div
        className={
          invalid || problem
            ? 'border-destructive rounded-md border'
            : needed
              ? 'border-warning rounded-md border'
              : undefined
        }
      >
        <DatePickerInput
          aria-label={label}
          isInvalid={invalid || problem != null}
          value={whole.current || undefined}
          onChange={(d) => onChange(d ? toIso(d) : '')}
        />
      </div>
      {problem && <p className="text-destructive text-xs">{problem}</p>}
    </div>
  );
}

/** A date with its label and help, laid out as `Field` does. */
export function DateField({ help, ...box }: DateBoxProps & { help?: ReactNode }) {
  return (
    <div className="space-y-1.5">
      {/* The box has a part each for day, month and year, so it is named itself instead. */}
      <Label aria-hidden>{box.label}</Label>
      <DateBox {...box} />
      {help && <p className="text-muted-foreground text-xs">{help}</p>}
    </div>
  );
}
