// When a screen counts as a phone (design spec, "Narrow screens"): under 768px, Wealthfolio's
// own breakpoint. Every phone layout asks this one hook, so they all switch at the same width.
import { useIsMobile } from '@wealthfolio/ui';

export const useNarrow = useIsMobile;
