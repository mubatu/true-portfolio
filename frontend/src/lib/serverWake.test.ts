import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SLOW_AFTER_MS,
  configureHealthUrl,
  estimateProgress,
  getWakeState,
  requestEnded,
  requestStarted,
  resetWake,
} from './serverWake';

/** A fetch whose answers the test hands out one by one. */
function controlledFetch() {
  const pending: { resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
  const fetchMock = vi.fn(
    () => new Promise<Response>((resolve, reject) => pending.push({ resolve, reject }))
  );
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, pending };
}

const ok = () => new Response('{"status":"healthy"}', { status: 200 });

describe('server wake tracker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetWake();
    configureHealthUrl('https://api.example.test/api');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stays idle for a quick request and never asks /health', async () => {
    const { fetchMock } = controlledFetch();
    const id = requestStarted();
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 100);
    requestEnded(id);
    await vi.advanceTimersByTimeAsync(5000);
    expect(getWakeState().phase).toBe('idle');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports syncing when the server answers /health at once', async () => {
    const { fetchMock, pending } = controlledFetch();
    const id = requestStarted();
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS);
    expect(fetchMock).toHaveBeenCalledWith('https://api.example.test/health', { cache: 'no-store' });
    pending[0].resolve(ok());
    await vi.advanceTimersByTimeAsync(0);
    expect(getWakeState().phase).toBe('syncing');
    expect(getWakeState().startedAt).not.toBeNull();

    requestEnded(id);
    expect(getWakeState().phase).toBe('done');
    await vi.advanceTimersByTimeAsync(1500);
    expect(getWakeState().phase).toBe('idle');
  });

  it('reports waking while /health is slow, then syncing', async () => {
    const { pending } = controlledFetch();
    const id = requestStarted();
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS + 1600);
    expect(getWakeState().phase).toBe('waking');
    pending[0].resolve(ok());
    await vi.advanceTimersByTimeAsync(0);
    expect(getWakeState().phase).toBe('syncing');
    requestEnded(id);
  });

  it('keeps asking while the server is starting (errors, 502)', async () => {
    const { fetchMock, pending } = controlledFetch();
    const id = requestStarted();
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS);
    pending[0].reject(new TypeError('Failed to fetch'));
    await vi.advanceTimersByTimeAsync(0);
    expect(getWakeState().phase).toBe('waking');

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    pending[1].resolve(new Response('', { status: 502 }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    pending[2].resolve(ok());
    await vi.advanceTimersByTimeAsync(0);
    expect(getWakeState().phase).toBe('syncing');
    requestEnded(id);
  });

  it('ends only when the last request ends', async () => {
    const { pending } = controlledFetch();
    const a = requestStarted();
    const b = requestStarted();
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS);
    pending[0].resolve(ok());
    await vi.advanceTimersByTimeAsync(0);
    requestEnded(a);
    expect(getWakeState().phase).toBe('syncing');
    requestEnded(b);
    expect(getWakeState().phase).toBe('done');
  });
});

describe('estimateProgress', () => {
  const start = 1_000_000;

  it('eases while waking and never claims to be finished', () => {
    const waking = { phase: 'waking' as const, startedAt: start, phaseAt: start };
    const at = (s: number) => estimateProgress(waking, start + s * 1000, 0);
    expect(at(0)).toBe(0);
    expect(at(47)).toBeGreaterThan(0.65);
    expect(at(47)).toBeLessThan(0.8);
    expect(at(600)).toBeLessThan(0.91);
  });

  it('continues from where waking stopped while syncing', () => {
    const syncing = { phase: 'syncing' as const, startedAt: start, phaseAt: start + 40_000 };
    expect(estimateProgress(syncing, start + 40_000, 0.7)).toBeCloseTo(0.7);
    expect(estimateProgress(syncing, start + 46_000, 0.7)).toBeGreaterThan(0.8);
    expect(estimateProgress(syncing, start + 400_000, 0.7)).toBeLessThan(0.97);
  });

  it('is complete when done', () => {
    expect(estimateProgress({ phase: 'done', startedAt: start, phaseAt: start }, start, 0)).toBe(1);
  });
});
