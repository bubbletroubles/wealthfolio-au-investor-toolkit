// The keys the add-on stores its data under (design spec, "Storage keys").
export const KEYS = {
  settings: 'au:v1:settings',
  index: 'au:v1:index',
  assetDefaults: 'au:v1:assetdefaults',
  ack: 'au:v1:ack',
  /** Cost base entries in Wealthfolio the add-on added, or was told are something else. */
  adjustments: 'au:v1:adjustments',
  /** When a backup was last exported (not itself backed up). */
  lastBackup: 'au:v1:lastbackup',
  shard: (fy: number, part = 1) => (part === 1 ? `au:v1:ann:fy${fy}` : `au:v1:ann:fy${fy}:${part}`),
} as const;

/** True when key is the shard key for fy: part 1, or a numbered part from 2. */
export function isShardKeyFor(key: string, fy: number): boolean {
  if (key === KEYS.shard(fy)) return true;
  const prefix = `${KEYS.shard(fy)}:`;
  if (!key.startsWith(prefix)) return false;
  const part = Number(key.slice(prefix.length));
  return Number.isInteger(part) && part >= 2 && key === KEYS.shard(fy, part);
}

export interface StorageIndex {
  version: 1;
  shards: { key: string; fy: number; bytes: number }[];
}
