// A date to type or pick, in Wealthfolio's own date field (design spec, "Dates"). The browser's
// takes six-digit years and orders the day and month by its own language, not Wealthfolio's setting.
import { DatePickerInput, Label, useLocalizationSettings } from '@wealthfolio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { isCalendarDate } from '../../engine';
import { FIELD_CLASS } from './forms';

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

const iso = (year: number, month: number, day: number) =>
  [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0'),
  ].join('-');

/** The month's last day. Leap years repeat every 400 years; JavaScript takes a year under 100 as 19xx. */
const lastDay = (year: number, month: number) =>
  new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate();

/** Whether the month has that day, in any four-digit year (`isDate` also wants a likely one). */
function realDay(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return day >= 1 && day <= lastDay(year, month);
}

/** The number a part shows, or NaN. On an iPhone or iPad it has only its text, in the region's digits. */
const shown = (part: Element, locale: string) => {
  const value = part.getAttribute('aria-valuenow');
  if (value != null) return Number(value);
  const text = part.textContent!.replace(/[\u200e\u200f\u2066-\u2069]/g, '');
  const digits = new Intl.NumberFormat(locale, { useGrouping: false });
  const latin = Array.from({ length: 10 }, (_, n) => n).reduce(
    (t, n) => t.replaceAll(digits.format(n), String(n)),
    text,
  );
  return /^[0-9]+$/.test(latin) ? Number(latin) : NaN;
};

/**
 * The locale Wealthfolio's field shows dates in: the interface's language with the region's
 * settings, as its FormattingProvider (which doesn't export it) works out. English in Thailand
 * shows Gregorian years, where Thai doesn't.
 */
function fieldLocale({ locale, uiLocale }: { locale: string; uiLocale: string }): string {
  const { region, calendar, numberingSystem } = new Intl.Locale(locale);
  return new Intl.Locale(uiLocale, {
    ...(region && { region }),
    ...(calendar && { calendar }),
    ...(numberingSystem && { numberingSystem }),
  }).toString();
}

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

  // Problems are said once the box is left, not while a date is first typed: every one is
  // unfinished, then in the year 2, on the way. Then they stay until the date can be right: were
  // they to go when the box is pressed, the page would move under the pointer, and a press on the
  // calendar button be lost. A date that was saved wrong is said from the start.
  const [left, setLeft] = useState(!dateOk(value));
  // All parts typed, but the month has no such day (31 September). Wealthfolio's field says nothing,
  // then moves it to the month's last day when left: the date held here.
  const movesTo = useRef<string | null>(null);
  const [moved, setMoved] = useState(false);
  // Out of the day, month and year: a change then is that move, and not one the user made.
  const outOfParts = useRef(true);
  // Remakes Wealthfolio's field, which doesn't redraw a cleared part when given the date it had.
  const [remade, setRemade] = useState(0);
  useEffect(() => {
    // The calendar's button had the focus, and was remade too.
    if (remade > 0) box.current!.querySelector('button')?.focus();
  }, [remade]);
  // Some regions show another calendar's years and months, which can't be checked this way.
  const locale = fieldLocale(useLocalizationSettings());
  const gregorian = new Intl.DateTimeFormat(locale).resolvedOptions().calendar === 'gregory';

  const tell = (next: string) => {
    if (dateOk(next) && box.current!.contains(document.activeElement)) setLeft(false);
    setMoved(outOfParts.current && next === movesTo.current);
    onChange(next);
  };

  // Read from its parts, the only place a part typed date shows. However it was changed (keys, an
  // on-screen keyboard, the calendar), the parts change.
  const read = () => {
    // Not by role, which is different on an iPhone or iPad.
    const parts = ['year', 'month', 'day'].flatMap(
      (type) => box.current!.querySelector(`[data-type="${type}"]`) ?? [],
    );
    if (parts.length < 3) return;
    const blank = parts.filter((p) => p.hasAttribute('data-placeholder')).length;
    if (blank === parts.length) {
      // Cleared before it was ever whole, shown again while unfinished, or saved as something the
      // field can't show: the box is blank, so the value is.
      movesTo.current = null;
      if (value !== '') tell('');
      return;
    }
    const [year, month, day] = parts.map((p) => shown(p, locale)) as [number, number, number];
    const last = lastDay(year, month);
    const noSuchDay = blank === 0 && gregorian && day > last;
    movesTo.current = noSuchDay ? iso(year, month, last) : null;
    if (blank > 0 || noSuchDay) {
      if (value !== UNFINISHED_DATE) tell(UNFINISHED_DATE);
    } else if (value === UNFINISHED_DATE) {
      // Finished as the date it was before: the field's own value hasn't changed, so it says nothing.
      tell(whole.current);
    }
  };
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    latest.current();
    const parts = new MutationObserver(() => latest.current());
    parts.observe(box.current!, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-placeholder'],
    });
    return () => parts.disconnect();
  }, []);

  const problem =
    !left || dateOk(value)
      ? null
      : value === UNFINISHED_DATE
        ? 'Finish this date, or clear it.'
        : 'Check the year.';
  return (
    <div
      ref={box}
      className="space-y-1.5"
      // Captured, so these are known before Wealthfolio's field acts on the same event.
      onFocusCapture={(e) => {
        outOfParts.current = !e.target.hasAttribute('data-type');
      }}
      onBlurCapture={() => {
        outOfParts.current = true;
      }}
      onFocus={() => {
        if (dateOk(value)) setLeft(false);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setLeft(true);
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
          value={realDay(whole.current) ? whole.current : undefined}
          key={remade}
          onChange={(d) => {
            const next = d ? iso(d.getFullYear(), d.getMonth() + 1, d.getDate()) : '';
            // Picked in the calendar as the date it was before a part was cleared.
            if (
              next !== '' &&
              next === whole.current &&
              box.current!.querySelector('[data-placeholder]')
            )
              setRemade((n) => n + 1);
            tell(next);
          }}
        />
      </div>
      {problem && <p className="text-destructive text-xs">{problem}</p>}
      {moved && !problem && (
        <p className="text-warning text-xs">
          That month has no such day, so this is now its last day. Check it.
        </p>
      )}
    </div>
  );
}

/** A date with its label and help, laid out as `Field` does. */
export function DateField({ help, ...box }: DateBoxProps & { help?: ReactNode }) {
  return (
    <div className={FIELD_CLASS}>
      {/* The box has a part each for day, month and year, so it is named itself instead. */}
      <Label aria-hidden>{box.label}</Label>
      <DateBox {...box} />
      {help && <p className="text-muted-foreground text-xs">{help}</p>}
    </div>
  );
}
