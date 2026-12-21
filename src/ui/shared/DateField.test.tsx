// @vitest-environment jsdom
// The date box every screen uses (design spec, "Dates").
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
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
