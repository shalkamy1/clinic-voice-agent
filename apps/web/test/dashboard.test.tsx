// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { Session } from '@/api/types';
import { DashboardProvider, useDashboard, useData } from '@/components/dashboard';
import * as sound from '@/lib/sound';
import { useDraft } from '@/lib/use-draft';

const session: Session = {
  clinicId: 'c', role: 'manager', clinicNameAr: '', clinicNameEn: '',
  now: '2026-12-28T12:00:00+02:00', expiresAt: '2026-12-29T12:00:00+02:00',
};
const updates = (revision: number, ...openEmergencies: string[]) => ({ revision, newCallbacks: 0, openEmergencies });
const load = vi.fn<() => Promise<string>>();

function Probe() {
  const { stale, now } = useDashboard();
  const { data, error } = useData('probe', load);
  return <p>{[data ?? 'nothing', error?.code ?? 'fine', stale ? 'stale' : 'fresh', now.time].join(' ')}</p>;
}
const show = async () => {
  render(<DashboardProvider fallback={(phase) => <p>{phase}</p>}><Probe /></DashboardProvider>);
  await wait(0);
};
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const text = () => screen.getByText(/./).textContent;

let hidden = false;
beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(api, 'session').mockResolvedValue(session);
  vi.spyOn(api, 'updates').mockResolvedValue(updates(1));
  vi.spyOn(sound, 'chime').mockImplementation(() => {});
  load.mockReset().mockResolvedValue('one');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('loads again only when the revision changes', async () => {
  await show();
  expect(text()).toBe('one fine fresh 12:00');
  await wait(6000);
  expect(load).toHaveBeenCalledTimes(1);
  load.mockResolvedValue('two');
  vi.mocked(api.updates).mockResolvedValue(updates(2));
  await wait(3000);
  expect(text()).toContain('two');
});

test('keeps the old data and says so when the API does not answer, then recovers', async () => {
  await show();
  vi.mocked(api.updates).mockRejectedValue(new ApiError('network'));
  await wait(3000);
  expect(text()).toContain('one fine stale');
  vi.mocked(api.updates).mockResolvedValue(updates(1));
  await wait(3000);
  expect(text()).toContain('one fine fresh');
});

test('a check that is never answered counts as failed, and the next one starts at once', async () => {
  await show();
  vi.mocked(api.updates).mockRestore();
  // Takes the request and stays silent, until the caller gives up.
  const silent = vi.fn((_url: string, { signal }: RequestInit) =>
    new Promise<Response>((_, reject) => signal!.addEventListener('abort', () => reject(new Error('given up')))));
  vi.stubGlobal('fetch', silent);
  await wait(3000);
  expect(text()).toContain('one fine fresh');
  await wait(5000);
  expect(text()).toContain('one fine stale');
  await wait(1);
  expect(silent).toHaveBeenCalledTimes(2);
  vi.stubGlobal('fetch', async () => Response.json(updates(1, 'a')));
  await wait(5010);
  expect(text()).toContain('one fine fresh');
  expect(sound.chime).toHaveBeenCalledTimes(1);
});

test('a failed reload is tried again, and keeps what was there', async () => {
  await show();
  load.mockRejectedValue(new ApiError('internal_error'));
  vi.mocked(api.updates).mockResolvedValue(updates(2));
  await wait(3000);
  expect(text()).toContain('one fine stale');
  load.mockResolvedValue('two');
  await wait(3000);
  expect(text()).toContain('two fine fresh');
});

test.each(['not_found', 'validation_failed'] as const)('%s is an answer, not a lost connection', async (code) => {
  load.mockRejectedValue(new ApiError(code));
  await show();
  await wait(9000);
  expect(text()).toContain(`nothing ${code} fresh`);
  expect(load).toHaveBeenCalledTimes(1);
});

test('asks nothing while the page is hidden, and at once when it is shown', async () => {
  await show();
  hidden = true;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await wait(30_000);
  expect(api.updates).toHaveBeenCalledTimes(1);
  hidden = false;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await wait(0);
  expect(api.updates).toHaveBeenCalledTimes(2);
});

test('each open emergency sounds once', async () => {
  await show();
  expect(sound.chime).not.toHaveBeenCalled();
  vi.mocked(api.updates).mockResolvedValue(updates(2, 'a'));
  await wait(9000);
  expect(sound.chime).toHaveBeenCalledTimes(1);
  vi.mocked(api.updates).mockResolvedValue(updates(3, 'a', 'b'));
  await wait(3000);
  expect(sound.chime).toHaveBeenCalledTimes(2);
});

test('an ended copy closes the dashboard and stops asking', async () => {
  await show();
  vi.mocked(api.updates).mockRejectedValue(new ApiError('session_expired'));
  await wait(3000);
  expect(text()).toBe('none');
  await wait(30_000);
  expect(api.updates).toHaveBeenCalledTimes(2);
});

test('a draft follows saved data until someone edits it', () => {
  const { result, rerender } = renderHook(({ saved }) => useDraft(saved), { initialProps: { saved: { name: 'a' } } });
  rerender({ saved: { name: 'b' } });
  expect(result.current).toMatchObject({ draft: { name: 'b' }, dirty: false });
  act(() => result.current.setDraft(() => ({ name: 'mine ' })));
  rerender({ saved: { name: 'c' } });
  expect(result.current).toMatchObject({ draft: { name: 'mine ' }, dirty: true });
  act(() => result.current.settle());
  rerender({ saved: { name: 'mine' } });
  expect(result.current).toMatchObject({ draft: { name: 'mine' }, dirty: false });
});
