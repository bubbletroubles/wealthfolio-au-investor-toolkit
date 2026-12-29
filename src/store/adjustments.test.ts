// What is remembered about cost base entries, and its place in backups (design spec, "Entries no
// statement matches").
import { describe, expect, it } from 'vitest';
import { AnnotationStore, MemoryStore } from './annotations';
import { KEYS } from './storage-keys';

const store = () => new AnnotationStore(new MemoryStore());

describe('remembered entries (s 104-107B)', () => {
  it('keeps what was saved before when more is added', async () => {
    const s = store();
    await s.rememberAdjustments({ a: { made: true, ref: 'AUIT-7K3F9Q' } });
    await s.rememberAdjustments({ a: { kept: 'fp' }, b: { made: true } });
    expect(await s.loadAdjustments()).toEqual({
      a: { made: true, ref: 'AUIT-7K3F9Q', kept: 'fp' },
      b: { made: true },
    });
  });

  it('are in a backup and come back from it', async () => {
    const s = store();
    await s.rememberAdjustments({ a: { kept: 'fp' } });
    const backup = JSON.stringify(await s.exportBackup());
    const other = store();
    await other.importBackup(backup);
    expect(await other.loadAdjustments()).toEqual({ a: { kept: 'fp' } });
  });

  it('a backup from 1.7.1, which has none, restores and clears them', async () => {
    const s = store();
    const older = JSON.stringify(await s.exportBackup());
    expect(older).not.toContain(KEYS.adjustments);
    await s.rememberAdjustments({ a: { made: true } });
    await s.importBackup(older);
    expect(await s.loadAdjustments()).toEqual({});
  });

  it('a damaged one is refused before anything is written', async () => {
    const s = store();
    const backup = await s.exportBackup();
    backup.values[KEYS.adjustments] = { a: { kept: 5 } };
    await expect(s.importBackup(JSON.stringify(backup))).rejects.toThrow('damaged');
  });
});
