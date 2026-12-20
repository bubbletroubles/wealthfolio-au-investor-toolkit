// @vitest-environment jsdom
// The statement form follows the fund's own statement (design spec, "AMMA statements").
// Made-up figures in each fund's layout (CLAUDE.md, "Data privacy").
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { STATEMENT_LABELS } from '../../engine';
import { renderApp } from '../shared/test-utils';
import { parseSum, sumOk } from './statement-form';
import { ALL_FIELDS, fieldsOf, layoutFor } from './statement-layouts';

const issuedBy = (id: string) =>
  fireEvent.change(screen.getByLabelText(/^Issued by/), { target: { value: id } });
const box = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(box(label), { target: { value } });
/** The boxes in page order, by the label in front of each. */
const codes = () =>
  [...document.querySelectorAll('label[for^="au-st-"] .font-mono')].map((e) => e.textContent);

describe('the layouts', () => {
  it.each(['ishares', 'betashares', 'vanguard', 'other'])('%s has each box once', (issuer) => {
    const fields = fieldsOf(layoutFor(issuer));
    expect(new Set(fields).size).toBe(fields.length);
  });

  it('the general layout has every box, and is used for a fund with none of its own', () => {
    expect(layoutFor('')).toBe(layoutFor('vaneck'));
    const all = ALL_FIELDS.map((l) => l.field);
    for (const label of STATEMENT_LABELS) expect(all).toContain(label);
    for (const issuer of ['ishares', 'betashares', 'vanguard'])
      for (const f of fieldsOf(layoutFor(issuer))) expect(all).toContain(f);
  });
});

describe('choosing who issued the statement', () => {
  it('puts the boxes in the order and wording of that fund’s statement', async () => {
    await renderApp();
    issuedBy('betashares');
    expect(codes()).toEqual('13U 13C 13Q 13R 13A 18A 18H 19K 20E 20M 20F 20O'.split(' '));
    expect(box(/^Gross cash distribution/)).toBeTruthy();
    expect(screen.queryByLabelText(/Cash Distribution column/)).toBeNull();
    expect(screen.queryByLabelText(/Attribution column/)).toBeNull();
    expect(screen.getByText(/“Other non-attributable amounts” and the total/)).toBeTruthy();
    issuedBy('ishares');
    expect(codes()).toEqual('13U 13C 13Q 13R 13A 18A 18H 20E 20M 20O 20F'.split(' '));
    expect(box(/^Gross amount - Cash Distribution column/)).toBeTruthy();
    issuedBy('vanguard');
    // Not on every Vanguard statement, but some funds may have it.
    expect(box(/^20F.*\(if shown\)/)).toBeTruthy();
  });

  it('a Betashares statement with an NZ franking credit can be fully checked', async () => {
    await renderApp();
    issuedBy('betashares');
    for (const [label, value] of [
      [/^13U/, '10'],
      [/^13C/, '5'],
      [/^13Q/, '2'],
      [/^18A/, '2'],
      [/^18H/, '4'],
      [/^20E/, '3'],
      [/^20F/, '1'],
      [/^20O/, '1'],
      [/^Capital gains - Discounted method/, '4'],
      [/^Gross cash distribution/, '12'],
      [/^Net cash distribution/, '12'],
      [/shortfall/, '7'],
    ] as const)
      type(label, value);
    // The only thing left is a figure Betashares prints, not an attribution total it doesn't.
    expect(screen.getByRole('button', { name: /^20F against/ }).textContent).toMatch(
      /: enter the total foreign income\.$/,
    );
    expect(screen.queryByText(/attribution total/i)).toBeNull();
    type(/^Total foreign income/, '4');
    expect(screen.getByText('✓ The figures add up')).toBeTruthy();
    expect(screen.queryByText('Not checked')).toBeNull();
    // Only the payments are off: no box is red, so none is pointed to.
    fireEvent.click(screen.getByRole('checkbox', { name: /Paid 2025-10-15/ }));
    expect(screen.getByText('Some figures don’t add up')).toBeTruthy();
    expect(screen.queryByText(/marked in red/)).toBeNull();
  });

  it('never loses or hides a figure the new layout has no box for', async () => {
    await renderApp();
    issuedBy('betashares');
    type(/^13U/, '5');
    type(/^19K/, '7');
    expect(screen.queryByText('Other figures entered')).toBeNull();
    issuedBy('vanguard');
    expect(screen.getByText('Other figures entered')).toBeTruthy();
    expect(box(/^19K/).value).toBe('7');
    expect(box(/^13U/).value).toBe('5');
    // Clearing it doesn't take the box away while it is being retyped.
    type(/^19K/, '');
    type(/^19K/, '8');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText('Other figures entered');
    // Remembered for the holding.
    expect((screen.getByLabelText(/^Issued by/) as HTMLSelectElement).value).toBe('vanguard');
    expect(box(/^19K/).value).toBe('8');
  });
});

describe('adding lines up in a box', () => {
  it('joins amounts with +, shows the total and saves it', async () => {
    await renderApp();
    type(/^Discounted capital gains/, '1.50 + 2.25');
    expect(screen.getByText('$3.75').closest('p')!.textContent).toBe('= $3.75');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText(/annual tax statement · year ended 30 June 2026/);
    expect(box(/^Discounted capital gains/).value).toBe('3.75');
  });

  it('accepts only amounts of zero or more, ignoring a + with nothing after it yet', () => {
    expect([parseSum('0.1 + 0.2'), parseSum('$1,000 + 5'), parseSum('1.50 +')]).toEqual([
      0.3, 1005, 1.5,
    ]);
    expect(parseSum('')).toBeUndefined();
    for (const ok of ['', '5', '1.50 +', '1+2+3']) expect(sumOk(ok)).toBe(true);
    for (const bad of ['-5', '1 + -2', '+ 2', '1 ++ 2', '1 + x', '+'])
      expect(sumOk(bad)).toBe(false);
  });
});
