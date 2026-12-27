// @vitest-environment jsdom
// The shared form parts (design spec, "Forms and sheets").
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OptionSelect } from './forms';
import { select, selected } from './test-utils'; // also cleanup after each test

const ME = { value: 'me', label: 'Me' };
const SAM = { value: 'sam', label: 'Sam' };

describe('a choice from a list', () => {
  it('reports only what the user chose, not a change when the chosen one leaves the list', async () => {
    const onChange = vi.fn();
    const box = (value: string, options: (typeof ME)[]) => (
      <OptionSelect aria-label="Whose" value={value} onChange={onChange} options={options} />
    );
    const { rerender } = render(box('me', [ME, SAM]));
    await select('Whose', 'Sam');
    expect(onChange.mock.calls).toEqual([['sam']]);
    rerender(box('sam', [ME, SAM]));
    await select('Whose');
    rerender(box('me', [ME]));
    expect(selected('Whose')).toBe('Me');
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
