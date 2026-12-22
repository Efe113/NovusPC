import { useCallback, useSyncExternalStore } from 'react';
import { NAV_GROUP_NAMES } from './nav';
import tr from '@shared/locales/tr.json';
import en from '@shared/locales/en.json';

/**
 * Interface language (0.9.0).
 *
 * The dictionaries live in src/shared/locales as plain JSON so the *same* strings can be
 * read by the CommonJS main process (app menu + tray, src/main/lang.js) and by the Vite
 * bundle. Turkish is the shipped default and the fallback for anything a dictionary is
 * missing, so switching to English can never produce a blank label.
 *
 * `useT` subscribes to a module-level language marker instead of the settings context:
 * lib/store.jsx needs `translate` for its own toasts, and importing the provider from here
 * would close that cycle. App.jsx pushes `settings.lang` into `setLang` (LangSync), which is
 * the single place the value crosses over.
 */

export const DEFAULT_LANG = 'tr';
export const LANGS = ['tr', 'en'];

const DICTS = { tr, en };

/** Endonyms are deliberately not translated — a language picker must name itself. */
export const LANG_NAMES = { tr: 'Türkçe', en: 'English' };

let current = DEFAULT_LANG;
const listeners = new Set();

export function normalizeLang(value) {
  return LANGS.includes(value) ? value : DEFAULT_LANG;
}

export function getLang() {
  return current;
}

/** @returns {boolean} whether the interface actually needs a redraw */
export function setLang(next) {
  const lang = normalizeLang(next);
  if (lang === current) return false;
  current = lang;
  try {
    document.documentElement.lang = lang;
  } catch { /* only ever runs inside the renderer */ }
  for (const notify of listeners) notify();
  return true;
}

function subscribe(notify) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

/**
 * @param {string} lang 'tr' | 'en'
 * @param {string} key dotted dictionary key
 * @param {object} [vars] `{name}` placeholders
 * @returns {string|null} null when the key exists in no dictionary, so a caller can fall back
 */
export function translate(lang, key, vars) {
  const table = DICTS[lang] ?? DICTS[DEFAULT_LANG];
  const text = table?.[key] ?? DICTS[DEFAULT_LANG]?.[key];
  if (typeof text !== 'string') return null;
  if (!vars || typeof vars !== 'object') return text;
  // A placeholder the caller never supplied stays visible: a half-filled sentence is a
  // readable bug, a silently empty one is not.
  return text.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name] ?? '') : whole));
}

/** Bound to the language the interface is currently drawn in. */
export function useT() {
  const lang = useSyncExternalStore(subscribe, getLang, getLang);
  return useCallback((key, vars) => translate(lang, key, vars), [lang]);
}

/** Same lookup, for code that is not inside a React component. */
export function tNow(key, vars) {
  return translate(current, key, vars);
}

/**
 * The language itself, for copy that is not a dictionary entry — a catalog row whose English name
 * is derived from data instead of written out (the icon pack's glyph names, 1.1.0).
 */
export function useLang() {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

/**
 * Copy for one `PAGES` entry. The literal carried in nav.js is the fallback, so the route
 * table stays readable on its own and a dictionary slip cannot blank out the sidebar.
 */
export function navText(t, page, part = 'title') {
  return t(`nav.${page.id}.${part}`) ?? page?.[part] ?? '';
}

export function navGroupText(t, group) {
  return t(`nav.group.${group}`) ?? NAV_GROUP_NAMES[group] ?? group;
}
