// The franking credits claimed from trusts in a year the 45-day holding period rule applies to them
// (design spec, "45-day holding period rule"). For a widely held trust the rule is about the units in
// the trust (You and your shares 2026, "Application of the rules to interests in partnerships and
// trusts"), which the add-on doesn't test: the taxpayer says what they can claim. A credit not allowed
// comes off 13Q or 20F; 13C stays as printed, and the same amount can be deducted (ITAA 1997
// s 207-150(1)(g), (3)).
import type { StatementResult } from './statements';
import type { Settings, TrustCreditClaim } from './types';

export type TrustCreditLabel = '13Q' | '20F';
const LABELS: TrustCreditLabel[] = ['13Q', '20F'];

/** One statement's franking credits under one label. */
export interface TrustCredit {
  /** The statement's key and label: what a claim is saved against. */
  id: string;
  statement: StatementResult;
  label: TrustCreditLabel;
  creditAud: number;
}

const idOf = (st: StatementResult, label: TrustCreditLabel) => `${st.key}:${label}`;

/** Every franking credit on the year's statements. */
export const trustCreditsOf = (statements: StatementResult[]): TrustCredit[] =>
  statements.flatMap((statement) =>
    LABELS.flatMap((label) => {
      const creditAud = statement.statement.labels[label] ?? 0;
      return creditAud === 0 ? [] : [{ id: idOf(statement, label), statement, label, creditAud }];
    }),
  );

/**
 * The saved claim, if it was given for the credits the statements have now: a corrected, added or
 * deleted statement asks again.
 */
export function trustCreditClaimFor(
  settings: Partial<Pick<Settings, 'trustCreditClaims'>> | undefined,
  taxpayerId: string,
  fy: number,
  statements: StatementResult[],
): { current?: TrustCreditClaim; changed?: TrustCreditClaim } {
  const saved = settings?.trustCreditClaims?.find(
    (c) => c.taxpayerId === taxpayerId && c.fy === fy,
  );
  if (!saved) return {};
  const now = trustCreditsOf(statements);
  const same =
    now.length === saved.credits.length &&
    now.every((c) =>
      saved.credits.some((s) => s.id === c.id && Math.abs(s.creditAud - c.creditAud) < 0.005),
    );
  return same ? { current: saved } : { changed: saved };
}

/** The credit allowed at a statement's 13Q or 20F: what was claimed, else all of it. */
export function allowedTrustCredit(
  claim: TrustCreditClaim | undefined,
  statement: StatementResult,
  label: TrustCreditLabel,
): number {
  const credit = statement.statement.labels[label] ?? 0;
  const id = idOf(statement, label);
  return claim?.credits.find((c) => c.id === id)?.claimAud ?? credit;
}

/** Save what the taxpayer claims for a year, or clear it. */
export function setTrustCreditClaim(
  settings: Settings,
  taxpayerId: string,
  fy: number,
  credits: TrustCreditClaim['credits'] | null,
): Settings {
  const rest = (settings.trustCreditClaims ?? []).filter(
    (c) => !(c.taxpayerId === taxpayerId && c.fy === fy),
  );
  return {
    ...settings,
    trustCreditClaims: credits == null ? rest : [...rest, { taxpayerId, fy, credits }],
  };
}

/** Saved claims as restore accepts them: one per taxpayer and year, none over its credit. */
export function validTrustCreditClaims(x: unknown): boolean {
  if (x === undefined) return true;
  if (!Array.isArray(x)) return false;
  const seen = new Set<string>();
  return x.every((c: unknown) => {
    if (typeof c !== 'object' || c === null) return false;
    const { taxpayerId, fy, credits } = c as Record<string, unknown>;
    const key = `${String(taxpayerId)}|${String(fy)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return (
      typeof taxpayerId === 'string' &&
      taxpayerId !== '' &&
      typeof fy === 'number' &&
      Array.isArray(credits) &&
      credits.every((v: unknown) => {
        if (typeof v !== 'object' || v === null) return false;
        const { id, creditAud, claimAud } = v as Record<string, unknown>;
        return (
          typeof id === 'string' &&
          typeof creditAud === 'number' &&
          typeof claimAud === 'number' &&
          claimAud >= 0 &&
          claimAud <= creditAud
        );
      })
    );
  });
}
