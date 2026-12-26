import { Button, Input } from '@wealthfolio/ui';
import { useState } from 'react';
import {
  fyLabel,
  roundCents,
  setTrustCreditClaim,
  type Settings,
  type StatementResult,
  type TrustCreditClaim,
  trustCreditClaimFor,
  trustCreditsOf,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money } from './bits';
import { amountOk, Field, parseAmount } from './forms';
import { useSaveSettings } from './useSaveSettings';

interface Props {
  adapter: DataAdapter;
  settings: Settings;
  taxpayerId: string;
  fy: number;
  /** The taxpayer's annual tax statements for the year. */
  statements: StatementResult[];
  accounts: { id: string; name: string }[];
  onSaved: () => void;
}

/**
 * Which trust franking credits the taxpayer claims in a year the 45-day holding period rule applies
 * to them (ITAA 1997 s 207-150; design spec, "45-day holding period rule"). Asked in Needs data and
 * on the Summary.
 */
export function TrustCreditsQuestion({
  adapter,
  settings,
  taxpayerId,
  fy,
  statements,
  accounts,
  onSaved,
}: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const credits = trustCreditsOf(statements);
  const saved = trustCreditClaimFor(settings, taxpayerId, fy, statements);
  const [typed, setTyped] = useState<Record<string, string> | null>(null);
  const total = roundCents(credits.reduce((t, c) => t + c.creditAud, 0));
  const claimed =
    saved.current && roundCents(saved.current.credits.reduce((t, c) => t + c.claimAud, 0));
  const set = async (claims: TrustCreditClaim['credits'] | null) => {
    if (await save((s) => setTrustCreditClaim(s, taxpayerId, fy, claims))) setTyped(null);
  };
  const claims = credits.map((c) => ({
    id: c.id,
    creditAud: c.creditAud,
    claimAud: parseAmount(typed?.[c.id] ?? ''),
  }));
  const over = claims.some((c) => c.claimAud != null && c.claimAud > c.creditAud);
  const complete =
    claims.every((c) => c.claimAud != null && amountOk(typed?.[c.id] ?? '')) && !over;
  return (
    <div className="space-y-2">
      <p className="text-sm">
        ETF and managed fund franking credits in {fyLabel(fy)}: <Money value={total} />. Claimed:{' '}
        {claimed == null ? 'not answered' : <Money value={claimed} />}
      </p>
      <p className="text-sm">
        Did you hold the units behind all of them for at least 45 days, not counting the days you
        bought and sold?
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void set(
              credits.map((c) => ({ id: c.id, creditAud: c.creditAud, claimAud: c.creditAud })),
            )
          }
        >
          Yes, claim all
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            setTyped(
              Object.fromEntries(
                credits.map((c) => [
                  c.id,
                  String(
                    saved.current?.credits.find((s) => s.id === c.id)?.claimAud ?? c.creditAud,
                  ),
                ]),
              ),
            )
          }
        >
          Not all
        </Button>
        {(saved.current || saved.changed) && (
          <Button variant="ghost" size="sm" onClick={() => void set(null)}>
            Clear
          </Button>
        )}
      </div>
      {typed && (
        <div className="space-y-4">
          {credits.map((c) => {
            const id = `au-trust-credit-${c.id}`;
            const { accountId, assetId } = c.statement.statement;
            const symbol = c.statement.payments[0]?.symbol ?? assetId;
            const account = accounts.find((a) => a.id === accountId)?.name ?? 'Account';
            return (
              <Field
                key={c.id}
                label={`${symbol}, ${account}: ${c.label}`}
                htmlFor={id}
                help={
                  <>
                    On the statement: <Money value={c.creditAud} />
                  </>
                }
              >
                <Input
                  id={id}
                  inputMode="decimal"
                  value={typed[c.id] ?? ''}
                  onChange={(e) => setTyped({ ...typed, [c.id]: e.target.value })}
                />
              </Field>
            );
          })}
          {over && (
            <p className="text-destructive text-sm">
              A claim can’t be more than the credit on the statement.
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={!complete}
            onClick={() => void set(claims.map((c) => ({ ...c, claimAud: c.claimAud ?? 0 })))}
          >
            Claim these amounts
          </Button>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        The rule applies when your franking credits for the year are over $5,000, or the taxpayer
        isn’t an individual. Units bought and sold again within 45 days of a distribution usually
        fail it. A credit you don’t claim comes off 13Q or 20F. One at 13Q stays in your income at
        13C, and you can deduct the same amount: ask your tax agent where to show it.
      </p>
      {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
    </div>
  );
}
