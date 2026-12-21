import { useSyncExternalStore } from 'react';
import { api } from './api';

/**
 * Single source of truth for browser fullscreen (0.7.0).
 *
 * The window goes native-fullscreen in the main process (via the tab toolbar button or
 * the F11 menu accelerator), and main forwards `novus:fullscreen {on}` on enter/leave.
 * Both AppShell (to hide the rail + topbar and show the peek button) and BrowserPage (to
 * tighten its padding and flip the toggle icon) need the same value, so it lives here
 * rather than being prop-drilled through the animated route swap.
 *
 * We mirror main rather than own it: `setFullscreen` asks main and takes the reply plus the
 * `novus:fullscreen` push as the authorities, so a native Esc-exit or F11 stays in sync.
 */

let on = false;
let ready = false;
const listeners = new Set();

function publish() {
  for (const notify of listeners) notify();
}

function ensure() {
  if (ready) return;
  ready = true;
  Promise.resolve(api.win.isFullscreen?.())
    .then((res) => {
      const next = Boolean(res?.on);
      if (next !== on) {
        on = next;
        publish();
      }
    })
    .catch(() => {});
  api.win.onFullscreen?.(({ on: next }) => {
    if (Boolean(next) !== on) {
      on = Boolean(next);
      publish();
    }
  });
}

export function isFullscreen() {
  return on;
}

/**
 * Ask main to enter/leave fullscreen.
 *
 * The reply is applied as well as the event: this Electron build flips `isFullScreen()`
 * and the window geometry without ever emitting enter-/leave-fullscreen, so trusting the
 * event round-trip alone would leave the shell drawing its sidebar inside a fullscreen
 * window. Main still pushes the state (from the handler and on every resize), which is
 * what keeps a native Esc or the F11 menu accelerator in sync.
 */
export function requestFullscreen(next) {
  const want = Boolean(next);
  if (want === on) return;
  Promise.resolve(api.win.setFullscreen?.(want))
    .then((res) => {
      const value = Boolean(res?.on);
      if (value !== on) {
        on = value;
        publish();
      }
    })
    .catch(() => {});
}

export function subscribeFullscreen(notify) {
  ensure();
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useFullscreen() {
  const value = useSyncExternalStore(subscribeFullscreen, isFullscreen);
  return [value, requestFullscreen];
}
