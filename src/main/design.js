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

/* --------------------------------------------------------------- presets (1.2.0) */

/*
 * Curated looks. Like the token labels, the names live inline in two languages: they name a data
 * row, not a screen. Every value is put through `sanitize` once at load, so a preset can never
 * carry an unknown token id or a value the settings gate would reject.
 */
const RAW_PRESETS = [
  {
    id: 'midnight',
    tr: 'Gece Yarısı',
    en: 'Midnight',
    values: {
      accent: '#8ea2ff', brandA: '#8ea2ff', brandB: '#5b7cfa', brandC: '#a78bfa',
      canvas: '#070b16', surface: '#101728', ink: '#e6ebf7', inkSoft: '#a4afc9', line: '#22304d',
      bgMode: 'gradient', bgSolid: '#070b16', bgGradA: '#141b3d', bgGradB: '#081421', bgGradAngle: 160, bgDim: 20,
      radius: 0.55, borderWidth: 1, ringWidth: 1, ringStyle: 'glow',
      shadowDensity: 140, shadowColor: '#0b1026', softShadow: true, glassBlur: 8, surfaceAlpha: 94,
    },
  },
  {
    id: 'paper',
    tr: 'Kâğıt',
    en: 'Paper',
    values: {
      accent: '#b4532a', brandA: '#b4532a', brandB: '#c2703d', brandC: '#8c6239',
      canvas: '#f5f1e8', surface: '#fffdf8', ink: '#2a2620', inkSoft: '#6b6357', line: '#e2d9c8', focus: '#b4532a',
      bgMode: 'solid', bgSolid: '#f5f1e8',
      radius: 0.25, borderWidth: 1, headingWeight: '700', tracking: 0.01,
      shadowDensity: 60, softShadow: true, saturation: 90, hoverLift: false,
    },
  },
  {
    id: 'glass',
    tr: 'Cam',
    en: 'Glass',
    values: {
      accent: '#7dd3fc', brandA: '#7dd3fc', brandB: '#818cf8', brandC: '#c084fc',
      bgMode: 'gradient', bgGradA: '#1e1b4b', bgGradB: '#0c4a6e', bgGradAngle: 135, bgWash: 26,
      bgPattern: 'dots', bgPatternSize: 26,
      radius: 1, ringWidth: 1, ringStyle: 'glow',
      glassBlur: 18, surfaceAlpha: 76, glow: 40, shadowDensity: 120, softShadow: true, shadowColor: '#0f172a',
      clearChrome: true,
    },
  },
  {
    id: 'neon',
    tr: 'Neon',
    en: 'Neon',
    values: {
      accent: '#ff4fd8', accentText: '#120818', brandA: '#ff4fd8', brandB: '#22d3ee', brandC: '#a78bfa',
      canvas: '#0b0616', surface: '#160b2c', ink: '#f5edff', inkSoft: '#c4b5fd', line: '#3b1d68', focus: '#22d3ee',
      bgMode: 'pattern', bgSolid: '#0b0616', bgPattern: 'grid', bgPatternSize: 28, bgWash: 22,
      bgGradA: '#2a0f56', bgGradB: '#0a2f4a',
      radius: 0.8, ringWidth: 1, ringStyle: 'glow', glow: 70, shadowDensity: 160, shadowColor: '#ff4fd8',
      saturation: 125, contrast: 108, motionEase: 'cubic-bezier(0.22, 1, 0.36, 1)',
      uppercaseLabels: true, headingWeight: '800',
    },
  },
  {
    id: 'dense',
    tr: 'Sıkı',
    en: 'Dense',
    values: {
      density: 84, cardPad: -6, cardGap: -4, gridGap: -4, rowGap: -3, sidebarWidth: 224, railWidth: 60,
      controlScale: 92, iconScale: 92, dialogRadius: 14, textScale: 96, radius: 0.3,
      motionMs: 110, staggerStep: 8, cardRing: false, borderWidth: 1,
    },
  },
  {
    id: 'calm',
    tr: 'Sakin',
    en: 'Calm',
    values: {
      routeFade: false, hoverLift: false, motionMs: 140, motionEase: 'ease',
      textScale: 104, tracking: 0.015, leading: 0.12, headingWeight: '600',
      radius: 0.45, shadowDensity: 70, saturation: 92, contrast: 96, softShadow: true, bgWash: 10, bgDim: 12,
    },
  },
];

const PRESETS = RAW_PRESETS.map((preset) => Object.freeze({
  id: preset.id,
  tr: preset.tr,
  en: preset.en,
  values: Object.freeze(sanitize(preset.values)),
}));

function presets() {
  return PRESETS.map((preset) => ({ id: preset.id, tr: preset.tr, en: preset.en, values: { ...preset.values } }));
}

function preset(id) {
  const hit = PRESETS.find((row) => row.id === id);
  return hit ? { ...hit.values } : null;
}

/* ------------------------------------------------------- profile exchange (1.2.0) */

/*
 * The exported file carries the resolved table (every token, stored value or default) inside a
 * small envelope, so a person can read what a profile means. Importing runs the same `sanitize`
 * gate as every other entry point: unknown ids and unsafe values are reported, never stored.
 */
const PROFILE_FORMAT = 'novus-design';
const PROFILE_VERSION = 1;

function exportProfile(input) {
  return {
    format: PROFILE_FORMAT,
    version: PROFILE_VERSION,
    app: 'Novus',
    at: Date.now(),
    design: resolve(input),
  };
}

function importProfile(raw) {
  let doc = raw;
  if (typeof raw === 'string') {
    try {
      doc = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'json' };
    }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, error: 'format' };
  if (doc.format !== PROFILE_FORMAT) return { ok: false, error: 'format' };
  if (!doc.design || typeof doc.design !== 'object' || Array.isArray(doc.design)) return { ok: false, error: 'format' };
  let rejected = 0;
  for (const [id, value] of Object.entries(doc.design)) {
    const token = BY_ID.get(id);
    if (!token) {
      rejected += 1;
      continue;
    }
    if (clean(token, value) === undefined && value !== token.v) rejected += 1;
  }
  const design = sanitize(doc.design);
  return { ok: true, design, count: Object.keys(design).length, rejected };
}

/** How many knobs the studio exposes — asserted by `npm run selftest`. */
function count() {
  return TOKENS.tokens.length;
}

module.exports = {
  TOKENS, BY_ID, defaults, sanitize, resolve, count,
  PROFILE_FORMAT, PROFILE_VERSION, presets, preset, exportProfile, importProfile,
};
