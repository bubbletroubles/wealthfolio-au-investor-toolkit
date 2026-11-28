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
  shard: (fy: number, part = 1) => (part === 1 ? `au:v1:ann:fy${fy}` : `au:v1:ann:fy${fy}:${part}`),
} as const;

/** Storage holds values up to about 250 KB; shards split above this. */
export const SHARD_LIMIT_BYTES = 200_000;

export interface StorageIndex {
  version: 1;
  shards: { key: string; fy: number; bytes: number }[];
}

type AnnotationMap = Record<string, Annotation>;

/** `<kind>:<id>`: id is the parcelId for opening parcels, else the activityId. */
export function annotationKey(a: Annotation): string {
  return a.kind === 'opening_parcel' ? `${a.kind}:${a.parcelId}` : `${a.kind}:${a.activityId}`;
}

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
    return maps.flatMap((m) => Object.values(m));
  }

  async loadFy(fy: number): Promise<AnnotationMap> {
    const index = await this.readIndex();
    const maps = await Promise.all(
      index.shards.filter((s) => s.fy === fy).map(async (s) => parse<AnnotationMap>(await this.kv.get(s.key), {})),
    );
    return Object.assign({}, ...maps);
  }

  /** Save into the shard of `fy`: the FY of the annotated activity's date. */
  async save(annotation: Annotation, fy: number): Promise<void> {
    const map = await this.loadFy(fy);
    map[annotationKey(annotation)] = annotation;
    await this.writeFy(fy, map);
  }

  async remove(key: string, fy: number): Promise<void> {
    const map = await this.loadFy(fy);
    if (!(key in map)) return;
    delete map[key];
    await this.writeFy(fy, map);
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
