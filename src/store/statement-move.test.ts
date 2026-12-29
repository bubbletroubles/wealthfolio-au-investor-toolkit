// Moving a saved annual tax statement to another account, when the writes fail part way (design
// spec, "A statement whose payments moved"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { act, amma } from '../engine/test-helpers';
import { AnnotationStore, MemoryStore } from './annotations';

const was = amma([act({ type: 'DIVIDEND', date: '2026-01-16', amount: 120 })], {
  amit: { excess: 10 },
});
const to = { ...was, accountId: 'acc2' };

/** A store whose writes fail from the one numbered `from`, `times` times. */
async function failing(from: number, times = 1) {
  const kv = new MemoryStore();
  const store = new AnnotationStore(kv);
  await store.save(was, 2026);
  const before = await store.loadAll();
  let writes = 0;
  const set = kv.set.bind(kv);
  kv.set = async (key, value) => {
    writes++;
    if (writes >= from && writes < from + times) throw new Error('offline');
    await set(key, value);
  };
  return { store, stored: before[0]! };
}
const accounts = async (store: AnnotationStore) =>
  (await store.loadAll()).map((a) => (a.kind === 'distribution' ? a.accountId : a.kind)).sort();

describe('a move that fails part way', () => {
  // Every write of a move in turn, until one past the last, where it succeeds.
  for (const write of [1, 2, 3, 4])
    it(`write ${write} failing never loses the statement or keeps two, and can be tried again`, async () => {
      const { store, stored } = await failing(write);
      const failed = await store.moveStatement(stored, to, 2026).then(
        () => false,
        () => true,
      );
      // Said to have failed only where it did: a move made is never left to be saved again.
      expect(await accounts(store)).toEqual([failed ? 'acc1' : 'acc2']);
      if (failed) await store.moveStatement(stored, to, 2026);
      expect(await accounts(store)).toEqual(['acc2']);
    });

  it('the undoing failing too keeps both, never neither', async () => {
    const { store, stored } = await failing(2, 20);
    await expect(store.moveStatement(stored, to, 2026)).rejects.toThrow('offline');
    expect((await accounts(store)).length).toBeGreaterThan(0);
  });

  it('never removes a new copy edited elsewhere in the meantime', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(was, 2026);
    const [stored] = await store.loadAll();
    // Once the new copy is written, another device edits it and the next write here fails.
    const set = kv.set.bind(kv);
    let edited = false;
    kv.set = async (key, value) => {
      if (edited) return set(key, value);
      await set(key, value);
      if (!value.includes('acc2')) return;
      edited = true;
      await new AnnotationStore(kv).save({ ...to, notes: 'edited elsewhere' }, 2026);
      throw new Error('offline');
    };
    await expect(store.moveStatement(stored!, to, 2026)).rejects.toThrow('offline');
    const saved = await store.loadAll();
    expect(saved.find((a) => a.kind === 'distribution' && a.accountId === 'acc2')).toMatchObject({
      notes: 'edited elsewhere',
    });
    expect(await accounts(store)).toEqual(['acc1', 'acc2']);
  });
});
