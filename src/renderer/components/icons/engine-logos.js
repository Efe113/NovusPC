/**
 * The official mark of every built-in search engine, taken from the files under `assets/engines/`.
 *
 * `npm run logos:engines` writes those files (see scripts/engine-logos.cjs): each one is a complete
 * favicon-style tile — brand plate plus the real vector from the `simple-icons` package, or a
 * brand-colour letter plate for the few brands whose vector is not shipped offline. Vite turns every
 * import below into a hashed URL inside the built bundle, so the app draws the file itself; replacing
 * `assets/engines/bing.svg` with the logo Microsoft publishes is all it takes for that to show up.
 */

import bing from '@assets/engines/bing.svg';
import arxiv from '@assets/engines/arxiv.svg';
import brave from '@assets/engines/brave.svg';
import crates from '@assets/engines/crates.svg';
import duckduckgo from '@assets/engines/duckduckgo.svg';
import ecosia from '@assets/engines/ecosia.svg';
import github from '@assets/engines/github.svg';
import google from '@assets/engines/google.svg';
import googleTr from '@assets/engines/google-tr.svg';
import hackernews from '@assets/engines/hackernews.svg';
import kagi from '@assets/engines/kagi.svg';
import maps from '@assets/engines/maps.svg';
import marginalia from '@assets/engines/marginalia.svg';
import mdn from '@assets/engines/mdn.svg';
import mojeek from '@assets/engines/mojeek.svg';
import npm from '@assets/engines/npm.svg';
import perplexity from '@assets/engines/perplexity.svg';
import phind from '@assets/engines/phind.svg';
import pubmed from '@assets/engines/pubmed.svg';
import pypi from '@assets/engines/pypi.svg';
import qwant from '@assets/engines/qwant.svg';
import reddit from '@assets/engines/reddit.svg';
import scholar from '@assets/engines/scholar.svg';
import stackoverflow from '@assets/engines/stackoverflow.svg';
import startpage from '@assets/engines/startpage.svg';
import twitch from '@assets/engines/twitch.svg';
import wikipedia from '@assets/engines/wikipedia.svg';
import wikipediaEn from '@assets/engines/wikipedia-en.svg';
import yandex from '@assets/engines/yandex.svg';
import youtube from '@assets/engines/youtube.svg';

/**
 * engine id (src/main/engines.js) -> logo URL. One entry per built-in engine, so the settings list,
 * the search bar chips and the multi-select panel all show the brand instead of a letter tile.
 */
export const ENGINE_LOGOS = {
  bing,
  arxiv,
  brave,
  crates,
  duckduckgo,
  ecosia,
  github,
  google,
  'google-tr': googleTr,
  hackernews,
  kagi,
  maps,
  marginalia,
  mdn,
  mojeek,
  npm,
  perplexity,
  phind,
  pubmed,
  pypi,
  qwant,
  reddit,
  scholar,
  stackoverflow,
  startpage,
  twitch,
  wikipedia,
  'wikipedia-en': wikipediaEn,
  yandex,
  youtube,
};

/** The logo of an engine record: its own file first, then anything the id happens to match. */
export function engineLogo(engine) {
  const id = String(engine?.id ?? '').toLowerCase();
  return ENGINE_LOGOS[id] ?? null;
}
