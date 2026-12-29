'use client';

import { useState } from 'react';
import { api, ApiError } from '@/api/client';
import { errorWords } from '@/lib/words';

/** The only place that makes a clinic copy, and only after a press. */
export function StartButton() {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setWaiting(true);
    setError(null);
    try {
      await api.startSession();
      // A full load, so that the dashboard starts from the new copy and nothing of an old one is left.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/schedule');
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
      setWaiting(false);
    }
  };

  return (
    <div>
      <button type="button" className="button button-main" disabled={waiting} onClick={() => void start()}>
        {waiting ? 'بنجهّز النسخة' : 'افتح نسخة من العيادة'}
      </button>
      <p role="alert" className="mt-8 text-14 text-alarm empty:hidden">
        {error}
      </p>
    </div>
  );
}
