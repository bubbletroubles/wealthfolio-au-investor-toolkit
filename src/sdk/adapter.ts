// The only module that calls the Wealthfolio SDK (CLAUDE.md, "Core rules").
import type { Account, AddonContext } from '@wealthfolio/addon-sdk';
import type { AmitDraft } from '../engine/amit-adjustments';
import type { TaxActivity } from '../engine/types';
import { AnnotationStore } from '../store/annotations';
import {
  DEFAULT_TIMEZONE,
  normaliseActivities,
  normaliseDrafts,
  quoteDay,
  toNumber,
} from './normalise';
import { describeShapes, type ShapeReport } from './shapes';

export interface PortfolioData {
  accounts: Account[];
  activities: TaxActivity[];
  /** DRAFT activities (not counted anywhere). */
  drafts: TaxActivity[];
  shapes: ShapeReport;
  timeZone: string;
  /** Income year start (MM-DD): always 07-01 for Australian individuals. */
  fyStart: string;
}

export class DataAdapter {
  readonly store: AnnotationStore;

  constructor(private readonly ctx: AddonContext) {
    this.store = new AnnotationStore(ctx.api.storage);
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
    return {
      accounts,
      activities: normaliseActivities(rows, timeZone),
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
  async createAmitDraft(d: AmitDraft, status: 'draft' | 'posted' = 'draft'): Promise<void> {
    await this.ctx.api.activities.create({
      accountId: d.accountId,
      activityType: 'ADJUSTMENT',
      subtype: d.subtype,
      activityDate: d.date,
      asset: { id: d.assetId },
      amount: d.amount,
      currency: d.currency,
      status: status === 'posted' ? 'POSTED' : 'DRAFT',
      needsReview: status !== 'posted',
      comment: d.comment,
    });
  }

  /**
   * A holding's price history from Wealthfolio, for its 30 June 2027 close (design spec,
   * "CGT changes from 1 July 2027"). Wealthfolio keeps one quote per UTC day, so the day
   * is the timestamp's UTC date, not the local one (activity dates are local).
   */
  async quoteHistory(
    assetId: string,
  ): Promise<{ date: string; close: number; currency: string }[]> {
    const quotes = await this.ctx.api.quotes.getHistory(assetId);
    return quotes.flatMap((q) => {
      const close = toNumber(q.close);
      const date = quoteDay(q.timestamp);
      return close == null || !date ? [] : [{ date, close, currency: q.currency }];
    });
  }

  onPortfolioUpdated(handler: () => void): Promise<() => void> {
    return this.ctx.api.events.portfolio.onUpdateComplete(() => handler());
  }

  /** Save a file through the host's save dialog (Settings → Export). False when the user cancelled. */
  async saveFile(content: string, fileName: string): Promise<boolean> {
    return (await this.ctx.api.files.openSaveDialog(content, fileName)) === true;
  }

  /** Open the AU Investor page, its own sidebar entry (manifest.json, contributes.routes). */
  async openInvestor(): Promise<void> {
    await this.ctx.api.navigation.navigate('/addons/au-investor-toolkit/investor');
  }

  /** Open one activity on Wealthfolio's Activities page (its `activity` filter shows only that one). */
  async openActivity(activityId: string): Promise<void> {
    await this.ctx.api.navigation.navigate(
      `/activities?activity=${encodeURIComponent(activityId)}`,
    );
  }

  log(message: string): void {
    this.ctx.api.logger.info(`[au-investor-toolkit] ${message}`);
  }
}
