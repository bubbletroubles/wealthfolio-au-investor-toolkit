// The only module that calls the Wealthfolio SDK (CLAUDE.md, "Core rules").
import type { Account, AddonContext, ExchangeRate } from '@wealthfolio/addon-sdk';
import { amitComment, type AmitDraft } from '../engine/amit-adjustments';
import {
  currenciesToConvert,
  type AudRate,
  type ForeignExchange,
} from '../engine/foreign-currency';
import type { TaxActivity } from '../engine/types';
import { AnnotationStore } from '../store/annotations';
import {
  DEFAULT_TIMEZONE,
  normaliseActivities,
  normaliseDrafts,
  quoteDay,
  rateDay,
  toNumber,
} from './normalise';
import { describeShapes, type ShapeReport } from './shapes';

export interface PortfolioData {
  accounts: Account[];
  activities: TaxActivity[];
  /** DRAFT activities (not counted anywhere). */
  drafts: TaxActivity[];
  shapes: ShapeReport;
  /** Rates for foreign currency trades (design spec, "Foreign currency"). */
  fx?: ForeignExchange;
  timeZone: string;
  /** Income year start (MM-DD): always 07-01 for Australian individuals. */
  fyStart: string;
}

/** A short reference for a comment: letters and digits that can't be mistaken for each other. */
function newRef(): string {
  const letters = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  const picks = crypto.getRandomValues(new Uint8Array(6));
  return `AUIT-${[...picks].map((n) => letters[n % letters.length]).join('')}`;
}

export class DataAdapter {
  readonly store: AnnotationStore;

  constructor(private readonly ctx: AddonContext) {
    this.store = new AnnotationStore(ctx.api.storage);
  }

  /**
   * Wealthfolio's daily rates to Australian dollars, for the currencies it has a direct rate
   * for (either way round). Read as price history rather than getRatesForDates, which falls
   * back to the nearest rate of any age without saying which day it is from.
   */
  async audRates(currencies: string[]): Promise<Record<string, AudRate[]>> {
    if (currencies.length === 0) return {};
    // Without rates the trades stay as entered, Needs review; they never stop the add-on loading.
    let pairs: ExchangeRate[];
    try {
      pairs = await this.ctx.api.exchangeRates.getAll();
    } catch {
      return {};
    }
    // A pair's rates by day. Its id is also its price history's id; one that was never
    // updated has no history.
    const history = async (from: string, to: string): Promise<AudRate[]> => {
      const pair = pairs.find((p) => p.fromCurrency === from && p.toCurrency === to);
      if (!pair) return [];
      const quotes = await this.ctx.api.quotes.getHistory(pair.id).catch(() => []);
      // Of two on one day, the rate the user entered, otherwise the later one.
      const byDay = new Map<string, { rate: number; manual: boolean; at: number }>();
      for (const q of quotes) {
        const rate = toNumber(q.close);
        const date = rateDay(q.timestamp);
        if (rate == null || rate <= 0 || !date) continue;
        const next = { rate, manual: q.dataSource === 'MANUAL', at: Date.parse(q.timestamp) };
        const seen = byDay.get(date);
        if (!seen || (next.manual === seen.manual ? next.at > seen.at : next.manual))
          byDay.set(date, next);
      }
      return [...byDay].map(([date, { rate }]) => ({ date, rate }));
    };
    const out: Record<string, AudRate[]> = {};
    await Promise.all(
      currencies.map(async (currency) => {
        const [direct, inverse] = await Promise.all([
          history(currency, 'AUD'),
          history('AUD', currency),
        ]);
        // Both ways round, the direct rate winning on a day that has both.
        const byDay = new Map(inverse.map((r) => [r.date, 1 / r.rate]));
        for (const r of direct) byDay.set(r.date, r.rate);
        if (byDay.size > 0) out[currency] = [...byDay].map(([date, rate]) => ({ date, rate }));
      }),
    );
    return out;
  }

  async load(): Promise<PortfolioData> {
    const [accounts, rows, settings] = await Promise.all([
      this.ctx.api.accounts.getAll(),
      this.ctx.api.activities.getAll(),
      this.ctx.api.settings.get().catch(() => undefined),
    ]);
    const timeZone = settings?.timezone || DEFAULT_TIMEZONE;
    // An Australian individual's income year is always 1 July to 30 June (ITAA 1997
    // s 995-1, "income year"), whatever tax year Wealthfolio is set to.
    const fyStart = '07-01';
    const activities = normaliseActivities(rows, timeZone);
    return {
      accounts,
      activities,
      fx: {
        accountCurrency: Object.fromEntries(accounts.map((a) => [a.id, a.currency])),
        rates: await this.audRates(currenciesToConvert(activities)),
      },
      drafts: normaliseDrafts(rows, timeZone),
      shapes: describeShapes(rows),
      timeZone,
      fyStart,
    };
  }

  /**
   * Create an ADJUSTMENT activity from an AMMA (the only write to core), after
   * the user confirms it. As a draft it waits for approval on Wealthfolio's
   * Activities page; posted, it counts at once (Settings → Adding to Wealthfolio).
   */
  async createAmitDraft(
    d: AmitDraft,
    status: 'draft' | 'posted' = 'draft',
  ): Promise<{ id: string; ref: string }> {
    const ref = newRef();
    const created = await this.ctx.api.activities.create({
      accountId: d.accountId,
      activityType: 'ADJUSTMENT',
      subtype: d.subtype,
      activityDate: d.date,
      asset: { id: d.assetId },
      amount: d.amount,
      currency: d.currency,
      status: status === 'posted' ? 'POSTED' : 'DRAFT',
      needsReview: status !== 'posted',
      comment: amitComment(d, ref),
    });
    return { id: created.id, ref };
  }

  /**
   * A holding's price history from Wealthfolio, for its 30 June 2027 close (design spec,
   * "CGT changes from 1 July 2027"). Wealthfolio keeps one quote per UTC day, so the day
   * is the timestamp's UTC date, not the local one (activity dates are local).
   */
  async quoteHistory(
    assetId: string,
  ): Promise<{ date: string; close: number; currency: string; manual?: boolean }[]> {
    const quotes = await this.ctx.api.quotes.getHistory(assetId);
    return quotes.flatMap((q) => {
      const close = toNumber(q.close);
      const date = quoteDay(q.timestamp);
      return close == null || !date
        ? []
        : [{ date, close, currency: q.currency, manual: q.dataSource === 'MANUAL' }];
    });
  }

  onPortfolioUpdated(handler: () => void): Promise<() => void> {
    return this.ctx.api.events.portfolio.onUpdateComplete(() => handler());
  }

  /** Save a file through the host's save dialog (Settings → Export). False when the user cancelled. */
  async saveFile(content: string, fileName: string): Promise<boolean> {
    return (await this.ctx.api.files.openSaveDialog(content, fileName)) === true;
  }

  /** Open one activity on Wealthfolio's Activities page (its `activity` filter shows only that one). */
  async openActivity(activityId: string): Promise<void> {
    await this.ctx.api.navigation.navigate(
      `/activities?activity=${encodeURIComponent(activityId)}`,
    );
  }

  /** Open a holding's Price History in Wealthfolio, where a price is added (Add Quote). */
  async openPriceHistory(assetId: string): Promise<void> {
    await this.ctx.api.navigation.navigate(`/holdings/${encodeURIComponent(assetId)}?tab=quotes`);
  }

  /** Open Wealthfolio's general settings, where its exchange rates are entered. */
  async openExchangeRates(): Promise<void> {
    await this.ctx.api.navigation.navigate('/settings/general');
  }

  /** Open Wealthfolio's Add-ons settings, where a newer version is installed from its zip. */
  async openAddons(): Promise<void> {
    await this.ctx.api.navigation.navigate('/settings/addons');
  }

  /** Open Wealthfolio's Data Health page, which lists missing prices and exchange rates. */
  async openDataHealth(): Promise<void> {
    await this.ctx.api.navigation.navigate('/health');
  }

  log(message: string): void {
    this.ctx.api.logger.info(`[au-investor-toolkit] ${message}`);
  }
}
