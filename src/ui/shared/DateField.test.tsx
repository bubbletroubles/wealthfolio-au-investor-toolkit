// @vitest-environment jsdom
// The date box every screen uses (design spec, "Dates").
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DateField, dateOk, isDate, UNFINISHED_DATE } from './DateField';
import { clearDate, dateBox, dateIn, setDate } from './test-utils';

/** A box and what the screen using it holds. */
function Example({ from = '' }: { from?: string }) {
  const [date, setDate] = useState(from);
  return (
    <>
      <DateField label="Bought on" value={date} onChange={setDate} />
      <output>{date}</output>
      <button type="button" onClick={() => setDate('2025-12-02')}>
        Use 2025-12-02
      </button>
    </>
  );
}
const held = () => screen.getByRole('status').textContent;
const box = () => dateBox('Bought on');

describe('typing a date', () => {
  it('gives the day typed, whatever the time zone', async () => {
    render(<Example />);
    await setDate(box(), '2025-06-30');
    expect(held()).toBe('2025-06-30');
    expect(dateIn(box())).toBe('2025-06-30');
  });

  it('never takes a five-digit year', async () => {
    render(<Example from="2025-06-30" />);
    await setDate(box(), '20256-06-30');
    expect(held()).toMatch(/^\d{4}-06-30$/);
  });

  it('can be cleared', async () => {
    render(<Example from="2025-06-30" />);
    await setDate(box(), '');
    expect(held()).toBe('');
    expect(screen.queryByText(/Finish this date|Check the year/)).toBeNull();
  });

  it('shows a date set for the user', () => {
    render(<Example />);
    fireEvent.click(screen.getByRole('button', { name: /^Use/ }));
    expect(dateIn(box())).toBe('2025-12-02');
  });
});

describe('a date part cleared', () => {
  it('is no longer the date before, and says to finish it once left', async () => {
    render(<Example from="2025-06-30" />);
    await clearDate(box(), ['year']);
    expect(held()).toBe(UNFINISHED_DATE);
    expect(dateIn(box())).toBe('--06-30');
    expect(screen.queryByText('Finish this date, or clear it.')).toBeNull();
    fireEvent.blur(document.activeElement!);
    expect(screen.getByText('Finish this date, or clear it.')).toBeTruthy();
  });

  it('is the date again when the same one is typed back', async () => {
    render(<Example from="2025-06-30" />);
    await clearDate(box(), ['year']);
    await setDate(box(), '2025-06-30');
    expect(held()).toBe('2025-06-30');
  });

  it('is blank when the rest is cleared, though it was never a whole date', async () => {
    render(<Example />);
    fireEvent(
      box().querySelector('[data-type="day"]')!,
      new InputEvent('beforeinput', {
        data: '3',
        inputType: 'insertText',
        bubbles: true,
        cancelable: true,
      }),
    );
    await screen.findByText(UNFINISHED_DATE);
    await clearDate(box());
    expect(held()).toBe('');
  });
});

describe('a year that can’t be right', () => {
  it('is pointed out and not accepted', async () => {
    render(<Example />);
    await setDate(box(), '0202-06-30');
    expect(screen.getByText('Check the year.')).toBeTruthy();
    expect(dateOk(held()!)).toBe(false);
    // Going back to it doesn't take the message away, which would move the page: only a fix does.
    fireEvent.focus(box().querySelector('[data-type="day"]')!);
    expect(screen.getByText('Check the year.')).toBeTruthy();
    await setDate(box(), '2025-06-30');
    expect(screen.queryByText('Check the year.')).toBeNull();
  });

  it('is one before 1900 or after 2100', () => {
    expect(['1899-12-31', '1900-01-01', '2100-12-31', '2101-01-01'].map(isDate)).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect([isDate(''), dateOk(''), isDate('2025-02-30'), dateOk(UNFINISHED_DATE)]).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });
});

describe('a day the month doesn’t have', () => {
  it('is not accepted while typed, and once moved to the last day says so', async () => {
    render(<Example from="2025-05-31" />);
    // 31 May, then the month typed over: 31 September.
    const month = box().querySelector<HTMLElement>('[data-type="month"]')!;
    act(() => month.focus());
    fireEvent(
      month,
      new InputEvent('beforeinput', {
        data: '9',
        inputType: 'insertText',
        bubbles: true,
        cancelable: true,
      }),
    );
    await screen.findByText(UNFINISHED_DATE);
    act(() => (document.activeElement as HTMLElement).blur());
    await act(async () => {});
    expect(held()).toBe('2025-09-30');
    expect(dateIn(box())).toBe('2025-09-30');
    expect(screen.getByText(/That month has no such day/)).toBeTruthy();
    await setDate(box(), '2025-08-31');
    expect(screen.queryByText(/That month has no such day/)).toBeNull();
  });

  it('still has an unlikely year pointed out', async () => {
    render(<Example />);
    await setDate(box(), '0205-09-31');
    expect(held()).toBe('0205-09-30');
    expect(screen.getByText('Check the year.')).toBeTruthy();
  });
});

describe('a box that opens with something wrong', () => {
  it('says so for a saved year that can’t be right', () => {
    render(<Example from="0202-08-01" />);
    expect(screen.getByText('Check the year.')).toBeTruthy();
  });

  it('is blank, as it looks, for what the box can’t show', async () => {
    for (const from of [UNFINISHED_DATE, '20255-08-01']) {
      const { unmount } = render(<Example from={from} />);
      await act(async () => {});
      expect(dateIn(box())).toBe('');
      expect(held()).toBe('');
      expect(screen.queryByText(/Finish this date|Check the year/)).toBeNull();
      unmount();
    }
  });
});

describe('on an iPhone or iPad, where the parts have another role', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a half cleared date is unfinished there too', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('iPhone');
    render(<Example from="2025-06-30" />);
    const year = box().querySelector<HTMLElement>('[data-type="year"]')!;
    expect(year.getAttribute('role')).toBe('textbox');
    act(() => year.focus());
    for (let i = 0; i < 4; i++) fireEvent.keyDown(year, { key: 'Backspace' });
    await act(async () => {});
    expect(held()).toBe(UNFINISHED_DATE);
  });
});
