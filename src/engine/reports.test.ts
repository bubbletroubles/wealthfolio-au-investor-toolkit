// Year exports as CSV (design spec, "Reports and exports"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import {
  cgtScheduleReport,
  costBaseRegisterReport,
  csvCell,
  incomeScheduleReport,
  labelSummaryReport,
  type ReportContext,
} from './reports';
import { act, buy, divAnn, sell, settings } from './test-helpers';

const ctx: ReportContext = {
  accountName: (id) => (id === 'acc1' ? 'Broker, main' : id),
  footer: ['Not tax or financial advice.'],
  generatedAt: '2026-11-30T00:00:00Z',
};

const result = () =>
  computeTax({
    activities: [
      buy('2024-01-10', 100, 10),
      sell('2025-03-01', 40, 20),
      act({ type: 'DIVIDEND', date: '2025-04-01', amount: 70, id: 'd1' }),
    ],
    annotations: [divAnn('d1', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 })],
    assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
  });

describe('CSV cells', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('Broker, main')).toBe('"Broker, main"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
  it('text a spreadsheet would run as a formula gets a leading apostrophe', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5')).toBe("'-5");
  });
  it('numbers, including negatives, are written as numbers', () => {
    expect(csvCell(-12.5)).toBe('-12.5');
  });
});

describe('year exports (design spec, "Reports and exports")', () => {
  it('CGT schedule has the spec columns, one row per parcel consumed, and the disclaimer footer', () => {
    const year = result().years.find((y) => y.fy === 2025)!;
    const { csv, fileName } = cgtScheduleReport(year, ctx);
    expect(fileName).toBe('au-tax-me-fy2025-cgt-schedule.csv');
    const lines = csv.split('\r\n');
    expect(lines).toContain(
      'fy,account,symbol,parcel_id,acquired,disposed,units,cost_base_aud,reduced_cost_base_aud,proceeds_aud,gain_aud,held_days,discount_eligible,matching,matching_from,event,status,notes',
    );
    expect(
      lines.some(
        (l) =>
          l.startsWith('2025,"Broker, main",VAS,') &&
          l.includes(',400,') &&
          l.includes(',800,') &&
          l.includes(',true,FIFO,'),
      ),
    ).toBe(true);
    expect(lines).toContain('Not tax or financial advice.');
  });

  it('a year with unconfirmed figures is marked DRAFT at the top', () => {
    // No related payments declaration: the franking credit is Needs review.
    const year = result().years.find((y) => y.fy === 2025)!;
    expect(year.status).not.toBe('confirmed');
    expect(labelSummaryReport(year, ctx).csv.split('\r\n')[1]).toMatch(/^DRAFT - /);
  });

  it('a file whose own rows are all Confirmed, in a year that isn’t, says so without a count of 0', () => {
    // The CGT rows are Confirmed; the year is Needs review because of the franking credit.
    const year = result().years.find((y) => y.fy === 2025)!;
    const line = cgtScheduleReport(year, ctx).csv.split('\r\n')[1]!;
    expect(line).toMatch(/^DRAFT - other figures for this year are not Confirmed/);
    expect(line).not.toMatch(/0 figures/);
  });

  it('interest rows name their account', () => {
    const r = computeTax({
      activities: [
        act({ type: 'INTEREST', date: '2025-04-01', amount: 12, assetId: null, symbol: null }),
      ],
      annotations: [],
      assetDefaults: [],
    });
    const lines = incomeScheduleReport(
      r.years.find((y) => y.fy === 2025)!,
      ctx,
    ).csv.split('\r\n');
    expect(lines.some((l) => l.startsWith('2025-04-01,"Broker, main",,Interest,'))).toBe(true);
  });

  it('label summary lists each label with amount and status', () => {
    const year = result().years.find((y) => y.fy === 2025)!;
    const lines = labelSummaryReport(year, ctx).csv.split('\r\n');
    expect(lines).toContain('11T,Franked amount,70,Confirmed');
    expect(lines.some((l) => l.startsWith('11U,Franking credit,30,'))).toBe(true);
  });

  it('income schedule shows the credit allowed after the holding period rule', () => {
    const year = result().years.find((y) => y.fy === 2025)!;
    const lines = incomeScheduleReport(year, ctx).csv.split('\r\n');
    expect(
      lines.some((l) => l.startsWith('2025-04-01,"Broker, main",VAS,Dividend,,,70,70,0,30,30,')),
    ).toBe(true);
  });

  it('income schedule names a foreign dividend and where it goes, so its unfranked amount is not read as 11S (s 770-10(1))', () => {
    const fph = { assetId: 'FPH', symbol: 'FPH' };
    const div = act({ type: 'DIVIDEND', date: '2025-04-01', amount: 85, tax: 15, ...fph });
    const r = computeTax({
      activities: [buy('2024-01-01', 10, 10, fph), div],
      annotations: [divAnn(div.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 100 })],
      assetDefaults: [{ assetId: 'FPH', structure: 'ordinary_share' }],
    });
    const csv = incomeScheduleReport(
      r.years.find((y) => y.fy === 2025)!,
      ctx,
    ).csv;
    expect(csv).toContain(
      'FPH,"Foreign dividend (20E, 20M; foreign tax paid counts towards 20O)",',
    );
  });

  it('cost base register lists the parcels held now', () => {
    const r = result();
    const year = r.years.find((y) => y.fy === 2025)!;
    const lines = costBaseRegisterReport(year, r.parcels, ctx, '2026-11-30').csv.split('\r\n');
    expect(
      lines.some(
        (l) => l.startsWith('"Broker, main",VAS,') && l.includes(',60,600,600,0,0,Confirmed'),
      ),
    ).toBe(true);
  });
});

describe('parcel holdings (design spec, "Other reports": cost base register)', () => {
  it('each parcel shows the first day a sale gets the CGT discount: the day after its first anniversary (s 115-25(1))', () => {
    // The fixture's parcel was bought 10 January 2024; 60 units are still held.
    const r = result();
    const lines = costBaseRegisterReport(
      r.years.find((y) => y.fy === 2025)!,
      r.parcels,
      ctx,
      '2026-11-30',
    ).csv.split('\r\n');
    expect(
      lines.some((l) =>
        l.startsWith(
          'account,symbol,parcel_id,acquired,discount_eligible_from,cgt_discount,units,',
        ),
      ),
    ).toBe(true);
    expect(lines.some((l) => l.includes(',2024-01-10,2025-01-11,Eligible,60,600,'))).toBe(true);
  });
});

describe('what the discount covers, in the cost base register (s 112-160(3), s 115-100)', () => {
  const lineFor = (
    entity: 'individual' | 'company' | 'smsf',
    today: string,
    bought = '2026-07-01',
  ) => {
    const r = computeTax({
      activities: [buy(bought, 100, 10)],
      annotations: [],
      assetDefaults: [],
      settings: settings({ taxpayers: [{ id: 'me', name: 'Me', entity }] }),
    });
    const year = { ...result().years[0]!, taxpayer: { id: 'me', name: 'Me', entity } };
    return costBaseRegisterReport(year, r.parcels, ctx, today)
      .csv.split('\r\n')
      .find((l) => l.includes(`,${bought},`));
  };

  it('reaching 12 months after 1 July 2027, only the gain to 30 June 2027 gets it', () => {
    expect(lineFor('individual', '2026-12-26')).toContain(
      ',2026-07-01,2027-07-02,"Gain to 30 June 2027, from 2027-07-02",100,',
    );
    expect(lineFor('individual', '2027-07-02')).toContain(
      ',2026-07-01,2027-07-02,Gain to 30 June 2027,100,',
    );
  });

  it("a super fund's pre-CGT parcel: the date and the words both count from the reset on 1 July 2027 (s 112-175)", () => {
    expect(lineFor('smsf', '2027-06-30', '1980-03-01')).toContain(
      ',1980-03-01,1981-03-02,Not needed (pre-CGT),100,',
    );
    expect(lineFor('smsf', '2027-07-01', '1980-03-01')).toContain(
      ',1980-03-01,2028-07-02,From 2028-07-02,100,',
    );
  });

  it('a company gets none, whatever the date (s 115-10)', () => {
    expect(lineFor('company', '2028-01-01')).toContain(',2026-07-01,2027-07-02,None,100,');
  });
});

describe('cost base register after units move (design spec, "Other reports")', () => {
  it('a parcel’s adjustments follow its units: moving half doesn’t count the adjustment twice', () => {
    const r = computeTax({
      activities: [
        buy('2024-07-01', 100, 10),
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2025-06-30',
          amount: 100,
        }),
        act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 50, accountId: 'acc1' }),
        act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 50, accountId: 'acc2' }),
      ],
      annotations: [],
      assetDefaults: [],
    });
    const total = r.parcels
      .filter((p) => p.units > 0)
      .flatMap((p) => p.adjustments)
      .reduce((t, a) => t + a.amountAud, 0);
    expect(total).toBeCloseTo(100, 6);
  });

  it('the income schedule shows non-resident withholding in its own column', () => {
    const d = act({ type: 'DIVIDEND', date: '2025-04-01', amount: 85, tax: 15, id: 'd1' });
    const r = computeTax({
      activities: [d],
      annotations: [
        divAnn('d1', {
          frankedAud: 0,
          unfrankedAud: 100,
          frankingCreditAud: 0,
          taxFieldMeans: 'non_resident',
        }),
      ],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
    });
    const lines = incomeScheduleReport(
      r.years.find((y) => y.fy === 2025)!,
      ctx,
    ).csv.split('\r\n');
    expect(lines.some((l) => l.includes('non_resident_withheld_aud'))).toBe(true);
    expect(
      lines.some((l) =>
        l.startsWith('2025-04-01,"Broker, main",VAS,Dividend,,,85,0,100,0,0,0,0,15,'),
      ),
    ).toBe(true);
  });
});

describe('reports from 1 July 2027 (s 102-6; design spec, "CGT schedule CSV columns")', () => {
  const later = () =>
    computeTax({
      activities: [
        buy('2020-01-10', 100, 10),
        sell('2026-03-01', 50, 11),
        sell('2027-08-01', 50, 15),
      ],
      annotations: [
        {
          kind: 'transition_snapshot',
          assetId: 'VAS',
          valuePerUnitAud: 12,
          valuationSource: 'quote',
          priceDate: '2027-06-30',
          status: 'confirmed',
          updatedAt: '2027-07-01T00:00:00Z',
        },
      ],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
    });
  const year = (fy: number) => later().years.find((y) => y.fy === fy)!;

  it('the CGT schedule shows the deferred gain and the gain after it, only in years that have them', () => {
    const csv = cgtScheduleReport(year(2028), ctx).csv;
    expect(csv).toContain('deferred_gain_aud,deferred_discountable,value_30_june_2027_aud');
    expect(csv).toContain(',250,100,true,600,150,600,,');
    expect(cgtScheduleReport(year(2026), ctx).csv).not.toContain('deferred_gain_aud');
  });

  it('the label summary lists the deferred gains and says the return is not published', () => {
    const csv = labelSummaryReport(year(2028), ctx).csv;
    expect(csv).toContain('deferred_gains,100');
    expect(csv).toContain('has not published the tax return for this year');
  });
});
