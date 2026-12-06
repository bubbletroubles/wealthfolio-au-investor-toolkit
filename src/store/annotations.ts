// Annotation persistence (design spec, "Storage keys"). Works against a minimal
// key-value interface, so it has no SDK import: src/sdk passes ctx.api.storage in.
import { MATCHING_METHODS } from '../engine/matching';
import { isForeignTaxClaim } from '../engine/settings';
import type { Annotation, AssetDefaults, Settings } from '../engine/types';

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export const KEYS = {
  settings: 'au:v1:settings',
  index: 'au:v1:index',
  assetDefaults: 'au:v1:assetdefaults',
  ack: 'au:v1:ack',
  /** When a backup was last exported (not itself backed up). */
  lastBackup: 'au:v1:lastbackup',
  shard: (fy: number, part = 1) => (part === 1 ? `au:v1:ann:fy${fy}` : `au:v1:ann:fy${fy}:${part}`),
} as const;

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

/** True when key is the shard key for fy: part 1, or a numbered part from 2. */
export function isShardKeyFor(key: string, fy: number): boolean {
  if (key === KEYS.shard(fy)) return true;
  const prefix = `${KEYS.shard(fy)}:`;
  if (!key.startsWith(prefix)) return false;
  const part = Number(key.slice(prefix.length));
  return Number.isInteger(part) && part >= 2 && key === KEYS.shard(fy, part);
}

/** Storage holds values up to about 250 KB; shards split above this. */
export const SHARD_LIMIT_BYTES = 200_000;

export interface StorageIndex {
  version: 1;
  shards: { key: string; fy: number; bytes: number }[];
}

type AnnotationMap = Record<string, Annotation>;

export interface Acknowledgement {
  acceptedAt: string;
  /** Version of the disclaimer text accepted; bump it to ask again. */
  textVersion: number;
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
      return isStr(r.activityId) && typeof r.fingerprint === 'string' && isStr(r.status);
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
    list(v.accounts, (a) => isStr(a.accountId) && isStr(a.taxpayerId) && isNum(a.ownershipPct)) &&
    list(v.carriedLosses, (c) => isStr(c.taxpayerId) && isNum(c.fy) && isNum(c.amountAud)) &&
    list(
      v.relatedPaymentsDeclaration,
      (d) => isStr(d.taxpayerId) && isNum(d.fy) && typeof d.noneMade === 'boolean',
      true,
    ) &&
    list(v.foreignTaxClaim, isForeignTaxClaim, true) &&
    list(
      v.matchingDefaults,
      (m) => isStr(m.taxpayerId) && MATCHING_METHODS.includes(m.method as never) && isDate(m.from),
      true,
    ) &&
    list(
      v.accountMatching,
      (m) =>
        isStr(m.accountId) &&
        MATCHING_METHODS.includes(m.method as never) &&
        isDate(m.from) &&
        isDate(m.until) &&
        (m.discountRate === undefined || isNum(m.discountRate)),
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
  for (const key of [KEYS.settings, KEYS.assetDefaults, KEYS.ack, KEYS.index]) {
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

import { annotationKeyOf } from '../engine/keys';

/** `<kind>:<id>`: id is the parcelId for opening parcels, else the activityId. */
export const annotationKey = annotationKeyOf;

const byteLength = (s: string) => new TextEncoder().encode(s).length;

function parse<T>(raw: string | null, fallback: T): T {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** First income year probed for shards (storage has no key listing). */
export const FIRST_PROBED_FY = 2000;

interface FoundShard {
  key: string;
  fy: number;
  raw: string;
}

export class AnnotationStore {
  /** Writes run one at a time, so overlapping saves and deletes can't undo each other. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly kv: KeyValueStore) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async readIndex(): Promise<StorageIndex> {
    const index = parse<Partial<StorageIndex> | null>(await this.kv.get(KEYS.index), null);
    return index && Array.isArray(index.shards)
      ? { version: 1, shards: index.shards }
      : { version: 1, shards: [] };
  }

  /**
   * Every stored shard. The index is a hint only: with device sync, an index
   * written on another device can miss a year, so each year's keys are also
   * probed directly (part 1, then 2, 3 … until one is missing).
   */
  private async findShards(onlyFy?: number): Promise<FoundShard[]> {
    const index = await this.readIndex();
    const lastFy = new Date().getUTCFullYear() + 2;
    const years = new Set<number>(index.shards.map((sh) => sh.fy));
    if (onlyFy != null) {
      years.clear();
      years.add(onlyFy);
    } else {
      for (let fy = FIRST_PROBED_FY; fy <= lastFy; fy++) years.add(fy);
    }
    const perYear = await Promise.all(
      [...years].map(async (fy) => {
        const found: FoundShard[] = [];
        for (let part = 1; ; part++) {
          const key = KEYS.shard(fy, part);
          const raw = await this.kv.get(key);
          if (raw == null) break;
          found.push({ key, fy, raw });
        }
        // Parts the index lists past a gap (sync can deliver part 2 before part 1).
        for (const listed of index.shards) {
          if (
            listed.fy !== fy ||
            !isShardKeyFor(listed.key, fy) ||
            found.some((f) => f.key === listed.key)
          )
            continue;
          const raw = await this.kv.get(listed.key);
          if (raw != null) found.push({ key: listed.key, fy, raw });
        }
        return found;
      }),
    );
    return perYear.flat();
  }

  async loadAll(): Promise<Annotation[]> {
    const maps = (await this.findShards()).map((sh) => parse<AnnotationMap>(sh.raw, {}));
    // A key should live in one shard; if an older version left copies, keep the newest.
    const byKey = new Map<string, Annotation>();
    for (const m of maps) {
      for (const [k, a] of Object.entries(m)) {
        const prev = byKey.get(k);
        if (!prev || (a.updatedAt ?? '') >= (prev.updatedAt ?? '')) byKey.set(k, a);
      }
    }
    return latestOpeningSets([...byKey.values()]);
  }

  async loadFy(fy: number): Promise<AnnotationMap> {
    const maps = (await this.findShards(fy)).map((sh) => parse<AnnotationMap>(sh.raw, {}));
    return Object.assign({}, ...maps);
  }

  /**
   * Save into the shard of `fy` (the FY of the annotated activity's date), and
   * remove any copy in another FY's shard: the activity's date may have moved
   * to another year in Wealthfolio since it was last saved.
   */
  async save(annotation: Annotation, fy: number): Promise<void> {
    return this.serial(async () => {
      const key = annotationKey(annotation);
      // New copy first: if a write fails, the old copy is still there (loadAll keeps the newest).
      const map = await this.loadFy(fy);
      map[key] = annotation;
      await this.writeFy(fy, map);
      await this.removeKey(key, fy);
    });
  }

  /**
   * Replace every opening parcel of one transfer in with `parcels` (saved together, so
   * they share one `updatedAt`). The new set is written first, to the transfer's year,
   * and old copies in other years are removed after it: a failed write never loses the
   * saved set. Anything of an older set left behind (a failed clean-up, or a write that
   * stopped between shard parts) is ignored on load, which keeps only each transfer's
   * latest set (`latestOpeningSets`).
   *
   * Deleting (an empty `parcels`) leaves no new set to hide older ones behind, so the year
   * holding the newest set is cleared last, whichever year that is (the transfer's date may
   * have moved since). A failed delete then leaves the set last saved, never an older one.
   */
  async replaceOpeningParcels(
    activityId: string,
    parcels: Annotation[],
    fy: number,
  ): Promise<void> {
    return this.serial(async () => {
      const ofTransfer = (a: Annotation) =>
        a.kind === 'opening_parcel' && a.activityId === activityId;
      const writeTarget = async () => {
        const map = await this.loadFy(fy);
        for (const [k, a] of Object.entries(map)) if (ofTransfer(a)) delete map[k];
        for (const p of parcels) map[annotationKey(p)] = p;
        await this.writeFy(fy, map);
      };
      // Copies in other years' shards (the transfer's date may have moved).
      const cleanOthers = async () => {
        for (const other of new Set((await this.findShards()).map((sh) => sh.fy))) {
          if (other === fy) continue;
          const m = await this.loadFy(other);
          const stale = Object.entries(m).filter(([, a]) => ofTransfer(a));
          if (stale.length === 0) continue;
          for (const [k] of stale) delete m[k];
          await this.writeFy(other, m);
        }
      };
      if (parcels.length > 0) {
        await writeTarget();
        await cleanOthers();
        return;
      }
      const years = [...new Set([fy, ...(await this.findShards()).map((sh) => sh.fy)])];
      const maps = new Map<number, AnnotationMap>();
      for (const y of years) maps.set(y, await this.loadFy(y));
      const newestIn = (y: number) =>
        Object.values(maps.get(y)!).reduce(
          (t, a) => (ofTransfer(a) && (a.updatedAt ?? '') > t ? (a.updatedAt ?? '') : t),
          '',
        );
      const newest = years.reduce((best, y) => (newestIn(y) > newestIn(best) ? y : best), fy);
      for (const y of [...years.filter((x) => x !== newest), newest]) {
        const m = maps.get(y)!;
        const stale = Object.keys(m).filter((k) => ofTransfer(m[k]!));
        if (stale.length === 0) continue;
        for (const k of stale) delete m[k];
        await this.writeFy(y, m);
      }
    });
  }

  /** Remove an annotation wherever it is stored (`fy` is kept for callers; every shard is checked). */
  async remove(key: string, _fy?: number): Promise<void> {
    return this.serial(() => this.removeKey(key));
  }

  /** Remove an annotation from whichever FY holds it (orphans: the activity, and so its FY, is gone). */
  async removeByKey(key: string): Promise<void> {
    return this.serial(() => this.removeKey(key));
  }

  private async removeKey(key: string, exceptFy?: number): Promise<void> {
    const years = new Set((await this.findShards()).map((sh) => sh.fy));
    for (const fy of years) {
      if (fy === exceptFy) continue;
      const map = await this.loadFy(fy);
      if (key in map) {
        delete map[key];
        await this.writeFy(fy, map);
      }
    }
  }

  /** Rewrite an FY's shards, splitting entries across parts when one would exceed the limit. */
  private async writeFy(fy: number, map: AnnotationMap): Promise<void> {
    const parts: AnnotationMap[] = [{}];
    let size = 2;
    for (const [key, value] of Object.entries(map)) {
      const entryBytes = byteLength(JSON.stringify({ [key]: value }));
      if (
        size + entryBytes > SHARD_LIMIT_BYTES &&
        Object.keys(parts[parts.length - 1]!).length > 0
      ) {
        parts.push({});
        size = 2;
      }
      parts[parts.length - 1]![key] = value;
      size += entryBytes;
    }

    const index = await this.readIndex();
    const oldKeys = (await this.findShards(fy)).map((sh) => sh.key);
    const written: StorageIndex['shards'] = [];
    const isEmpty = Object.keys(map).length === 0;
    if (!isEmpty) {
      for (let i = 0; i < parts.length; i++) {
        const key = KEYS.shard(fy, i + 1);
        const json = JSON.stringify(parts[i]);
        await this.kv.set(key, json);
        written.push({ key, fy, bytes: byteLength(json) });
      }
    }
    // Write the index before deleting stale parts so a failure never leaves the index
    // pointing at missing keys.
    const next: StorageIndex = {
      version: 1,
      shards: [...index.shards.filter((s) => s.fy !== fy), ...written].sort((a, b) =>
        a.key.localeCompare(b.key),
      ),
    };
    await this.kv.set(KEYS.index, JSON.stringify(next));
    for (const key of oldKeys) if (!written.some((w) => w.key === key)) await this.kv.delete(key);
  }

  async loadSettings(): Promise<Settings | undefined> {
    return parse<Settings | undefined>(await this.kv.get(KEYS.settings), undefined);
  }

  async saveSettings(settings: Settings): Promise<void> {
    await this.kv.set(KEYS.settings, JSON.stringify(settings));
  }

  async loadAssetDefaults(): Promise<AssetDefaults[]> {
    return Object.values(
      parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {}),
    );
  }

  async saveAssetDefaults(defaults: AssetDefaults): Promise<void> {
    const map = parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {});
    map[defaults.assetId] = defaults;
    await this.kv.set(KEYS.assetDefaults, JSON.stringify(map));
  }

  /**
   * Change one holding's defaults, applied to the record as stored now (not to a
   * copy a screen was drawn with), one change at a time. Fields set to undefined
   * are removed. Returns false, saving nothing, when the result has no structure.
   */
  async updateAssetDefaults(assetId: string, patch: Partial<AssetDefaults>): Promise<boolean> {
    return this.serial(async () => {
      const map = parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {});
      const next = { ...map[assetId], ...patch, assetId } as AssetDefaults;
      for (const k of Object.keys(next) as (keyof AssetDefaults)[])
        if (next[k] === undefined) delete next[k];
      if (!next.structure) return false;
      map[assetId] = next;
      await this.kv.set(KEYS.assetDefaults, JSON.stringify(map));
      return true;
    });
  }

  async deleteAssetDefaults(assetId: string): Promise<void> {
    const map = parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {});
    if (!(assetId in map)) return;
    delete map[assetId];
    await this.kv.set(KEYS.assetDefaults, JSON.stringify(map));
  }

  async loadAck(): Promise<Acknowledgement | undefined> {
    return parse<Acknowledgement | undefined>(await this.kv.get(KEYS.ack), undefined);
  }

  /** First-run disclaimer acceptance (design spec, "Disclaimer placement"). */
  async saveAck(ack: Acknowledgement): Promise<void> {
    await this.kv.set(KEYS.ack, JSON.stringify(ack));
  }

  /** Every stored value, for Settings → Export (design spec, "Integrity"). */
  async loadLastBackup(): Promise<string | undefined> {
    return (await this.kv.get(KEYS.lastBackup)) ?? undefined;
  }

  async saveLastBackup(at: string): Promise<void> {
    await this.kv.set(KEYS.lastBackup, at);
  }

  async exportBackup(now = new Date()): Promise<BackupFile> {
    const values: Record<string, unknown> = {};
    for (const key of [KEYS.settings, KEYS.assetDefaults, KEYS.ack]) {
      const raw = await this.kv.get(key);
      const value = raw == null ? undefined : parse<unknown>(raw, undefined);
      if (value !== undefined) values[key] = value;
    }
    const shards = await this.findShards();
    const index: StorageIndex = { version: 1, shards: [] };
    for (const sh of shards) {
      const value = parse<unknown>(sh.raw, undefined);
      if (value == null || typeof value !== 'object') continue; // unreadable: leave it out rather than break the file
      values[sh.key] = value;
      index.shards.push({ key: sh.key, fy: sh.fy, bytes: byteLength(sh.raw) });
    }
    values[KEYS.index] = index;
    const backup: BackupFile = {
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: now.toISOString(),
      values,
    };
    parseBackup(JSON.stringify(backup)); // never hand over a file that restore would refuse
    return backup;
  }

  /**
   * Replace everything with a backup. Validates first, then writes the shards
   * before the index, and removes keys the backup does not have.
   */
  async importBackup(text: string): Promise<{ keys: number }> {
    return this.serial(() => this.importBackupNow(text));
  }

  private async importBackupNow(text: string): Promise<{ keys: number }> {
    const backup = parseBackup(text);
    const before = await this.allKeys();
    const entries = Object.entries(backup.values);
    const ordered = [
      ...entries.filter(([k]) => k !== KEYS.index),
      ...entries.filter(([k]) => k === KEYS.index),
    ];
    for (const [key, value] of ordered) await this.kv.set(key, JSON.stringify(value));
    for (const key of before) if (!(key in backup.values)) await this.kv.delete(key);
    return { keys: entries.length };
  }

  /** Every key this add-on owns, for backup (storage has no key listing). */
  async allKeys(): Promise<string[]> {
    const shards = await this.findShards();
    return [KEYS.settings, KEYS.index, KEYS.assetDefaults, KEYS.ack, ...shards.map((sh) => sh.key)];
  }
}

export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.data.set(key, value);
  }
  async delete(key: string) {
    this.data.delete(key);
  }
}

/**
 * Opening parcels are saved as one set per transfer in (`replaceOpeningParcels`), all with
 * the same `updatedAt`. Keep only each transfer's latest set, so parcels of an older set
 * that a failed or partial write left behind never load beside the new one.
 */
export function latestOpeningSets(annotations: Annotation[]): Annotation[] {
  const latest = new Map<string, string>();
  for (const a of annotations) {
    if (a.kind !== 'opening_parcel') continue;
    const at = a.updatedAt ?? '';
    if (at > (latest.get(a.activityId) ?? '')) latest.set(a.activityId, at);
  }
  return annotations.filter(
    (a) => a.kind !== 'opening_parcel' || (a.updatedAt ?? '') === (latest.get(a.activityId) ?? ''),
  );
}
