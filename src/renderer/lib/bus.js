/**
 * Tiny app-wide event bus for cross-page intents that would otherwise need
 * prop drilling (top bar "add link" → the hub page owns that dialog).
 */

const target = new EventTarget();

export function emit(name, detail = null) {
  target.dispatchEvent(new CustomEvent(name, { detail }));
}

/** @returns {() => void} unsubscribe */
export function listen(name, handler) {
  const wrapped = (event) => handler(event.detail);
  target.addEventListener(name, wrapped);
  return () => target.removeEventListener(name, wrapped);
}

export const EVENTS = {
  addLink: 'novus:add-link',
  editLink: 'novus:edit-link',
  palette: 'novus:palette',
  refreshAll: 'novus:refresh-all',
};
