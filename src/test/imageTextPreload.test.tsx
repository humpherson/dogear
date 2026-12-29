import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePreloadImageTextDialog } from '../components/quotes/imageTextDialogLoader';

const load = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('../app/preloadablePage', () => ({
  preloadablePage: () => ({ load, Page: () => null }),
}));
afterEach(() => {
  load.mockReset().mockResolvedValue({});
  vi.useRealTimers();
});

it('loads code at idle, tolerates a failure and cancels scheduled work on exit', async () => {
  let idle!: IdleRequestCallback;
  const schedule = vi.fn((callback: IdleRequestCallback) => {
    idle = callback;
    return 9;
  });
  const cancel = vi.fn();
  vi.stubGlobal('requestIdleCallback', schedule);
  vi.stubGlobal('cancelIdleCallback', cancel);
  load.mockRejectedValueOnce(new Error('Offline'));
  const view = renderHook(() => usePreloadImageTextDialog());
  expect(schedule).toHaveBeenCalledWith(expect.any(Function), {
    timeout: 1500,
  });
  expect(load).not.toHaveBeenCalled();
  await act(async () => idle({ didTimeout: false, timeRemaining: () => 50 }));
  expect(load).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(cancel).toHaveBeenCalledWith(9);
});

it('skips idle downloads when Save-Data is enabled', () => {
  const schedule = vi.fn();
  vi.stubGlobal('requestIdleCallback', schedule);
  vi.stubGlobal('navigator', { connection: { saveData: true } });
  renderHook(() => usePreloadImageTextDialog());
  expect(schedule).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

it('uses a 750 ms fallback and cancels it when the editor unmounts', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestIdleCallback', undefined);
  const first = renderHook(() => usePreloadImageTextDialog());
  first.unmount();
  await vi.advanceTimersByTimeAsync(750);
  expect(load).not.toHaveBeenCalled();
  renderHook(() => usePreloadImageTextDialog());
  await vi.advanceTimersByTimeAsync(749);
  expect(load).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(load).toHaveBeenCalledTimes(1);
});
