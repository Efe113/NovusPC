import TABLE from '@shared/design-tokens.json';

/**
 * Design Studio application layer (1.1.0).
 *
 * The persisted `settings.design` map is turned into two things on `<html>`:
 *   - `--ds-*` custom properties, which `styles/globals.css` reads as `var(--ds-x, <theme default>)`, and
 *   - `data-*` attributes for the cases CSS cannot express with a variable (which background image,
 *     whether animations exist at all, scrollbar style).
 *
 * A token left at its table default is *removed* instead of written: that is what keeps the dark/light
 * palette in charge until the user actually overrides something, and it means clearing a knob really
 * does clear it. Runs synchronously inside an effect, so a change is on screen in the same frame.
 */

const ROOT = typeof document !== 'undefined' ? document.documentElement : null;

/** Tokens whose attribute is always present, including its default value. */
const ATTR_TOKENS = TABLE.tokens.filter((token) => token.attr);
const BY_ID = new Map(TABLE.tokens.map((token) => [token.id, token]));

/** `settings.design` merged over the table defaults. Unknown stored ids are ignored. */
export function merged(design) {
  const stored = design && typeof design === 'object' ? design : {};
  const out = {};
  for (const token of TABLE.tokens) {
    const value = stored[token.id];
    out[token.id] = value === undefined || value === null ? token.v : value;
  }
  return out;
}

/** CSS custom property text for one token, or '' when it must not be written. */
function cssValue(token, value) {
  if (value === token.v) return '';
  if (token.k === 'bool') return value ? '1' : '0';
  if (token.k === 'range') {
    const n = Number(value);
    if (!Number.isFinite(n)) return '';
    return token.raw ? String(Math.round((n / 100) * 1000) / 1000) : `${n}${token.u ?? ''}`;
  }
  const text = String(value);
  if (!text) return '';
  return token.wrap === 'url' ? `url("${text.replace(/[^\w./:\\?=&%#+-]/g, '')}")` : text;
}

/** Attribute text for one token: booleans carry their `on`/`off` words, selects their value. */
function attrValue(token, value) {
  if (token.k === 'bool') return value ? (token.on ?? 'on') : (token.off ?? 'off');
  return String(value ?? token.v);
}

/** Narrow-window collapse: read by the CSS, decided here, because only JS knows the threshold. */
let narrowAt = 1020;
let narrowOn = true;

function paintNarrow() {
  if (!ROOT) return;
  const narrow = narrowOn && window.innerWidth < narrowAt;
  ROOT.setAttribute('data-narrow', narrow ? '1' : '0');
}

let narrowWatched = false;
function watchNarrow() {
  if (narrowWatched || !ROOT) return;
  narrowWatched = true;
  window.addEventListener('resize', paintNarrow, { passive: true });
}

/**
 * Push the whole design onto `<html>`.
 * @param {object|undefined} design `settings.design`
 * @returns {object} the merged values, so callers can read them without a second pass
 */
export function applyDesign(design) {
  const values = merged(design);
  if (!ROOT) return values;

  for (const token of TABLE.tokens) {
    const value = values[token.id];
    if (token.c) {
      const text = cssValue(token, value);
      if (text) ROOT.style.setProperty(token.c, text);
      else ROOT.style.removeProperty(token.c);
    }
    if (token.attr) ROOT.setAttribute(token.attr, attrValue(token, value));
  }

  narrowAt = Number(values.narrowAt) || 1020;
  narrowOn = values.narrowOn !== false;
  watchNarrow();
  paintNarrow();
  return values;
}

/** Values only the script can use (thresholds, stagger) are kept here rather than in CSS. */
export function designValue(design, id) {
  const token = BY_ID.get(id);
  if (!token) return undefined;
  return merged(design)[id] ?? token.v;
}

/**
 * Sidebar widths (1.1.0). framer-motion animates the number into an inline style, so a CSS
 * `width: … !important` would fight the spring and win — these are read here instead.
 */
export function sidebarWidth(design, collapsed) {
  const token = collapsed ? 'railWidth' : 'sidebarWidth';
  return Number(designValue(design, token)) || (collapsed ? 68 : 252);
}

/** Kill switch for framer-motion: `MotionConfig` reads this instead of the CSS. */
export function motionDisabled(design) {
  return Boolean(designValue(design, 'motionOff'));
}

/** Route swap fade, same source of truth as `html[data-routefade]`. */
export function routeFadeOn(design) {
  return designValue(design, 'routeFade') !== false;
}

/** Per-item entrance delay in seconds; `per`/`cap` are the values the component used before. */
export function staggerDelay(design, index, per = 18, cap = 140) {
  const step = Number(designValue(design, 'staggerStep')) || per;
  return Math.min(index * step, cap) / 1000;
}

/** Where the toasts go: `auto` keeps the browser-route rule from App.jsx. */
export function toastPosition(design, onBrowser) {
  const pick = designValue(design, 'toastPosition');
  if (pick === 'top') return 'top-right';
  if (pick === 'bottom') return 'bottom-right';
  return onBrowser ? 'top-right' : 'bottom-right';
}

export const DESIGN_GROUPS = TABLE.groups;
export const DESIGN_TOKENS = TABLE.tokens;
export const DESIGN_COUNT = TABLE.tokens.length;
export { ATTR_TOKENS };
