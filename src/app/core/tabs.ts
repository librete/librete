import { InjectionToken } from '@angular/core';

/** Runs `task` while no other tab of this app runs a task under the same name. */
export type TabLock = <T>(name: string, task: () => Promise<T>) => Promise<T>;

export const TAB_LOCK = new InjectionToken<TabLock>('TAB_LOCK', {
  providedIn: 'root',
  factory: () => (name, task) =>
    typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request(name, task)
      : task(),
});

/** Messages between tabs of this app (BroadcastChannel; a no-op where unsupported). */
export interface TabChannel {
  post(message: string): void;
  listen(handler: (message: string) => void): void;
}

export const TAB_CHANNEL = new InjectionToken<TabChannel>('TAB_CHANNEL', {
  providedIn: 'root',
  factory: () => {
    if (typeof BroadcastChannel === 'undefined') {
      return { post: () => undefined, listen: () => undefined };
    }
    const channel = new BroadcastChannel('librete');
    return {
      post: (message) => channel.postMessage(message),
      listen: (handler) => channel.addEventListener('message', (event) => handler(event.data)),
    };
  },
});

/** The name of the lock held while sending queued changes or syncing. */
export const SYNC_LOCK = 'librete-sync';
