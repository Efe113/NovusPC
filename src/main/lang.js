'use strict';

/**
 * Language access for the main process (0.9.0).
 *
 * The app menu and the tray menu are built in here, not in the renderer, so they need the
 * same dictionary the interface uses. Both read the JSON files under src/shared/locales —
 * `require` gives them to CommonJS directly, which is why the dictionaries are JSON instead
 * of a module of their own.
 *
 * Turkish is the fallback for every lookup, so a half-filled dictionary degrades to Turkish
 * rather than to an empty menu item.
 */

const tr = require('../shared/locales/tr.json');
const en = require('../shared/locales/en.json');
const store = require('./store');

const DEFAULT_LANG = 'tr';
const LANGS = ['tr', 'en'];
const DICTS = { tr, en };

function normalizeLang(value) {
  return LANGS.includes(value) ? value : DEFAULT_LANG;
}

/** Reads the persisted preference; a store that cannot load yet must not break the menu. */
function currentLang() {
  try {
    return normalizeLang(store.get().settings.lang);
  } catch {
    return DEFAULT_LANG;
  }
}

function translate(lang, key, vars) {
  const table = DICTS[lang] ?? DICTS[DEFAULT_LANG];
  const text = table?.[key] ?? DICTS[DEFAULT_LANG]?.[key];
  if (typeof text !== 'string') return null;
  if (!vars || typeof vars !== 'object') return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name] ?? '') : whole));
}

/** @returns {string|null} null for an unknown key, so the caller keeps its own default. */
function t(key, vars) {
  return translate(currentLang(), key, vars);
}

module.exports = { DEFAULT_LANG, LANGS, currentLang, normalizeLang, t, translate };
