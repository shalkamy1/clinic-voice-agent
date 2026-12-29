'use client';

import { useState } from 'react';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A copy of saved data that can be edited. When the saved data changes, the draft follows it unless
 * someone is in the middle of editing.
 */
export function useDraft<T>(saved: T) {
  const [state, setState] = useState({ saved, draft: saved, settled: false });
  const dirty = !state.settled && !same(state.draft, state.saved);
  if (!same(state.saved, saved)) {
    setState({ saved, draft: dirty ? state.draft : saved, settled: false });
  }
  return {
    draft: state.draft,
    dirty,
    setDraft: (change: (draft: T) => T) =>
      setState((old) => ({ ...old, draft: change(old.draft), settled: false })),
    reset: () => setState((old) => ({ ...old, draft: old.saved, settled: false })),
    /** The draft was saved. The API may tidy it, so its version replaces the draft when it arrives. */
    settle: () => setState((old) => ({ ...old, settled: true })),
  };
}
