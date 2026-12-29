'use client';

import { useSyncExternalStore } from 'react';

/** Matches the `tablet` breakpoint in globals.css. */
const QUERY = '(max-width: 639px)';

export function useIsPhone(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(QUERY);
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    },
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
