import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@wealthfolio/ui';
import type { ReactNode } from 'react';

/** The spacing of a label, its box and its help, as Wealthfolio's `FormItem`. */
export const FIELD_CLASS = 'grid grid-cols-1 content-start gap-2';

/** A labelled form row with optional help text. */
export function Field({
  label,
  htmlFor,
  help,
  labelClass,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: ReactNode;
  /** The label's colour, when it marks a problem. */
  labelClass?: string;
  children: ReactNode;
}) {
  return (
    <div className={FIELD_CLASS}>
      <Label htmlFor={htmlFor} className={labelClass}>
        {label}
      </Label>
      {children}
      {help && (
        <p id={`${htmlFor}-help`} className="text-muted-foreground text-xs">
          {help}
        </p>
      )}
    </div>
  );
}

/**
 * An amount in a `Field`. `mark` outlines it and colours its label, as on an annual tax statement:
 * amber for a blank one that may be missing, red for one that is wrong.
 */
export function AmountField({
  id,
  label,
  value,
  onChange,
  help,
  mark,
  describedBy,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  help?: ReactNode;
  mark?: 'missing' | 'invalid';
  /** The ID of a message elsewhere about it, for screen readers, read with its help. */
  describedBy?: string;
}) {
  return (
    <Field
      label={label}
      htmlFor={id}
      help={help}
      labelClass={mark && (mark === 'invalid' ? 'text-destructive' : 'text-warning')}
    >
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={mark === 'invalid' || undefined}
        aria-describedby={
          [help && `${id}-help`, describedBy].filter(Boolean).join(' ') || undefined
        }
        className={mark && (mark === 'invalid' ? 'border-destructive' : 'border-warning')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/**
 * Fields side by side, one under the other on a phone. Two columns at most, as in Wealthfolio's
 * forms: in three, a label wraps in a theme with a wide font and its box drops below the others.
 */
export function FieldRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>;
}

/**
 * One choice from a list, in Wealthfolio's own select, so its box matches the other fields in every
 * theme. With a placeholder, the choice can be cleared again: the placeholder is the first option.
 */
export function OptionSelect<T extends string>({
  id,
  value,
  onChange,
  options,
  placeholder,
  disabled,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: T | '';
  onChange: (value: T | '') => void;
  options: readonly { value: T; label: string }[];
  placeholder?: string;
  disabled?: boolean;
  'aria-label'?: string;
}) {
  const items: { value: T | null; label: string }[] = [
    ...(placeholder != null ? [{ value: null, label: placeholder }] : []),
    ...options,
  ];
  return (
    <Select
      // Started afresh when the choices change: when the chosen one leaves the list (a taxpayer just
      // removed), the control otherwise reports a choice of another that nobody made.
      key={options.map((o) => o.value).join('|')}
      items={items}
      value={value || null}
      onValueChange={(v) => onChange((v as T | null) ?? '')}
      disabled={disabled}
    >
      <SelectTrigger id={id} aria-label={ariaLabel}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {items.map((o) => (
          <SelectItem key={o.value ?? ''} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Text in a number input → number, or undefined when blank or not a number. */
export function parseAmount(text: string): number | undefined {
  const t = text.replace(/[$,\s]/g, '');
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** A typed amount is fine when blank, or a number of zero or more. */
export function amountOk(text: string): boolean {
  if (text.replace(/[$,\s]/g, '') === '') return true;
  const n = parseAmount(text);
  return n != null && n >= 0;
}

export const amountText = (n: number | undefined | null) => (n == null ? '' : String(n));
