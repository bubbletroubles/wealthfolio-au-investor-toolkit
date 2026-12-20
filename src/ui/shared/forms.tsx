import { Label } from '@wealthfolio/ui';
import type { ReactNode } from 'react';

/** A labelled form row with optional help text. */
export function Field({
  label,
  htmlFor,
  help,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {help && <p className="text-muted-foreground text-xs">{help}</p>}
    </div>
  );
}

/** Native select styled like the host's inputs (simpler and more robust than the popup Select). */
export function NativeSelect<T extends string>({
  id,
  value,
  onChange,
  options,
  placeholder,
  className = '',
  disabled,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: T | '';
  onChange: (value: T | '') => void;
  options: readonly { value: T; label: string }[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  'aria-label'?: string;
}) {
  return (
    <select
      id={id}
      disabled={disabled}
      aria-label={ariaLabel}
      className={`border-input bg-background h-9 w-full rounded-md border px-3 text-sm ${className}`}
      value={value}
      onChange={(e) => onChange(e.target.value as T | '')}
    >
      {placeholder != null && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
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
