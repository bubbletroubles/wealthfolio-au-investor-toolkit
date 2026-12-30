// Backup files: their format, the checks before one is restored, and the reminder to export one
// (design spec, "Integrity").
import { MATCHING_METHODS } from '../engine/matching';
import { validForeignTaxClaims } from '../engine/settings';
import { validTrustCreditClaims } from '../engine/trust-credits';
import { isShardKeyFor, KEYS, type StorageIndex } from './storage-keys';

/** Days between backup reminders (design spec, "Integrity"). */
export const BACKUP_REMINDER_DAYS = 30;

/**
 * Whether to remind the user to export a backup: they have saved something, and
 * never exported or last exported more than BACKUP_REMINDER_DAYS ago.
 */
export function backupReminderDue(
  lastBackupAt: string | undefined,
  hasSavedData: boolean,
  now = new Date(),
): boolean {
  if (!hasSavedData) return false;
  if (!lastBackupAt) return true;
  const days = (now.getTime() - new Date(lastBackupAt).getTime()) / 86_400_000;
  return !(days <= BACKUP_REMINDER_DAYS);
}

export const BACKUP_FORMAT = 'au-investor-toolkit-backup';

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  values: Record<string, unknown>;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  v != null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown) => typeof v === 'string' && v !== '';
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The fields the add-on reads without checking, per saved record type. */
function validRecord(r: Record<string, unknown>): boolean {
  switch (r.kind) {
    case 'dividend':
      return (
        isStr(r.activityId) &&
        typeof r.fingerprint === 'string' &&
        isStr(r.status) &&
        (r.pairedWith === undefined ||
          (isObj(r.pairedWith) &&
            isStr(r.pairedWith.activityId) &&
            typeof r.pairedWith.fingerprint === 'string'))
      );
    case 'parcel_selection':
      // Either a method, or the parcels themselves.
      return (
        isStr(r.activityId) &&
        typeof r.fingerprint === 'string' &&
        isStr(r.status) &&
        Array.isArray(r.picks) &&
        r.picks.every((p) => isObj(p) && isStr(p.parcelId) && isNum(p.units)) &&
        (r.method === undefined || MATCHING_METHODS.includes(r.method as never))
      );
    case 'opening_parcel':
      return isStr(r.activityId) && isStr(r.parcelId) && isNum(r.units) && isNum(r.costBaseAud);
    case 'transition_snapshot':
      return isStr(r.assetId) && isNum(r.valuePerUnitAud) && isStr(r.priceDate);
    case 'distribution':
      return (
        isStr(r.accountId) &&
        isStr(r.assetId) &&
        isNum(r.fy) &&
        isObj(r.labels) &&
        isObj(r.capitalGains) &&
        isObj(r.cash) &&
        isObj(r.amit) &&
        Array.isArray(r.payments) &&
        r.payments.every((x) => isObj(x) && isStr(x.activityId))
      );
    default:
      return false;
  }
}

/** Settings fields that are read as lists of objects. */
function validSettings(v: Record<string, unknown>): boolean {
  const list = (x: unknown, ok: (o: Record<string, unknown>) => boolean, optional = false) =>
    (optional && x === undefined) || (Array.isArray(x) && x.every((o) => isObj(o) && ok(o)));
  return (
    list(v.taxpayers, (t) => isStr(t.id) && typeof t.name === 'string' && isStr(t.entity)) &&
    (v.confirmedAccounts === undefined ||
      (Array.isArray(v.confirmedAccounts) && v.confirmedAccounts.every(isStr))) &&
    list(v.accounts, (a) => isStr(a.accountId) && isStr(a.taxpayerId) && isNum(a.ownershipPct)) &&
    list(v.carriedLosses, (c) => isStr(c.taxpayerId) && isNum(c.fy) && isNum(c.amountAud)) &&
    list(
      v.relatedPaymentsDeclaration,
      (d) => isStr(d.taxpayerId) && isNum(d.fy) && typeof d.noneMade === 'boolean',
      true,
    ) &&
    validForeignTaxClaims(v.foreignTaxClaim) &&
    validTrustCreditClaims(v.trustCreditClaims) &&
    list(
      v.matchingDefaults,
      (m) => isStr(m.taxpayerId) && MATCHING_METHODS.includes(m.method as never) && isDate(m.from),
      true,
    ) &&
    list(
      v.holdingMatching,
      (m) =>
        isStr(m.taxpayerId) &&
        isStr(m.assetId) &&
        (m.accountId === undefined || isStr(m.accountId)) &&
        (m.method === 'default' || MATCHING_METHODS.includes(m.method as never)) &&
        isDate(m.from),
      true,
    ) &&
    list(
      v.matchingLocks,
      (l) =>
        isStr(l.taxpayerId) &&
        (l.through === null || isDate(l.through)) &&
        typeof l.at === 'string' &&
        Array.isArray(l.holdings) &&
        l.holdings.every((h) => isObj(h) && isStr(h.assetId) && typeof h.hash === 'string') &&
        (l.sales === undefined ||
          (Array.isArray(l.sales) &&
            l.sales.every(
              (x) =>
                isObj(x) &&
                isStr(x.assetId) &&
                typeof x.hash === 'string' &&
                Array.isArray(x.fys) &&
                x.fys.every(isNum),
            ))),
      true,
    )
  );
}

/** Check a backup file before anything is overwritten. Throws with a readable message. */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Not a backup file: it is not valid JSON.');
  }
  const b = data as Partial<BackupFile> | null;
  if (!b || b.format !== BACKUP_FORMAT)
    throw new Error('Not an Australian Investor Toolkit backup file.');
  if (b.version !== 1)
    throw new Error(
      `Backup version ${String(b.version)} is not supported by this version of the add-on.`,
    );
  if (!b.values || typeof b.values !== 'object') throw new Error('Backup file has no values.');
  for (const [key, value] of Object.entries(b.values)) {
    if (!key.startsWith('au:v1:'))
      throw new Error(`Backup contains a key this add-on does not own: ${key}`);
    if (/^au:v1:ann:/.test(key)) {
      if (value == null || typeof value !== 'object' || Array.isArray(value))
        throw new Error(`Backup entry ${key} is damaged.`);
      for (const [k, rec] of Object.entries(value as Record<string, unknown>)) {
        if (!isObj(rec) || !validRecord(rec)) {
          throw new Error(`Backup entry ${key} has a damaged record: ${k}.`);
        }
      }
    }
  }
  const isPlainObject = (v: unknown) => v != null && typeof v === 'object' && !Array.isArray(v);
  for (const key of [KEYS.settings, KEYS.assetDefaults, KEYS.ack, KEYS.index, KEYS.adjustments]) {
    if (key in b.values && !isPlainObject(b.values[key]))
      throw new Error(`Backup entry ${key} is damaged.`);
  }
  const settings = b.values[KEYS.settings] as Record<string, unknown> | undefined;
  if (settings && !validSettings(settings)) {
    throw new Error(`Backup entry ${KEYS.settings} is damaged.`);
  }
  const defaults = b.values[KEYS.assetDefaults] as Record<string, unknown> | undefined;
  if (defaults) {
    for (const [k, d] of Object.entries(defaults)) {
      if (!isObj(d) || d.assetId !== k || !isStr(d.structure))
        throw new Error(`Backup entry ${KEYS.assetDefaults} has a damaged record: ${k}.`);
    }
  }
  const adjustments = b.values[KEYS.adjustments] as Record<string, unknown> | undefined;
  for (const [k, r] of Object.entries(adjustments ?? {}))
    if (!isObj(r) || (r.kept !== undefined && typeof r.kept !== 'string'))
      throw new Error(`Backup entry ${KEYS.adjustments} has a damaged record: ${k}.`);
  const index = b.values[KEYS.index] as Partial<StorageIndex> | undefined;
  if (index) {
    if (!Array.isArray(index.shards)) throw new Error(`Backup entry ${KEYS.index} is damaged.`);
    for (const shard of index.shards) {
      if (!(shard.key in b.values))
        throw new Error(`Backup index lists ${shard.key}, which is missing from the file.`);
      if (!isShardKeyFor(shard.key, shard.fy))
        throw new Error(
          `Backup index lists ${shard.key}, which is not saved details for FY ${shard.fy}.`,
        );
    }
  }
  return b as BackupFile;
}
