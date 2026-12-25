/**
 * The official mark of every built-in search engine, taken from the files under `assets/engines/`.
 *
 * `npm run logos:engines` writes those files (see scripts/engine-logos.cjs): each one is a complete
 * favicon-style tile — brand plate plus the real vector from the `simple-icons` package, or a
 * brand-colour letter plate for the few brands whose vector is not shipped offline. Vite turns every
 * import below into a hashed URL inside the built bundle, so the app draws the file itself; replacing
 * `assets/engines/bing.svg` with the logo Microsoft publishes is all it takes for that to show up.
 *
 * Since 1.4.5 the table also covers the gated (+18) engines, and since 1.5.0 that set is 54 rows.
 * Their tiles exist in the bundle, but the rows themselves never reach this layer while the gate is
 * closed — the main process filters the engine list, so a locked build cannot paint a single one.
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

/*
 * 1.4.5 · +18 seti. Bu 54 plaka demeti de pakette durur; kapalı kapının altında hiçbir arayüz
 * onları çizmez, çünkü motor listesi ana süreçte süzülür (`src/main/adult.js`). Yani dosyaların
 * varlığı bir sızıntı değil — satırlar gelmeden isimleri bile görünmez.
 */
import chaturbate from '@assets/engines/chaturbate.svg';
import ehentai from '@assets/engines/ehentai.svg';
import eporner from '@assets/engines/eporner.svg';
import gelbooru from '@assets/engines/gelbooru.svg';
import hclips from '@assets/engines/hclips.svg';
import hdzog from '@assets/engines/hdzog.svg';
import javdatabase from '@assets/engines/javdatabase.svg';
import porncom from '@assets/engines/porncom.svg';
import pornhub from '@assets/engines/pornhub.svg';
import redtube from '@assets/engines/redtube.svg';
import sunporno from '@assets/engines/sunporno.svg';
import sxyprn from '@assets/engines/sxyprn.svg';
import thegay from '@assets/engines/thegay.svg';
import tnaflix from '@assets/engines/tnaflix.svg';
import upornia from '@assets/engines/upornia.svg';
import xhamster from '@assets/engines/xhamster.svg';
import xnxx from '@assets/engines/xnxx.svg';
import xozilla from '@assets/engines/xozilla.svg';
import xvideos from '@assets/engines/xvideos.svg';

/* 1.5.0 · theporndude.com'un iki kategorisinden gelen 35 satır (30 uzun film + 5 ASMR). */
import bestporn4free from '@assets/engines/bestporn4free.svg';
import czechvideo from '@assets/engines/czechvideo.svg';
import eroasmr from '@assets/engines/eroasmr.svg';
import freeomovie from '@assets/engines/freeomovie.svg';
import fullporner from '@assets/engines/fullporner.svg';
import fullxxxmovie from '@assets/engines/fullxxxmovie.svg';
import hdporn92 from '@assets/engines/hdporn92.svg';
import hentaiasmr from '@assets/engines/hentaiasmr.svg';
import iceporncasting from '@assets/engines/iceporncasting.svg';
import japaneseasmr from '@assets/engines/japaneseasmr.svg';
import latestpornvideo from '@assets/engines/latestpornvideo.svg';
import letsjerk from '@assets/engines/letsjerk.svg';
import netfapx from '@assets/engines/netfapx.svg';
import neporn from '@assets/engines/neporn.svg';
import nudevista from '@assets/engines/nudevista.svg';
import pmvtube from '@assets/engines/pmvtube.svg';
import porn00 from '@assets/engines/porn00.svg';
import porn4days from '@assets/engines/porn4days.svg';
import pornobae from '@assets/engines/pornobae.svg';
import pornoflix from '@assets/engines/pornoflix.svg';
import porngo from '@assets/engines/porngo.svg';
import pornovideoshub from '@assets/engines/pornovideoshub.svg';
import pornslash from '@assets/engines/pornslash.svg';
import porntrex from '@assets/engines/porntrex.svg';
import pornvibe from '@assets/engines/pornvibe.svg';
import streamporn from '@assets/engines/streamporn.svg';
import swingerpornfun from '@assets/engines/swingerpornfun.svg';
import trendyporn from '@assets/engines/trendyporn.svg';
import watchporn from '@assets/engines/watchporn.svg';
import xmegadrive from '@assets/engines/xmegadrive.svg';
import xmoviesforyou from '@assets/engines/xmoviesforyou.svg';
import xxxfiles from '@assets/engines/xxxfiles.svg';
import xxvideoss from '@assets/engines/xxvideoss.svg';
import yespornvip from '@assets/engines/yespornvip.svg';
import yespornxxx from '@assets/engines/yespornxxx.svg';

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
  /* +18 satırları: id'ler src/main/engines.js ADULT_ENGINES ile bire aynı. */
  chaturbate,
  ehentai,
  eporner,
  gelbooru,
  hclips,
  hdzog,
  javdatabase,
  porncom,
  pornhub,
  redtube,
  sunporno,
  sxyprn,
  thegay,
  tnaflix,
  upornia,
  xhamster,
  xnxx,
  xozilla,
  xvideos,
  /* 1.5.0 · theporndude satırları: id'ler src/main/engines.js ADULT_ENGINES ile bire aynı. */
  bestporn4free,
  czechvideo,
  eroasmr,
  freeomovie,
  fullporner,
  fullxxxmovie,
  hdporn92,
  hentaiasmr,
  iceporncasting,
  japaneseasmr,
  latestpornvideo,
  letsjerk,
  netfapx,
  neporn,
  nudevista,
  pmvtube,
  porn00,
  porn4days,
  pornobae,
  pornoflix,
  porngo,
  pornovideoshub,
  pornslash,
  porntrex,
  pornvibe,
  streamporn,
  swingerpornfun,
  trendyporn,
  watchporn,
  xmegadrive,
  xmoviesforyou,
  xxxfiles,
  xxvideoss,
  yespornvip,
  yespornxxx,
};

/** The logo of an engine record: its own file first, then anything the id happens to match. */
export function engineLogo(engine) {
  const id = String(engine?.id ?? '').toLowerCase();
  return ENGINE_LOGOS[id] ?? null;
}
