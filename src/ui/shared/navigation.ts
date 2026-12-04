// Where one screen can send the user on another.

/** The annual tax statement to open in the statement editor. */
export interface StatementTarget {
  accountId: string;
  assetId: string;
  fy: number;
}
