// The years ticked on Income (its Payments and Tax statements share them) and on Needs data
// (design spec, "Taxpayers and filters").
import { useState } from 'react';
import { type TickedYears, ticksKept, ticksOnOffer, type YearTicks } from './year-ticks';

export function useYearTicks({
  loaded,
  taxpayerId,
  fy,
  years,
  inboxYears,
  selectFy,
}: {
  loaded: boolean;
  taxpayerId: string;
  /** The one year the other tabs use. */
  fy: number | null;
  years: number[];
  inboxYears: number[];
  selectFy: (fy: number) => void;
}) {
  const [ticked, setTicked] = useState<TickedYears | null>(null);
  const ticks = ticksKept(ticked, taxpayerId, { income: years, inbox: inboxYears });
  if (loaded && ticks !== ticked) setTicked(ticks);
  // Income shows the other tabs' year until years are ticked there; Needs data, all years.
  const chosen = ticksOnOffer(ticks?.income, years);
  const income: YearTicks = chosen ?? (fy == null ? 'all' : [fy]);
  const inbox: YearTicks = ticksOnOffer(ticks?.inbox, inboxYears) ?? 'all';
  const tickIncome = (t: YearTicks | undefined) => setTicked({ ...ticks, taxpayerId, income: t });
  return {
    income,
    inbox,
    /** More than one year's payments are listed, so each has to say which it is in. */
    severalYears: years.filter((y) => income === 'all' || income.includes(y)).length > 1,
    incomeChosen: chosen != null,
    inboxChosen: inbox !== 'all',
    onIncome: (t: YearTicks) => {
      // One year alone is the year for every tab, as choosing it on any other tab is.
      const only = t !== 'all' && t.length === 1 ? t[0]! : null;
      if (only != null) selectFy(only);
      tickIncome(only == null ? t : undefined);
    },
    onInbox: (t: YearTicks) => setTicked({ ...ticks, taxpayerId, inbox: t }),
    /** A year chosen on another tab: Income goes back to following it. */
    onYear: (year: number) => {
      selectFy(year);
      tickIncome(undefined);
    },
    /** Income on a payment's year, whatever was ticked; the other tabs stay on theirs. */
    showIncomeYear: (year: number | null | undefined) =>
      tickIncome(year == null || year === fy ? undefined : [year]),
    reset: () => setTicked(null),
  };
}
