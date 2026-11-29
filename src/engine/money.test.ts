import { describe, expect, it } from 'vitest';
import { roundCents } from './money';

describe('rounding to cents, half away from zero', () => {
  it('rounds decimal ties correctly (1.005 is 100.4999… when multiplied)', () => {
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents(-1.005)).toBe(-1.01);
    expect(roundCents(1.004)).toBe(1);
    expect(roundCents(2.675)).toBe(2.68);
  });
});
