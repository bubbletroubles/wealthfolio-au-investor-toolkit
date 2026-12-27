// Ex-dates for record dates (ASX T+2 settlement). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { exDateForRecordDate, paymentExDates } from './ex-dates';
import { divAnn } from './test-helpers';

describe('ex-date for a record date: one business day before, under ASX T+2 settlement', () => {
  it('skips weekends', () => {
    expect(exDateForRecordDate('2026-01-05')).toEqual({ date: '2026-01-02', certain: true });
  });
  it('skips Good Friday and Easter Monday', () => {
    // Easter Sunday 2026 is 5 April.
    expect(exDateForRecordDate('2026-04-07')).toEqual({ date: '2026-04-02', certain: true });
  });
  it('skips the King’s Birthday (second Monday in June)', () => {
    expect(exDateForRecordDate('2026-06-09')).toEqual({ date: '2026-06-05', certain: true });
  });
  it('a possible substitute holiday makes it an estimate', () => {
    // Christmas 2022 was a Sunday: 26 Dec (Boxing Day) and 27 Dec (substitute) were closed.
    expect(exDateForRecordDate('2022-12-28')).toEqual({ date: '2022-12-23', certain: false });
  });
});

describe("each payment's ex-date", () => {
  it('is the one saved, else worked out from the record date, else left out', () => {
    const dates = paymentExDates([
      divAnn('saved', { exDate: '2026-01-02', recordDate: '2026-01-06' }),
      divAnn('worked', { recordDate: '2026-01-05' }),
      divAnn('neither'),
    ]);
    const at = { date: '2026-01-02', status: 'confirmed' };
    expect([...dates]).toMatchObject([
      ['saved', at],
      ['worked', at],
    ]);
  });

  it('needs review while its details do', () => {
    const dates = paymentExDates([divAnn('a', { exDate: '2026-01-02', status: 'needs_review' })]);
    expect(dates.get('a')).toMatchObject({ date: '2026-01-02', status: 'needs_review' });
  });
});
