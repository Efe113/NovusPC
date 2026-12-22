'use strict';

/**
 * Design Studio validation (1.1.0).
 *
 * The token table (`src/shared/design-tokens.json`) is the only description of what a design value
 * may be: the settings page generates its controls from it, `src/renderer/lib/design.js` turns it into
 * CSS, and this module is the gate that keeps a hand-edited `novus-data.json` — or an imported backup —
 * from putting arbitrary text into a style property. Everything here is synchronous, pure and safe to
 * call on every settings write.
 *
 * A value equal to the table default is dropped rather than stored, so an untouched studio leaves a
 * small document and the theme keeps its own palette.
 */

const TOKENS = require('../shared/design-tokens.json');

const BY_ID = new Map(TOKENS.tokens.map((token) => [token.id, token]));

/** `#rgb`, `#rrggbb`, `#rrggbbaa` and the functional forms, with no way to close a declaration. */
const COLOR_OK = /^(#[0-9a-f]{3,8}|rgba?\([^()]*\)|hsla?\([^()]*\)|oklch?\([^()]*\)|[a-z]{3,20})$/i;
/**
 * Font stacks, easing names and image paths are plain CSS words. Parentheses are forbidden next to the
 * breaking characters: the two text tokens that could carry a function (`bgImage`, a font stack) are
 * wrapped or sanitised again on the way out, and nothing stored here is ever allowed to look like one.
 */
const TEXT_OK = /^[^;{}<>()@\\'"]{0,160}$/;

/** Table default, for "is this value worth storing?". */
function defaults() {
  const out = {};
  for (const token of TOKENS.tokens) out[token.id] = token.v;
  return out;
}

/** Number parsing that refuses NaN instead of writing `--ds-radius: NaNrem`. */
function number(token, value) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const min = token.min ?? -Infinity;
  const max = token.max ?? Infinity;
  return Math.min(max, Math.max(min, n));
}

/** One token's stored value, or `undefined` when it should not be stored at all. */
function clean(token, value) {
  if (value === undefined || value === null) return undefined;
  switch (token.k) {
    case 'bool':
      return Boolean(value) === Boolean(token.v) ? undefined : Boolean(value);
    case 'range': {
      const n = number(token, value);
      if (n === null || n === Number(token.v)) return undefined;
      return n;
    }
    case 'select': {
      const pick = String(value);
      const allowed = (token.options ?? []).some((option) => option.v === pick);
      if (!allowed || pick === String(token.v)) return undefined;
      return pick;
    }
    case 'color': {
      const pick = String(value).trim();
      if (!pick || pick === String(token.v)) return undefined;
      return COLOR_OK.test(pick) ? pick : undefined;
    }
    case 'text': {
      const pick = String(value).trim();
      if (!pick || pick === String(token.v)) return undefined;
      return TEXT_OK.test(pick) ? pick : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * @param {unknown} input raw `settings.design`
 * @returns {Record<string, string|number|boolean>} only known, valid, non-default ids
 */
function sanitize(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [id, value] of Object.entries(input)) {
    const token = BY_ID.get(id);
    if (!token) continue;
    const picked = clean(token, value);
    if (picked !== undefined) out[id] = picked;
  }
  return out;
}

/** The resolved table a renderer needs: every id, stored value or default. */
function resolve(input) {
  const base = defaults();
  const fixed = sanitize(input);
  return { ...base, ...fixed };
}

/** How many knobs the studio exposes — asserted by `npm run selftest`. */
function count() {
  return TOKENS.tokens.length;
}

module.exports = { TOKENS, BY_ID, defaults, sanitize, resolve, count };
