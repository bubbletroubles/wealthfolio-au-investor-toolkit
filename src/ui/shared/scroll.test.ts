// How far a page moves to show a question (design spec, "Questions and errors in Settings"). Which
// boxes move is checked in a browser (e2e/questions.spec.ts).
import { describe, expect, it } from 'vitest';
import { nudge } from './scroll';

describe('scrolling just enough', () => {
  it('stays put when it is all in sight', () => expect(nudge(10, 90, 0, 100)).toBe(0));
  it('goes down to its end, or up to its start', () => {
    expect(nudge(80, 130, 0, 100)).toBe(30);
    expect(nudge(-20, 40, 0, 100)).toBe(-20);
  });
  it('shows the start of one longer than the space', () => expect(nudge(60, 260, 0, 100)).toBe(60));
});
