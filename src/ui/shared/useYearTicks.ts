// The years ticked on Income, which its Payments and Tax statements share (design spec, "Taxpayers
// and filters"). Needs data has its own (useNeedsData).
import { useRef, useState } from 'react';
import { type TickedYears, ticksKept, ticksOnOffer, type YearTicks } from './year-ticks';

export function useYearTicks({
  loaded,
  taxpayerId,
  fy,
  years,
  selectFy,
}: {
  loaded: boolean;
  taxpayerId: string;
  /** The one year the other tabs use. */
  fy: number | null;
  years: number[];
  selectFy: (fy: number) => void;
}) {
  const [ticked, setTicked] = useState<TickedYears | null>(null);
  /** Years were ticked on Income since its menu was opened. */
  const ticking = useRef(false);
  const ticks = ticksKept(ticked, taxpayerId, years);
  if (loaded && ticks !== ticked) setTicked(ticks);
  // Income shows the other tabs' year until years are ticked there.
  const chosen = ticksOnOffer(ticks?.income, years);
  const income: YearTicks = chosen ?? (fy == null ? 'all' : [fy]);
  const tickIncome = (t: YearTicks | undefined, who = taxpayerId) =>
    setTicked(t == null ? null : { taxpayerId: who, income: t });
  return {
    income,
    /** More than one year's payments are listed, so each has to say which it is in. */
    severalYears: years.filter((y) => income === 'all' || income.includes(y)).length > 1,
    incomeChosen: chosen != null,
    onIncome: (t: YearTicks) => {
      ticking.current = true;
      tickIncome(t);
    },
    /**
     * The menu was closed. One year ticked alone is then the year for every tab, as choosing it on
     * any other tab is; not before, as it can be alone for a moment on the way to several.
     */
    done: () => {
      if (ticking.current && chosen != null && chosen !== 'all' && chosen.length === 1) {
        selectFy(chosen[0]!);
        tickIncome(undefined);
      }
      ticking.current = false;
    },
    /** A year chosen on another tab: Income goes back to following it. */
    onYear: (year: number) => {
      selectFy(year);
      tickIncome(undefined);
    },
    /** Income on a payment's year, whatever was ticked; the other tabs stay on theirs. `who`: the
     * taxpayer being changed to, whose own year isn't known yet. */
    showIncomeYear: (year: number | null | undefined, who = taxpayerId) =>
      tickIncome(year == null || (year === fy && who === taxpayerId) ? undefined : [year], who),
    reset: () => setTicked(null),
  };
}
