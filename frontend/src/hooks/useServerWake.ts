import { useSyncExternalStore } from 'react';
import { getWakeState, subscribeWake, type WakeState } from '@/lib/serverWake';

/** Whether the API is slow right now because it is waking up or syncing data. */
export function useServerWake(): WakeState {
  return useSyncExternalStore(subscribeWake, getWakeState, getWakeState);
}
