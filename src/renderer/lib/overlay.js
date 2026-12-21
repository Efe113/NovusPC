import { useEffect, useSyncExternalStore } from 'react';

/**
 * Why this exists: the embedded pages are native `WebContentsView`s — child windows of
 * the BrowserWindow. On Windows a child window always composites *above* the parent's
 * own web contents, so no amount of `z-index` can lift a DOM popup over them. Every
 * Radix popup (select list, dialog, command palette) that reaches into the tab
 * rectangle gets swallowed by the page and the menu looks truncated or missing.
 *
 * Browsers solve it the same way: the page steps aside while a menu is up. Here that
 * means detaching the native view for as long as any overlay is mounted. The count (not
 * a boolean) matters because a select can be opened inside a dialog, and because two
 * overlays closing in either order must not show the page too early.
 */

let count = 0;
const listeners = new Set();
/** Per-source tally so a registration that never releases shows up in the readout. */
const tally = new Map();

function publish() {
  // Cheap external readout (devtools + self test) so a leaked registration is visible
  // without shipping a test-only global into the app.
  if (typeof document === 'undefined') return;
  const open = [...tally.entries()].filter(([, size]) => size > 0).map(([key, size]) => `${key}:${size}`);
  document.documentElement.dataset.overlays = [String(count), ...open].join(' ');
}

function shift(delta, id) {
  count += delta;
  tally.set(id, (tally.get(id) ?? 0) + delta);
  publish();
  for (const notify of listeners) notify();
}

export function overlayCount() {
  return count;
}

export function overlayTally() {
  return Object.fromEntries(tally);
}

export function subscribeOverlay(notify) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

/**
 * Register for as long as the overlay is *up*. For dialogs and hand-written dropdowns
 * that is the same as the component being mounted, because Radix removes the portal
 * content on close. `Select` is the exception: its content children stay mounted while
 * closed (rendered into a hidden DocumentFragment so the trigger can show the selected
 * label), so those have to pass their open state instead of relying on unmount.
 *
 * Tooltips deliberately do not register: hiding the page on every hover would be worse
 * than a tooltip that occasionally clips at the tab edge.
 *
 * `id` names the source purely for the readout above — keep it stable per component.
 */
export function useOverlay(active, id = 'overlay') {
  useEffect(() => {
    if (!active) return undefined;
    shift(1, id);
    return () => shift(-1, id);
  }, [active, id]);
}

/** Renders nothing — for overlays whose markup is written inline in the portal. */
export function OverlayAnchor({ id = 'overlay' }) {
  useOverlay(true, id);
  return null;
}

/** Live count, for the shell that owns the native view's visibility. */
export function useOverlayCount() {
  return useSyncExternalStore(subscribeOverlay, overlayCount);
}
