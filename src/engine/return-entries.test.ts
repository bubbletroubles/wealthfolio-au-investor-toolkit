// What myTax asks for, holding by holding (design spec, "By holding"; myTax 2026 instructions).
// Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { labelBreakdown } from './label-breakdown';
import { returnByHoldingReport } from './reports';
import { ctx, parse, STATUS, tableOf } from './reports-test-helpers';
import { returnEntries, type ReturnEntry } from './return-entries';
import {
  act,
  ammaStatement,
  buy,
  divAnn,
  etf,
  sell,
  settings,
  statementPaymentA,
  statementPaymentB,
  unexplainedReviews,
} from './test-helpers';
import type { Disposal, DistributionAnnotation, TaxActivity } from './types';

const of = (symbol: string, accountId = 'acc1') => ({ assetId: symbol, symbol, accountId });
const dividend = (symbol: string, amount: number, accountId = 'acc1', tax = 0) =>
  act({ type: 'DIVIDEND', date: '2025-10-01', amount, tax, ...of(symbol, accountId) });
const interest = (accountId: string, amount: number, tax = 0): TaxActivity =>
  act({
    type: 'INTEREST',
    date: '2025-12-31',
    amount,
    tax,
    accountId,
    assetId: null,
    symbol: null,
  });

/** Shares in two accounts, a foreign share, an ETF with a statement, interest, sales and an old loss. */
const mixed = (statement: Partial<DistributionAnnotation> = {}) => {
  const [co, co2, nz] = [
    dividend('CO', 70),
    dividend('CO', 30, 'acc2'),
    dividend('NZ', 85, 'acc1', 15),
  ];
  return computeTax({
    activities: [
      buy('2024-01-10', 100, 10, of('CO')),
      buy('2024-01-10', 100, 10, of('CO', 'acc2')),
      buy('2024-01-10', 100, 10, of('NZ')),
      buy('2024-01-10', 100, 10, of('VAS')),
      sell('2025-09-01', 10, 15, of('CO')),
      sell('2025-09-02', 10, 9, of('CO')),
      co,
      co2,
      nz,
      statementPaymentA,
      statementPaymentB,
      interest('acc1', 12, 1),
      interest('acc2', 5),
    ],
    annotations: [
      ammaStatement(statement),
      divAnn(co.id, { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 }),
      divAnn(co2.id, { frankedAud: 0, unfrankedAud: 30 }),
      divAnn(nz.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 100 }),
    ],
    assetDefaults: [
      etf,
      { assetId: 'CO', structure: 'ordinary_share' },
      { assetId: 'NZ', structure: 'ordinary_share' },
    ],
    settings: settings({
      accounts: ['acc1', 'acc2'].map((accountId) => ({
        accountId,
        taxpayerId: 'me',
        ownershipPct: 100,
      })),
    }),
  });
};
const yearOf = (r: ReturnType<typeof computeTax>) => r.years.find((y) => y.fy === 2026)!;
const amounts = (e: ReturnEntry | undefined) =>
  Object.fromEntries(e!.lines.map((l) => [l.label || l.description, l.amountAud]));
const find = (es: ReturnEntry[], section: string, symbol: string | null, account = 'acc1') =>
  es.find((e) => e.section === section && e.symbol === symbol && e.accountId === account);

describe('the return by holding', () => {
  it('has a record for each account, company and fund, in the order of myTax’s sections', () => {
    expect(returnEntries(yearOf(mixed())).map((e) => [e.section, e.symbol, e.accountId])).toEqual([
      ['interest', null, 'acc1'],
      ['interest', null, 'acc2'],
      ['dividends', 'CO', 'acc1'],
      ['dividends', 'CO', 'acc2'],
      ['funds', 'VAS', 'acc1'],
      ['foreign', 'NZ', 'acc1'],
      ['capital_gains', 'CO', 'acc1'],
      ['capital_gains', 'VAS', 'acc1'],
      ['capital_gains', null, null],
    ]);
  });

  it('gives each fund every label of its annual tax statement, 13C and 18A included', () => {
    const fund = find(returnEntries(yearOf(mixed())), 'funds', 'VAS');
    expect(fund!.lines.map((l) => [l.label, l.amountAud])).toEqual([
      ['13U', 50],
      ['13C', 70],
      ['13Q', 21],
      ['13R', 0],
      ['13A', 0],
      ['18A', 40],
      ['18H', 70],
      ['20E', 40],
      ['20M', 40],
      ['20O', 4],
    ]);
  });

  it('works out the fund’s 18A and 18H from its gains when the statement prints neither', () => {
    const { '18A': _a, '18H': _h, ...labels } = ammaStatement().labels;
    const of18 = (capitalGains: DistributionAnnotation['capitalGains']) => {
      const e = find(returnEntries(yearOf(mixed({ labels, capitalGains }))), 'funds', 'VAS');
      return [amounts(e)['18A'], amounts(e)['18H']];
    };
    expect(of18({ discounted: 30, discountedShownAs: 'post_discount', otherMethod: 10 })).toEqual([
      40, 70,
    ]);
    expect(of18({ discounted: 60, discountedShownAs: 'grossed_up', otherMethod: 10 })).toEqual([
      40, 70,
    ]);
  });

  it('shows 19K and 20F only for a fund that has some', () => {
    const labels = { ...ammaStatement().labels, '19K': 3 };
    const e = find(returnEntries(yearOf(mixed({ labels }))), 'funds', 'VAS');
    expect(amounts(e)).toMatchObject({ '19K': 3 });
    expect(amounts(e)).not.toHaveProperty('20F');
  });

  it('puts company dividends at item 11, and a foreign company’s at item 20', () => {
    const es = returnEntries(yearOf(mixed()));
    expect(amounts(find(es, 'dividends', 'CO'))).toEqual({
      '11S': 0,
      '11T': 70,
      '11U': 30,
      '11V': 0,
    });
    expect(amounts(find(es, 'foreign', 'NZ'))).toEqual({ '20E': 100, '20M': 100, '20O': 15 });
    expect(find(es, 'dividends', 'NZ')).toBeUndefined();
  });

  it('gives each account its interest and tax withheld (10L, 10M)', () => {
    const es = returnEntries(yearOf(mixed()));
    expect(amounts(find(es, 'interest', null))).toEqual({ '10L': 12, '10M': 1 });
    expect(amounts(find(es, 'interest', null, 'acc2'))).toEqual({ '10L': 5, '10M': 0 });
  });

  it('adds up to the return for every label but 18A and 18H', () => {
    const y = yearOf(mixed());
    const lines = returnEntries(y)
      .filter((e) => e.accountId != null)
      .flatMap((e) => e.lines);
    for (const l of y.labels.filter((x) => !x.label.startsWith('18'))) {
      const sum = lines.filter((x) => x.label === l.label).reduce((t, x) => t + x.amountAud, 0);
      expect(sum, l.label).toBeCloseTo(l.amountAud, 2);
    }
  });

  it('lists each holding’s gains and losses, then the return’s own totals (s 102-5(1))', () => {
    const y = yearOf(mixed());
    const es = returnEntries(y);
    expect(amounts(find(es, 'capital_gains', 'CO'))).toEqual({
      'Gains on units sold': 50,
      'Losses on units sold': -10,
    });
    expect(amounts(find(es, 'capital_gains', 'VAS'))).toEqual({
      'Gains distributed by the fund (its 18H)': 70,
    });
    const totals = es.at(-1)!;
    expect(amounts(totals)).toEqual(
      Object.fromEntries(
        y.labels
          .filter((l) => ['18H', '18A', '18V'].includes(l.label))
          .map((l) => [l.label, l.amountAud]),
      ),
    );
  });

  it('leaves out what the filters hide, but never changes the return’s capital gains', () => {
    const y = yearOf(mixed());
    const all = returnEntries(y);
    const some = returnEntries(y, (account) => account === 'acc2');
    expect(some.map((e) => [e.section, e.symbol])).toEqual([
      ['interest', null],
      ['dividends', 'CO'],
      ['capital_gains', null],
    ]);
    expect(some.at(-1)).toEqual(all.at(-1));
  });
});

describe('where a record’s figures come from', () => {
  const review = (y: ReturnType<typeof yearOf>, section: string, label: string) =>
    find(returnEntries(y), section, 'VAS')!.lines.find((l) => l.label === label)!.status;

  it('keeps a confirmed statement’s 18A and 18H Confirmed when a sale of its units needs review', () => {
    const y = yearOf(mixed());
    const unsure: Disposal = {
      ...y.disposals[0]!,
      ...of('VAS'),
      status: 'needs_review',
      reasons: [{ kind: 'no_fix', message: 'No price.' }],
    };
    const sold = { ...y, disposals: [...y.disposals, unsure] };
    for (const label of ['18A', '18H'])
      expect(review(sold, 'funds', label)).toBe(review(y, 'funds', label));
    expect(
      returnEntries(sold).find((e) => e.section === 'capital_gains' && e.symbol === 'VAS'),
    ).toMatchObject({
      status: 'needs_review',
    });
  });

  it('never counts a foreign dividend and a statement for one holding in both records', () => {
    const paid = dividend('VAS', 100);
    const y = yearOf(
      computeTax({
        activities: [
          buy('2024-01-10', 100, 10, of('VAS')),
          paid,
          statementPaymentA,
          statementPaymentB,
        ],
        annotations: [
          ammaStatement(),
          divAnn(paid.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 100 }),
        ],
        assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
        settings: settings(),
      }),
    );
    const es = returnEntries(y);
    expect(amounts(find(es, 'funds', 'VAS'))['20E']).toBe(40);
    const total = y.labels.find((l) => l.label === '20E')!.amountAud;
    expect(amounts(find(es, 'foreign', 'VAS'))['20E']).toBe(total - 40);
  });

  it('names a fund whose statement has no payment ticked', () => {
    const y = yearOf(
      computeTax({
        activities: [buy('2024-01-10', 100, 10, { assetId: 'id-1', symbol: 'VAS' })],
        annotations: [ammaStatement({ assetId: 'id-1' }, [])],
        assetDefaults: [{ assetId: 'id-1', structure: 'etf_amit' }],
        settings: settings(),
      }),
    );
    expect(find(returnEntries(y), 'funds', 'VAS')).toBeTruthy();
    expect(
      labelBreakdown(y)
        .get('13U')!
        .parts.map((p) => p.symbol),
    ).toEqual(['VAS']);
  });

  it('names it even when the payment ticked has no ticker', () => {
    const paid = act({ ...statementPaymentA, symbol: null });
    const y = yearOf(
      computeTax({
        activities: [buy('2024-01-10', 100, 10), paid],
        annotations: [ammaStatement({}, [paid])],
        assetDefaults: [etf],
        settings: settings(),
      }),
    );
    expect(y.statements[0]!.symbol).toBe('VAS');
  });

  it('has the claim apart from the foreign tax each record paid, over $1,000 (s 770-75(2))', () => {
    const over = (claim?: number) => {
      const labels = { ...ammaStatement().labels, '20O': 1500 };
      const y = yearOf(mixed({ labels }));
      const claimed = y.labels.map((l) => (l.label === '20O' ? { ...l, amountAud: claim! } : l));
      return claim == null
        ? y
        : {
            ...y,
            labels: claimed,
            issues: y.issues.filter((i) => i.code !== 'foreign_tax_over_limit'),
          };
    };
    const y = over(1000);
    const es = returnEntries(y);
    const paid = find(es, 'funds', 'VAS')!.lines.find((l) => l.label === '20O')!;
    expect(paid).toMatchObject({ amountAud: 1500 });
    expect(paid.description).toMatch(/not the amount to claim/);
    const claim = es.filter((e) => e.section === 'foreign_tax_offset');
    expect(claim.map((e) => [e.accountId, amounts(e)])).toEqual([[null, { '20O': 1000 }]]);
    expect(es.map((e) => e.section).lastIndexOf('foreign')).toBeLessThan(es.indexOf(claim[0]!));
    expect(tableOf(returnByHoldingReport(y, ctx), 'section').rows).toContainEqual(
      expect.arrayContaining(['Foreign income tax offset', 'Whole return', '20O', '1000']),
    );
    // Not answered yet: the tax paid is not shown as an amount to enter, on screen or in the file.
    const asked = returnEntries(over()).find((e) => e.section === 'foreign_tax_offset')!;
    expect(asked).toMatchObject({
      lines: [],
      missing: 'foreign_tax_claim',
      status: 'needs_review',
    });
    expect(unexplainedReviews([asked])).toEqual([]);
    expect(tableOf(returnByHoldingReport(over(), ctx), 'section').rows).toContainEqual([
      'Foreign income tax offset',
      'Whole return',
      '',
      '',
      expect.stringContaining('not answered yet'),
      '',
      'Needs review',
      '',
    ]);
    expect(returnEntries(yearOf(mixed())).some((e) => e.section === 'foreign_tax_offset')).toBe(
      false,
    );
  });

  it('takes no 50% discount off a fund’s own 18A from FY 2027/28 (s 115-100(aa))', () => {
    const { '18A': _a, '18H': _h, ...labels } = ammaStatement().labels;
    const y = computeTax({
      activities: [buy('2024-01-10', 100, 10)],
      annotations: [
        ammaStatement(
          {
            fy: 2028,
            labels,
            capitalGains: { discounted: 60, discountedShownAs: 'grossed_up', otherMethod: 10 },
          },
          [],
        ),
      ],
      assetDefaults: [etf],
      settings: settings(),
      asOf: '2028-12-01',
    }).years.find((x) => x.fy === 2028)!;
    // Its categories aren't read yet, so its part of the capital gains needs review too.
    expect(find(returnEntries(y), 'capital_gains', 'VAS')!.lines).toMatchObject([
      { amountAud: 70, status: 'needs_review' },
    ]);
    expect(amounts(find(returnEntries(y), 'funds', 'VAS'))).toMatchObject({ '18A': 70, '18H': 70 });
  });

  it('lists a return of capital over the cost base apart from units sold (CGT event G1, s 104-135)', () => {
    const y = yearOf(mixed());
    const excess: Disposal = {
      ...y.disposals[0]!,
      ...of('NZ'),
      kind: 'capital_return_excess',
      units: 0,
      gainOrLoss: 200,
      post2027: undefined,
    };
    expect(
      amounts(
        find(returnEntries({ ...y, disposals: [...y.disposals, excess] }), 'capital_gains', 'NZ'),
      ),
    ).toEqual({ 'Return of capital over cost base': 200 });
  });
});

describe('a fund with no annual tax statement', () => {
  const waiting = (asOf: string, section = 'funds') =>
    returnEntries(
      yearOf(
        computeTax({
          activities: [
            buy('2024-01-10', 10, 10),
            act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 }),
          ],
          annotations: [],
          assetDefaults: [etf],
          settings: settings(),
          asOf,
        }),
      ),
    ).find((e) => e.section === section)!;

  it('is listed with no amounts to enter, saying why it needs review', () => {
    const e = waiting('2026-12-01');
    expect(e).toMatchObject({
      symbol: 'VAS',
      lines: [],
      missing: 'statement',
      status: 'needs_review',
    });
    expect(unexplainedReviews([e])).toEqual([]);
  });

  it('still lists the return’s capital gains, which need review without it', () => {
    const totals = waiting('2026-12-01', 'capital_gains');
    expect(totals).toMatchObject({ accountId: null, status: 'needs_review' });
    expect(totals.lines.map((l) => l.label)).toEqual(['18H', '18A', '18V']);
  });

  it('is only waiting while the year’s statements are not out', () => {
    expect(waiting('2026-03-01')).toMatchObject({ lines: [], missing: 'statement_not_due' });
  });
});

describe('the return by holding as a file', () => {
  it('has a row for every line, with every figure and status', () => {
    const y = yearOf(mixed());
    const { head, rows } = tableOf(returnByHoldingReport(y, ctx), 'section');
    expect(head).toEqual([
      'section',
      'holding',
      'account',
      'label',
      'description',
      'amount_aud',
      'status',
      'note',
    ]);
    const entries = returnEntries(y);
    expect(rows.map((r) => r.slice(1, 7))).toEqual(
      entries.flatMap((e) =>
        e.lines.map((l) => [
          e.accountId ? (e.symbol ?? '') : 'Whole return',
          e.accountId ? `Account ${e.accountId}, main` : '',
          l.label,
          l.description,
          String(l.amountAud),
          STATUS[l.status],
        ]),
      ),
    );
  });

  it('says which gains are already in the whole return’s totals (s 102-5(1), s 115-215(3))', () => {
    const { rows } = tableOf(returnByHoldingReport(yearOf(mixed()), ctx), 'section');
    const notes = rows.filter((r) => r[7] !== '').map((r) => [r[1], r[3] || r[4], r[7]]);
    const listed = 'the gains counted there are listed for checking under Capital gains or losses';
    const checking = 'For checking only: already counted in the whole return figures';
    const gains = 'Counts only the gains listed for checking in this section';
    const net = "Those gains after this year's and earlier years' losses, and any CGT discount";
    expect(notes).toEqual([
      [
        'VAS',
        '18A',
        `The fund's own, before the taxpayer's losses. Do not add it to the whole return's 18A: ${listed}`,
      ],
      ['VAS', '18H', `The fund's own. Do not add it to the whole return's 18H: ${listed}`],
      ['CO', 'Gains on units sold', checking],
      ['CO', 'Losses on units sold', checking],
      ['VAS', 'Gains distributed by the fund (its 18H)', checking],
      ['Whole return', '18H', gains],
      ['Whole return', '18A', net],
    ]);
  });

  it('never says a printed 18H is counted when the gains behind it were not entered', () => {
    const y = yearOf(mixed({ capitalGains: { discountedShownAs: 'post_discount' } }));
    const { rows } = tableOf(returnByHoldingReport(y, ctx), 'section');
    const vas = rows.filter((r) => r[1] === 'VAS');
    expect(vas.find((r) => r[3] === '18H')![5]).toBe('70');
    // Nothing of the fund's is counted, so nothing is listed, and no note says otherwise.
    expect(vas.some((r) => r[0] === 'Capital gains or losses')).toBe(false);
    expect(vas.map((r) => r[7]).join(' ')).not.toMatch(/already counted/i);
  });

  it('has a row for a fund with no statement, and is marked DRAFT', () => {
    const y = yearOf(
      computeTax({
        activities: [
          buy('2024-01-10', 10, 10),
          act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 }),
        ],
        annotations: [],
        assetDefaults: [etf],
        settings: settings(),
      }),
    );
    const file = returnByHoldingReport(y, ctx);
    expect(tableOf(file, 'section').rows).toContainEqual([
      'Managed fund distributions',
      'VAS',
      'Account acc1, main',
      '',
      'No annual tax statement entered',
      '',
      'Needs review',
      '',
    ]);
    // Its gains aren't in the totals yet, and the file doesn't say they are.
    expect(
      tableOf(file, 'section')
        .rows.filter((r) => r[1] === 'Whole return')
        .map((r) => [r[3], r[7]]),
    ).toEqual([
      ['18H', 'Counts only the gains listed for checking in this section'],
      ['18A', "Those gains after this year's and earlier years' losses, and any CGT discount"],
      ['18V', ''],
    ]);
    expect(parse(file.csv).flat().join(' ')).toContain('DRAFT');
  });
});
