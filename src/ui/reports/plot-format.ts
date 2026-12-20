// What the Performance chart's views share: amounts, dates and the plot's height.
import type { CSSProperties } from 'react';

export const AUD = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export const dateText = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', ...options });

// About half the window's height. Inline, since the host's stylesheet has no class for it.
export const PLOT_HEIGHT: CSSProperties = { height: 'clamp(17.5rem, 48vh, 34rem)' };
