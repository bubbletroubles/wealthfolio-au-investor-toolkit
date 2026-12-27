// Scrolling to something without scrollIntoView, which also scrolls Wealthfolio's overflow-hidden
// layout boxes: with no scrollbar to put them back, they stay shifted and leave a blank screen.

/** How far to move so that start-end is within from-to, showing the start of one that is longer. */
export function nudge(start: number, end: number, from: number, to: number): number {
  if (start < from) return start - from;
  return end > to ? Math.min(end - to, start - from) : 0;
}

const scrolls = (el: Element, axis: 'overflowX' | 'overflowY') =>
  ['auto', 'scroll'].includes(getComputedStyle(el)[axis]);

/**
 * Scroll down or up just enough to show it, its scroll margins included: the boxes in the add-on
 * that scroll (a long table), then Wealthfolio's page, and nothing outside that.
 */
export function showInPage(el: HTMLElement) {
  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(el);
  const [before, after] = [parseFloat(scrollMarginTop) || 0, parseFloat(scrollMarginBottom) || 0];
  const by = (top: number, bottom: number) => {
    const r = el.getBoundingClientRect();
    return nudge(r.top - before, r.bottom + after, top, bottom);
  };
  const page = el.closest('[data-page-scroll-container]');
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p === page || (scrolls(p, 'overflowY') && p.scrollHeight > p.clientHeight)) {
      const box = p.getBoundingClientRect();
      const heading = parseFloat(getComputedStyle(p).scrollPaddingTop) || 0;
      p.scrollTop += by(box.top + heading, box.top + p.clientHeight);
    }
    if (p === page) return;
  }
  const move = by(0, window.innerHeight);
  if (move !== 0) window.scrollBy(0, move);
}

/** Scroll a row sideways just enough to show something in it. */
export function showInRow(row: HTMLElement, el: Element) {
  const [box, r] = [row.getBoundingClientRect(), el.getBoundingClientRect()];
  row.scrollLeft += nudge(r.left, r.right, box.left, box.left + row.clientWidth);
}
