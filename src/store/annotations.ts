// Annotation persistence (design spec, "Storage keys"). Works against a minimal
// key-value interface, so it has no SDK import: src/sdk passes ctx.api.storage in.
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
export function backupReminderDue(lastBackupAt: string | undefined, hasSavedData: boolean, now = new Date()): boolean {
  if (!hasSavedData) return false;
  if (!lastBackupAt) return true;
  const days = (now.getTime() - new Date(lastBackupAt).getTime()) / 86_400_000;
  return !(days <= BACKUP_REMINDER_DAYS);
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

export const BACKUP_FORMAT = 'au-tax-tracker-backup';

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  values: Record<string, unknown>;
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
  if (!b || b.format !== BACKUP_FORMAT) throw new Error('Not an AU Tax Tracker backup file.');
  if (b.version !== 1) throw new Error(`Backup version ${String(b.version)} is not supported by this version of the add-on.`);
  if (!b.values || typeof b.values !== 'object') throw new Error('Backup file has no values.');
  for (const [key, value] of Object.entries(b.values)) {
    if (!key.startsWith('au:v1:')) throw new Error(`Backup contains a key this add-on does not own: ${key}`);
    if (/^au:v1:ann:/.test(key) && (value == null || typeof value !== 'object')) throw new Error(`Backup entry ${key} is damaged.`);
  }
  const index = b.values[KEYS.index] as Partial<StorageIndex> | undefined;
  if (index && Array.isArray(index.shards)) {
    for (const shard of index.shards) {
      if (!(shard.key in b.values)) throw new Error(`Backup index lists ${shard.key}, which is missing from the file.`);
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

export class AnnotationStore {
  constructor(private readonly kv: KeyValueStore) {}

  async readIndex(): Promise<StorageIndex> {
    return parse(await this.kv.get(KEYS.index), { version: 1, shards: [] });
  }

  async loadAll(): Promise<Annotation[]> {
    const index = await this.readIndex();
    const maps = await Promise.all(index.shards.map(async (s) => parse<AnnotationMap>(await this.kv.get(s.key), {})));
    // A key should live in one shard; if an older version left copies, keep the newest.
    const byKey = new Map<string, Annotation>();
    for (const m of maps) {
      for (const [k, a] of Object.entries(m)) {
        const prev = byKey.get(k);
        if (!prev || (a.updatedAt ?? '') >= (prev.updatedAt ?? '')) byKey.set(k, a);
      }
    }
    return [...byKey.values()];
  }

  async loadFy(fy: number): Promise<AnnotationMap> {
    const index = await this.readIndex();
    const maps = await Promise.all(
      index.shards.filter((s) => s.fy === fy).map(async (s) => parse<AnnotationMap>(await this.kv.get(s.key), {})),
    );
    return Object.assign({}, ...maps);
  }

  /**
   * Save into the shard of `fy` (the FY of the annotated activity's date), and
   * remove any copy in another FY's shard: the activity's date may have moved
   * to another year in Wealthfolio since it was last saved.
   */
  async save(annotation: Annotation, fy: number): Promise<void> {
    const key = annotationKey(annotation);
    await this.removeByKey(key, fy);
    const map = await this.loadFy(fy);
    map[key] = annotation;
    await this.writeFy(fy, map);
  }

  /** Remove an annotation wherever it is stored (`fy` is kept for callers; every shard is checked). */
  async remove(key: string, _fy?: number): Promise<void> {
    await this.removeByKey(key);
  }

  /** Remove an annotation from whichever FY holds it (orphans: the activity, and so its FY, is gone). */
  async removeByKey(key: string, exceptFy?: number): Promise<void> {
    const index = await this.readIndex();
    for (const fy of new Set(index.shards.map((s) => s.fy))) {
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
      if (size + entryBytes > SHARD_LIMIT_BYTES && Object.keys(parts[parts.length - 1]!).length > 0) {
        parts.push({});
        size = 2;
      }
      parts[parts.length - 1]![key] = value;
      size += entryBytes;
    }

    const index = await this.readIndex();
    const oldKeys = index.shards.filter((s) => s.fy === fy).map((s) => s.key);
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
      shards: [...index.shards.filter((s) => s.fy !== fy), ...written].sort((a, b) => a.key.localeCompare(b.key)),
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
    return Object.values(parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {}));
  }

  async saveAssetDefaults(defaults: AssetDefaults): Promise<void> {
    const map = parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {});
    map[defaults.assetId] = defaults;
    await this.kv.set(KEYS.assetDefaults, JSON.stringify(map));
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
    const keys = await this.allKeys();
    const values: Record<string, unknown> = {};
    for (const key of keys) {
      const raw = await this.kv.get(key);
      if (raw != null) values[key] = parse<unknown>(raw, raw);
    }
    return { format: BACKUP_FORMAT, version: 1, exportedAt: now.toISOString(), values };
  }

  /**
   * Replace everything with a backup. Validates first, then writes the shards
   * before the index, and removes keys the backup does not have.
   */
  async importBackup(text: string): Promise<{ keys: number }> {
    const backup = parseBackup(text);
    const before = await this.allKeys();
    const entries = Object.entries(backup.values);
    const ordered = [...entries.filter(([k]) => k !== KEYS.index), ...entries.filter(([k]) => k === KEYS.index)];
    for (const [key, value] of ordered) await this.kv.set(key, JSON.stringify(value));
    for (const key of before) if (!(key in backup.values)) await this.kv.delete(key);
    return { keys: entries.length };
  }

  /** Every key this add-on owns, for backup (storage has no key listing). */
  async allKeys(): Promise<string[]> {
    const index = await this.readIndex();
    return [KEYS.settings, KEYS.index, KEYS.assetDefaults, KEYS.ack, ...index.shards.map((s) => s.key)];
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
