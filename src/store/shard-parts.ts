// Which part of a year's shard each saved detail goes in (design spec, "Storage keys").
import type { Annotation } from '../engine/types';

export type AnnotationMap = Record<string, Annotation>;

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

/**
 * Split a year's details into parts of up to `limit` bytes. Each stays in the part it is stored in
 * (`homes`, counted from 0), new ones go in the last if they fit or else in one after it, and a part that is too big sends some on to
 * the next. So details only ever move to a later part, and writing the last part first stores each
 * in its new part before the one it leaves is rewritten: a failed write never loses any.
 */
export function splitIntoParts(
  map: AnnotationMap,
  homes: ReadonlyMap<string, number>,
  limit: number,
): AnnotationMap[] {
  type Entry = [string, Annotation];
  const parts: Entry[][] = [[]];
  const partAt = (i: number) => {
    while (parts.length <= i) parts.push([]);
    return parts[i]!;
  };
  const added: Entry[] = [];
  for (const entry of Object.entries(map)) {
    const home = homes.get(entry[0]);
    if (home == null) added.push(entry);
    else partAt(home).push(entry);
  }
  const bytes = ([key, value]: Entry) => byteLength(JSON.stringify({ [key]: value }));
  const total = (part: Entry[]) => part.reduce((sum, entry) => sum + bytes(entry), 2);
  const last = parts[parts.length - 1]!;
  // Kept together, in one write unless too big for one part: a set of opening parcels counts as a
  // whole.
  if (last.length > 0 && total([...last, ...added]) > limit) parts.push(added);
  else last.push(...added);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    let size = total(part);
    while (size > limit && part.length > 1) {
      const moved = part.pop()!;
      size -= bytes(moved);
      partAt(i + 1).push(moved);
    }
  }
  return parts.map((part) => Object.fromEntries(part));
}
