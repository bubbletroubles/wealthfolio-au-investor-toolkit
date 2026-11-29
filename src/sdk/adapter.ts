// The only module that calls the Wealthfolio SDK (CLAUDE.md, "Core rules").
import type { Account, AddonContext } from '@wealthfolio/addon-sdk';
import type { AmitDraft } from '../engine/statements';
import type { TaxActivity } from '../engine/types';
import { AnnotationStore } from '../store/annotations';
import { DEFAULT_TIMEZONE, normaliseActivities, normaliseDrafts } from './normalise';
import { describeShapes, type ShapeReport } from './shapes';

export interface PortfolioData {
  accounts: Account[];
  activities: TaxActivity[];
  /** DRAFT activities (not counted anywhere). */
  drafts: TaxActivity[];
  shapes: ShapeReport;
  timeZone: string;
  /** Wealthfolio's tax year start (MM-DD) once PR #2805 ships; 07-01 until then. */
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
    const taxYearStart = (settings as { taxYearStart?: string } | undefined)?.taxYearStart;
    const fyStart = taxYearStart && /^\d{2}-\d{2}$/.test(taxYearStart) ? taxYearStart : '07-01';
    return { accounts, activities: normaliseActivities(rows, timeZone), drafts: normaliseDrafts(rows, timeZone), shapes: describeShapes(rows), timeZone, fyStart };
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

  onPortfolioUpdated(handler: () => void): Promise<() => void> {
    return this.ctx.api.events.portfolio.onUpdateComplete(() => handler());
  }

  /** Save a file through the host's save dialog (Settings → Export). */
  async saveFile(content: string, fileName: string): Promise<void> {
    await this.ctx.api.files.openSaveDialog(content, fileName);
  }

  log(message: string): void {
    this.ctx.api.logger.info(`[au-tax] ${message}`);
  }
}
