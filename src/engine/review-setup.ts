// Test setup (vitest.config.ts): every result the engine's entry points return is checked for a
// Needs review figure without a reason, in every test (design spec, "Why a figure needs review").
import { expect, vi } from 'vitest';
import { unexplainedReviews } from './test-helpers';

const checked =
  <A extends unknown[], R>(name: string, f: (...a: A) => R) =>
  (...a: A): R => {
    const r = f(...a);
    const missing = unexplainedReviews(r);
    expect(missing, `${name}: Needs review without a reason`).toEqual([]);
    return r;
  };

vi.mock('./compute', async (original) => {
  const m = await original<typeof import('./compute')>();
  return { ...m, computeTax: checked('computeTax', m.computeTax) };
});
vi.mock('./performance', async (original) => {
  const m = await original<typeof import('./performance')>();
  return { ...m, performanceReport: checked('performanceReport', m.performanceReport) };
});
vi.mock('./unrealised', async (original) => {
  const m = await original<typeof import('./unrealised')>();
  return { ...m, unrealisedReport: checked('unrealisedReport', m.unrealisedReport) };
});
vi.mock('./taxable-income', async (original) => {
  const m = await original<typeof import('./taxable-income')>();
  return { ...m, taxableIncomeReport: checked('taxableIncomeReport', m.taxableIncomeReport) };
});
vi.mock('./sold-securities', async (original) => {
  const m = await original<typeof import('./sold-securities')>();
  return { ...m, soldSecuritiesReport: checked('soldSecuritiesReport', m.soldSecuritiesReport) };
});
vi.mock('./performance-series', async (original) => {
  const m = await original<typeof import('./performance-series')>();
  return { ...m, performanceSeries: checked('performanceSeries', m.performanceSeries) };
});
