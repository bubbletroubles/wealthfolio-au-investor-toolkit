// A link inside a sentence, no taller than its text.
import { Button } from '@wealthfolio/ui';
import type { ReactNode } from 'react';

/**
 * Wealthfolio's buttons are at least 44px tall for a finger, and in any window under 1024px. In a
 * paragraph that pushes the line it is on away from the others, so here it is taken off. Its text is
 * the paragraph's size.
 */
export const TextLink = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <Button
    variant="link"
    size="xs"
    className="h-auto p-0"
    style={{ minHeight: 0, fontSize: 'inherit' }}
    onClick={onClick}
  >
    {children}
  </Button>
);
