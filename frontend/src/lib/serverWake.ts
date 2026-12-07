// What a slow API wait is about, so every page can say so.
//
// The API runs on a free Render instance that sleeps when idle; the first
// request after that waits ~30–60 s for it to start, and the first analysis
// of the day then syncs market data. When a request has been in flight for
// SLOW_AFTER_MS, /health is asked: a quick answer means the server is up and
// busy with data ("syncing"), a slow one or an error means it is starting
// ("waking"). The phase ends when no API request is left in flight.

export type WakePhase = 'idle' | 'waking' | 'syncing' | 'done';

export interface WakeState {
  phase: WakePhase;
  /** When the slow wait started (ms, Date.now()); null when idle. */
  startedAt: number | null;
  /** When ``phase`` was entered (ms). */
  phaseAt: number;
}

export const SLOW_AFTER_MS = 2000;
/** /health answering within this long means the server was already up. */
const AWAKE_WITHIN_MS = 1500;
const RETRY_HEALTH_MS = 3000;
/** How long "ready" stays before the indicator goes away. */
const DONE_FOR_MS = 1200;

type Listener = () => void;

const inFlight = new Map<number, number>();
const listeners = new Set<Listener>();
let nextId = 0;
let state: WakeState = { phase: 'idle', startedAt: null, phaseAt: 0 };
let slowTimer: ReturnType<typeof setTimeout> | undefined;
let doneTimer: ReturnType<typeof setTimeout> | undefined;
let probing = false;
let healthUrl = '';

/** The API's base URL (``…/api``); /health lives at its origin. */
export function configureHealthUrl(apiBaseUrl: string) {
  healthUrl = new URL('/health', apiBaseUrl).toString();
}

function setState(next: Partial<WakeState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function setPhase(phase: WakePhase) {
  if (state.phase !== phase) setState({ phase, phaseAt: Date.now() });
}

export const getWakeState = () => state;

export function subscribeWake(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Call when an API request starts; returns the id for ``requestEnded``. */
export function requestStarted(): number {
  const id = nextId++;
  inFlight.set(id, Date.now());
  if (state.phase === 'done') {
    clearTimeout(doneTimer);
    setState({ phase: 'idle', startedAt: null, phaseAt: Date.now() });
  }
  if (state.phase === 'idle' && slowTimer === undefined) {
    slowTimer = setTimeout(onSlow, SLOW_AFTER_MS);
  }
  return id;
}

export function requestEnded(id: number) {
  inFlight.delete(id);
  if (inFlight.size > 0) return;
  clearTimeout(slowTimer);
  slowTimer = undefined;
  if (state.phase === 'waking' || state.phase === 'syncing') {
    setPhase('done');
    doneTimer = setTimeout(() => setState({ phase: 'idle', startedAt: null, phaseAt: Date.now() }), DONE_FOR_MS);
  }
}

function onSlow() {
  slowTimer = undefined;
  if (inFlight.size === 0) return;
  setState({ startedAt: Math.min(...inFlight.values()) });
  void probe();
}

async function probe() {
  if (probing || !healthUrl) return;
  probing = true;
  try {
    while (inFlight.size > 0) {
      const quick = setTimeout(() => {
        if (inFlight.size > 0) setPhase('waking');
      }, AWAKE_WITHIN_MS);
      try {
        const response = await fetch(healthUrl, { cache: 'no-store' });
        clearTimeout(quick);
        // Render answers 502/503 while the instance is still starting.
        if (response.ok) {
          if (inFlight.size > 0) setPhase('syncing');
          return;
        }
      } catch {
        clearTimeout(quick);
      }
      if (inFlight.size > 0) setPhase('waking');
      await new Promise((resolve) => setTimeout(resolve, RETRY_HEALTH_MS));
    }
  } finally {
    probing = false;
  }
}

/** For tests: forget everything. */
export function resetWake() {
  inFlight.clear();
  clearTimeout(slowTimer);
  clearTimeout(doneTimer);
  slowTimer = undefined;
  probing = false;
  state = { phase: 'idle', startedAt: null, phaseAt: 0 };
}

// Render does not report how far a start-up has got, so progress is an
// estimate from elapsed time: it eases towards (never reaches) the end
// and jumps to 100% when the data arrives.
const WAKE_TAU_S = 28; // ≈ 73% at 47 s, a typical cold start
const WAKE_CEILING = 0.9;
const SYNC_TAU_S = 6;
const SYNC_CEILING = 0.96;

/**
 * Estimated progress (0–1) at ``now``. ``syncFrom`` is the progress shown
 * when the syncing phase began (so the bar never moves backwards).
 */
export function estimateProgress(state: WakeState, now: number, syncFrom: number): number {
  if (state.phase === 'done') return 1;
  if (state.startedAt === null) return 0;
  if (state.phase === 'waking') {
    const t = (now - state.startedAt) / 1000;
    return WAKE_CEILING * (1 - Math.exp(-t / WAKE_TAU_S));
  }
  if (state.phase === 'syncing') {
    const t = (now - state.phaseAt) / 1000;
    return syncFrom + (SYNC_CEILING - syncFrom) * (1 - Math.exp(-t / SYNC_TAU_S));
  }
  return 0;
}
