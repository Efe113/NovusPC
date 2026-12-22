'use strict';

/**
 * Fullscreen geometry memory (1.1.0).
 *
 * Leaving fullscreen on this Electron build gives nothing back: `setFullScreen(false)` clears the
 * state flag, but the window keeps the display-sized rectangle it was stretched to. Combined with
 * tab switching — where the shell re-measures the native view against whatever the window is now —
 * the reported symptom was a window that stayed huge after F11.
 *
 * So the rectangle is remembered *before* it is lost and reapplied on the way out. It cannot be
 * captured at the moment fullscreen is requested only, because the native Esc key and the F11 menu
 * accelerator bypass every request path; instead the last known normal geometry is tracked
 * continuously, and the fullscreen state itself is read from the window on each event because this
 * build flips `isFullScreen()` without emitting 'enter-fullscreen'/'leave-fullscreen'.
 *
 * `maximized` is part of the memory: a maximised window has to come back maximised, not as the raw
 * bounds `setFullScreen` leaves behind.
 */

/** Last rectangle the window had while it was in its normal state. */
let remembered = null;
/** Which fullscreen state the memory above was taken from. */
let lastOn = null;
/** Guard so the geometry events of a restore cannot re-enter the restore. */
let applying = false;

const alive = (win) => Boolean(win) && !win.isDestroyed?.();

/** True while the window is logically fullscreen, either by our tracking or by its own flag. */
function isOn(win) {
  return Boolean(win?.isFullScreen?.()) || lastOn === true;
}

/**
 * Take the rectangle to come back to. Refused while fullscreen, because the window is sitting on
 * the display bounds there and storing that would defeat the whole point.
 * @returns {object|null} the remembered rectangle
 */
function remember(win, { force = false } = {}) {
  if (!alive(win)) return null;
  if (win.isFullScreen() || (applying && !force)) return remembered;
  if (isOn(win) && !force) return remembered;
  const box = win.getBounds();
  remembered = { x: box.x, y: box.y, width: box.width, height: box.height, maximized: win.isMaximized() };
  return remembered;
}

/** Put the remembered rectangle back. Returns whether anything actually had to move. */
function restore(win) {
  if (!alive(win) || !remembered || win.isFullScreen()) return { applied: false, remembered };
  const box = win.getBounds();
  const want = remembered;
  applying = true;
  let applied = false;
  try {
    if (want.maximized) {
      if (!win.isMaximized()) { win.unmaximize(); win.maximize(); applied = true; }
    } else {
      if (win.isMaximized()) { win.unmaximize(); applied = true; }
      const same = ['x', 'y', 'width', 'height'].every((key) => Math.abs(box[key] - want[key]) <= 1);
      if (!same) { win.setBounds({ x: want.x, y: want.y, width: want.width, height: want.height }); applied = true; }
    }
  } finally {
    applying = false;
  }
  return { applied, remembered: { ...want } };
}

/**
 * The single entry point every window event funnels through: keeps the normal rectangle while the
 * window is free, and restores it on the transition out of fullscreen.
 * @returns {{on: boolean, changed: boolean, applied: boolean, remembered: object|null}}
 */
function note(win, { force = false } = {}) {
  if (!alive(win)) return { on: false, changed: false, applied: false, remembered };
  const on = Boolean(win.isFullScreen());
  const changed = on !== lastOn;
  if (on) {
    if (changed || force) lastOn = true;
    return { on: true, changed, applied: false, remembered };
  }
  const exit = lastOn === true;
  lastOn = false;
  const result = (exit || force) ? restore(win) : { applied: false, remembered };
  if (!exit && !applying) remember(win);
  return { on: false, changed, applied: result.applied, remembered };
}

/** Request fullscreen the tracked way, so the geometry memory always knows about the transition. */
function setFullScreen(win, on) {
  if (!alive(win)) return { error: 'pencere yok' };
  if (on && !win.isFullScreen()) remember(win, { force: true });
  win.setFullScreen(Boolean(on));
  note(win, { force: true });
  return { on: Boolean(win.isFullScreen()), remembered: remembered ? { ...remembered } : null };
}

/** Test/diagnostic view of the memory. */
function state() {
  return { remembered: remembered ? { ...remembered } : null, lastOn, applying };
}

/** Forget everything (used by the self test to start from a clean slate). */
function reset() {
  remembered = null;
  lastOn = null;
  applying = false;
}

module.exports = { remember, restore, note, setFullScreen, state, reset };
