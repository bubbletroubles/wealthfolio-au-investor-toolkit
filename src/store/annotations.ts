// Annotation persistence (design spec, "Storage keys"). Works against a minimal
// key-value interface, so it has no SDK import: src/sdk passes ctx.api.storage in.
import { annotationKeyOf } from '../engine/keys';
import type {
  AdjustmentRecords,
  Annotation,
  AssetDefaults,
  DividendAnnotation,
  Settings,
} from '../engine/types';
import { BACKUP_FORMAT, type BackupFile, parseBackup } from './backup';
import { type AnnotationMap, byteLength, splitIntoParts } from './shard-parts';
import { isShardKeyFor, KEYS, type StorageIndex } from './storage-keys';

export * from './backup';
export * from './storage-keys';

/** What goes with saving some details: all of it is refused if `replaces` no longer holds. */
export interface SavedWith {
  /** Details to remove once these are stored, as they were when the user agreed to it. */
  replaces?:
    | {
        key: string;
        /** Undefined: there were none, so any found now are kept and nothing is saved. */
        was: Annotation | undefined;
      }
    | undefined;
  /** A change to the holding's defaults. */
  defaults?: { assetId: string; patch: Partial<AssetDefaults> } | undefined;
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Storage holds values up to about 250 KB; shards split above this. */
export const SHARD_LIMIT_BYTES = 200_000;

export interface Acknowledgement {
  acceptedAt: string;
  /** Version of the disclaimer text accepted; bump it to ask again. */
  textVersion: number;
}

/** `<kind>:<id>`: id is the parcelId for opening parcels, else the activityId. */
export const annotationKey = annotationKeyOf;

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

/** A key should be stored once; if a failed write or an older version left copies, the newest counts. */
function newestOfEach(shards: FoundShard[]): AnnotationMap {
  const newest: AnnotationMap = {};
  for (const { raw } of shards)
    for (const [key, a] of Object.entries(parse<AnnotationMap>(raw, {}))) {
      const prev = newest[key];
      if (!prev || (a.updatedAt ?? '') >= (prev.updatedAt ?? '')) newest[key] = a;
    }
  return newest;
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
    return latestOpeningSets(Object.values(newestOfEach(await this.findShards())));
  }

  async loadFy(fy: number): Promise<AnnotationMap> {
    return newestOfEach(await this.findShards(fy));
  }

  /**
   * Save into the shard of `fy` (the FY of the annotated activity's date), and
   * remove any copy in another FY's shard: the activity's date may have moved
   * to another year in Wealthfolio since it was last saved.
   */
  async save(annotation: Annotation, fy: number, also?: SavedWith): Promise<void> {
    return this.serial(() => this.saveNow(annotation, fy, also));
  }

  /**
   * Change some of one payment's details, applied to the details as stored now (not to a copy a
   * screen was drawn with), so nothing else saved for the payment is lost. `change` gets undefined
   * when nothing is saved yet.
   */
  async updateDividend(
    activityId: string,
    fy: number,
    change: (saved: DividendAnnotation | undefined) => DividendAnnotation,
  ): Promise<void> {
    return this.serial(async () => {
      const saved = (await this.loadAll()).find(
        (a): a is DividendAnnotation => a.kind === 'dividend' && a.activityId === activityId,
      );
      await this.saveNow(change(saved), fy);
    });
  }

  /**
   * Move an annual tax statement to another account: written under its new key before the old
   * one is removed, and refused if either changed since the screen showed them.
   */
  async moveStatement(was: Annotation, to: Annotation, fy: number): Promise<void> {
    return this.serial(async () => {
      const stored = await this.loadAll();
      const from = annotationKey(was);
      const now = stored.find((a) => annotationKey(a) === from);
      if (!now || JSON.stringify(now) !== JSON.stringify(was))
        throw new Error('This statement changed elsewhere. Close it and open it again.');
      if (stored.some((a) => annotationKey(a) === annotationKey(to)))
        throw new Error('That account already has a statement for this holding and year.');
      try {
        await this.saveNow(to, fy);
        await this.removeKey(from);
      } catch (e) {
        const after = await this.loadAll();
        const kept = after.find((a) => annotationKey(a) === from);
        // The old copy went and the new one is there: the move was made, whatever failed after.
        if (!kept && after.some((a) => annotationKey(a) === annotationKey(to))) return;
        // Else undo the new copy, so it can be tried again: only while the old one is still whole
        // (never leave neither), and only the copy written here (not one edited elsewhere since).
        const there = after.find((a) => annotationKey(a) === annotationKey(to));
        const same = (a?: Annotation, b?: Annotation) => JSON.stringify(a) === JSON.stringify(b);
        if (same(kept, was) && same(there, to)) await this.removeKey(annotationKey(to));
        throw e;
      }
    });
  }

  private async saveNow(
    annotation: Annotation,
    fy: number,
    { replaces, defaults }: SavedWith = {},
  ): Promise<void> {
    if (replaces) {
      // Gone is fine: a save that failed part way is being tried again.
      const now = (await this.loadAll()).find((a) => annotationKey(a) === replaces.key);
      if (now && JSON.stringify(now) !== JSON.stringify(replaces.was))
        throw new Error(
          'The other entry’s details have changed since you agreed to replace them. Untick the box and tick it again to replace the ones saved now.',
        );
    }
    if (defaults) await this.updateDefaultsNow(defaults.assetId, defaults.patch);
    const key = annotationKey(annotation);
    // New copy first: if a write fails, the old copy is still there (loadAll keeps the newest).
    const map = await this.loadFy(fy);
    map[key] = annotation;
    await this.writeFy(fy, map);
    await this.removeKey(key, fy);
    // Last: a year in several parts is several writes, and one failing must not lose both.
    if (replaces) await this.removeKey(replaces.key);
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
        await this.writeFy(fy, map, ofTransfer);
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
  private async writeFy(
    fy: number,
    map: AnnotationMap,
    /** Details replaced as one set, stored together as if new: part of a new set hides the old. */
    asNew: (a: Annotation) => boolean = () => false,
  ): Promise<void> {
    const index = await this.readIndex();
    const old = await this.findShards(fy);
    const oldKeys = old.map((sh) => sh.key);
    const partOf = (key: string) => (key === KEYS.shard(fy) ? 0 : Number(key.split(':').pop()) - 1);
    const homes = new Map<string, number>();
    for (const sh of old)
      for (const [k, a] of Object.entries(parse<AnnotationMap>(sh.raw, {})))
        if (!asNew(a)) homes.set(k, Math.max(homes.get(k) ?? 0, partOf(sh.key)));
    const parts = splitIntoParts(map, homes, SHARD_LIMIT_BYTES);
    const written: StorageIndex['shards'] = [];
    // Last part first: see `splitIntoParts`. An emptied part before others stays, as parts are
    // looked for until one is missing.
    if (Object.keys(map).length > 0) {
      for (let i = parts.length - 1; i >= 0; i--) {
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
    return this.serial(() => this.updateDefaultsNow(assetId, patch));
  }

  private async updateDefaultsNow(
    assetId: string,
    patch: Partial<AssetDefaults>,
  ): Promise<boolean> {
    const map = parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {});
    const next = { ...map[assetId], ...patch, assetId } as AssetDefaults;
    for (const k of Object.keys(next) as (keyof AssetDefaults)[])
      if (next[k] === undefined) delete next[k];
    if (!next.structure) return false;
    map[assetId] = next;
    await this.kv.set(KEYS.assetDefaults, JSON.stringify(map));
    return true;
  }

  async deleteAssetDefaults(assetId: string): Promise<void> {
    const map = parse<Record<string, AssetDefaults>>(await this.kv.get(KEYS.assetDefaults), {});
    if (!(assetId in map)) return;
    delete map[assetId];
    await this.kv.set(KEYS.assetDefaults, JSON.stringify(map));
  }

  async loadAdjustments(): Promise<AdjustmentRecords> {
    return parse<AdjustmentRecords>(await this.kv.get(KEYS.adjustments), {});
  }

  /** Add to what is remembered about entries, on the records as stored now. */
  async rememberAdjustments(add: AdjustmentRecords): Promise<void> {
    await this.serial(async () => {
      const map = await this.loadAdjustments();
      for (const [id, record] of Object.entries(add)) map[id] = { ...map[id], ...record };
      await this.kv.set(KEYS.adjustments, JSON.stringify(map));
    });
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
    for (const key of [KEYS.settings, KEYS.assetDefaults, KEYS.ack, KEYS.adjustments]) {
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
    // Settings (which hold the locks on past sales) go last, after the saved details are
    // replaced: a restore that stops part way leaves the old settings and lock in force, whose
    // record of the parcels used flags the mixed details as Needs review, and never publishes
    // the backup's lock over details it hasn't restored yet (design spec, "Locking past sales").
    const ordered = [
      ...entries.filter(([k]) => k !== KEYS.index && k !== KEYS.settings),
      ...entries.filter(([k]) => k === KEYS.index),
    ];
    for (const [key, value] of ordered) await this.kv.set(key, JSON.stringify(value));
    for (const key of before)
      if (!(key in backup.values) && key !== KEYS.settings) await this.kv.delete(key);
    if (KEYS.settings in backup.values)
      await this.kv.set(KEYS.settings, JSON.stringify(backup.values[KEYS.settings]));
    else await this.kv.delete(KEYS.settings);
    return { keys: entries.length };
  }

  /** Every key this add-on owns, for backup (storage has no key listing). */
  async allKeys(): Promise<string[]> {
    const shards = await this.findShards();
    return [
      KEYS.settings,
      KEYS.index,
      KEYS.assetDefaults,
      KEYS.ack,
      KEYS.adjustments,
      ...shards.map((sh) => sh.key),
    ];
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
