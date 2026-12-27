// What a taxpayer says they claim for a year, saved in Settings (moved out of types.ts to keep it
// under 600 lines).

export interface ForeignTaxClaim {
  taxpayerId: string;
  fy: number;
  claimAud: number;
  taxPaidAud: number;
}

/** What a taxpayer claims of each trust franking credit in a year (trust-credits.ts). */
export interface TrustCreditClaim {
  taxpayerId: string;
  fy: number;
  credits: { id: string; creditAud: number; claimAud: number }[];
}
