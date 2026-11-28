import type { Status } from './types';

const RANK: Record<Status, number> = { confirmed: 0, estimated: 1, needs_review: 2 };

/** The least certain of several statuses: one unconfirmed input makes the figure unconfirmed. */
export function worstStatus(...statuses: (Status | undefined)[]): Status {
  let worst: Status = 'confirmed';
  for (const s of statuses) if (s && RANK[s] > RANK[worst]) worst = s;
  return worst;
}
