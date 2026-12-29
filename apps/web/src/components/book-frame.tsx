'use client';

import { type ReactNode, useLayoutEffect, useRef } from 'react';

const follow = (from: HTMLElement, to: HTMLElement | null) => {
  if (to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
};

/**
 * The names above the lines of the book. With more doctors than fit side by side (`wide`), both
 * scroll sideways inside the frame. They are two scrolling boxes that move together: in one box, the
 * names could not stay at the top of the page. Only the names show a scroll bar, because the end of
 * the lines is far down.
 */
export function BookFrame({ wide, names, children }: { wide: boolean; names: ReactNode; children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);
  // The names stay on the screen, so what the browser scrolls to must stop below them. Their height
  // depends on the longest name and on the width.
  useLayoutEffect(() => {
    const names = top.current;
    if (!names) return;
    const page = document.documentElement.style;
    const keepClear = () => {
      page.scrollPaddingBlockStart = `${names.getBoundingClientRect().height}px`;
    };
    keepClear();
    const watch = new ResizeObserver(keepClear);
    watch.observe(names);
    return () => {
      watch.disconnect();
      page.scrollPaddingBlockStart = '';
    };
  }, []);
  return (
    <div className="box overflow-clip">
      <div
        ref={top}
        onScroll={(event) => follow(event.currentTarget, lines.current)}
        className={`sticky top-0 z-30 border-b border-line bg-sheet ${wide ? 'overflow-x-auto' : ''}`}
        {...(wide && { tabIndex: 0, role: 'group', 'aria-label': 'أسماء الدكاترة' })}
      >
        {names}
      </div>
      <div
        ref={lines}
        onScroll={(event) => follow(event.currentTarget, top.current)}
        // `relative` keeps the words for screen readers inside this box, or they would widen the page.
        className={wide ? 'relative scroll-ps-[var(--spacing-times)] overflow-x-auto [scrollbar-width:none]' : undefined}
      >
        {children}
      </div>
    </div>
  );
}
