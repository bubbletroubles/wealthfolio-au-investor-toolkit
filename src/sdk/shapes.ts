// Phase 0 spike: summarise the shape of the activity rows the SDK returns
// (types, subtypes, statuses, which fields are filled, how dates are encoded)
// without exposing amounts, so field assumptions can be checked on real data.
import type { ActivityDetails } from '@wealthfolio/addon-sdk';

export interface ShapeReport {
  total: number;
  byStatus: Record<string, number>;
  byTypeSubtype: Record<string, number>;
  /** How often each top-level field is non-empty. */
  fieldFill: Record<string, number>;
  /** Date encodings seen, e.g. "T00:00:00+00:00" vs "T13:00:00Z". */
  dateEncodings: Record<string, number>;
  metadataKeys: Record<string, number>;
  currencies: Record<string, number>;
}

const inc = (map: Record<string, number>, key: string) => {
  map[key] = (map[key] ?? 0) + 1;
};

export function describeShapes(rows: ActivityDetails[]): ShapeReport {
  const report: ShapeReport = {
    total: rows.length,
    byStatus: {},
    byTypeSubtype: {},
    fieldFill: {},
    dateEncodings: {},
    metadataKeys: {},
    currencies: {},
  };
  for (const row of rows) {
    inc(report.byStatus, String(row.status ?? 'missing'));
    inc(report.byTypeSubtype, `${row.activityType}${row.subtype ? ` / ${row.subtype}` : ''}`);
    inc(report.currencies, row.currency);
    for (const [key, value] of Object.entries(row)) {
      if (value != null && value !== '') inc(report.fieldFill, key);
    }
    const date = String(row.date);
    const t = date.indexOf('T');
    inc(report.dateEncodings, t === -1 ? 'date only' : date.slice(t).replace(/\.\d+/, ''));
    for (const key of Object.keys(row.metadata ?? {})) inc(report.metadataKeys, key);
  }
  return report;
}
