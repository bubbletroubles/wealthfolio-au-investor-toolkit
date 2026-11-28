// Amounts are kept as floating-point dollars during calculation and rounded to
// cents only where a figure is reported, so rounding errors do not compound
// across parcels.

/** Round to cents, half away from zero. */
export function roundCents(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(value) * 100 + Number.EPSILON)) / 100;
}

/** Treat sub-cent residue (and sub-micro-unit quantities) as zero. */
export function isZeroAmount(value: number): boolean {
  return Math.abs(value) < 0.005;
}

export const UNIT_EPSILON = 1e-9;

export function isZeroUnits(units: number): boolean {
  return Math.abs(units) < UNIT_EPSILON;
}

export function sum(values: number[]): number {
  return values.reduce((total, v) => total + v, 0);
}
