'use strict';

/**
 * Yerleşik ses yükseltici (1.1.0).
 *
 * An embedded tab is an ordinary Chromium page, so the only way past the 100 % ceiling a page's own
 * volume knob has is the page's own audio graph: every `<audio>` / `<video>` element is routed through a
 * GainNode — and a limiter behind it, so that driving a already-mastered track by 3× bends it instead of
 * shredding it — before the signal reaches the speakers. This module owns that script, the level of each
 * tab and the general switch, which is why the control works on a site that offers no volume UI at all.
 *
 * Four limits, all of them Chromium's rather than ours, and all of them reported back per tab:
 *   • The script runs in the top frame. `executeJavaScript` has no sub-frame mode, so an ad iframe keeps
 *     its own volume; the media a site plays itself is in the top frame and is covered.
 *   • Routing is one-way. An element that has been through `createMediaElementSource` never returns to the
 *     native output path — going back to %100 bypasses the gain for it, and only a reload takes it out.
 *   • A media stream loaded from another origin without `crossOrigin` is tainted, and Web Audio renders a
 *     tainted element *silent*. Those elements are detected and skipped: a boost must never mute a page.
 *   • An AudioContext needs user activation. The injection asks for it, and a document that still refuses
 *     keeps the level and applies it on its next click.
 *
 * Levels live in memory (they belong to a tab that is open right now) and the durable part — the switch,
 * the general level and the level remembered per host — is written back through `store.js` on a debounce,
 * so dragging a slider costs one disk write instead of one per frame.
 */

const store = require('./store');
const lang = require('./lang');

/** Unity, the ceiling of each control, and the hard cap on what a page may be driven to. */
const NEUTRAL = 100;
const MASTER_MAX = 200;
const TAB_MAX = 400;
const CAP = 400;
/** A tab keeps its own level for as long as it lives; a host keeps one until this many are stored. */
const REMEMBER_HOSTS = 40;
/** Coalescing window for the write-back. */
const PERSIST_MS = 600;
/** How long a document may take to answer one injection before it is simply counted as silent. */
const ANSWER_MS = 1200;

/** tabId → { wc, host, gain, page } — the tabs that are open *and* have a document to talk to. */
const live = new Map();
/** Hydrated from the store on first use, then the source of truth until the process ends. */
let state = null;
let dirty = false;
let timer = null;

/* ------------------------------------------------------------------ the page-side script */

/**
 * One self-contained document patch. It is a string because it runs inside the site's own document, where
 * no part of Novus exists — no require, no preload, no shared helper. Re-running it is a no-op by design
 * (`window.__novusGain` short-circuits), because an element that was already routed must never be handed to
 * `createMediaElementSource` a second time.
 */
const BOOTSTRAP = `(() => {
  if (window.__novusGain) return;
  const CAP = 4;
  const nodes = new WeakMap();
  const boosted = new Set();
  const info = { target: 1, engaged: false, skipped: 0, failed: 0, reason: '' };
  let ctx = null;
  let bus = null;
  let armed = false;

  const videos = () => [...document.querySelectorAll('audio, video')];

  function read() {
    return {
      target: info.target,
      engaged: info.engaged,
      state: ctx ? ctx.state : 'none',
      running: Boolean(ctx && ctx.state === 'running'),
      sources: boosted.size,
      media: videos().length,
      skipped: info.skipped,
      failed: info.failed,
      reason: info.reason,
      gain: bus ? Number(bus.gain.value) : 1,
    };
  }

  function graph() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { info.reason = 'no-audio-context'; return false; }
    try {
      ctx = new AC({ latencyHint: 'interactive' });
      bus = ctx.createGain();
      bus.gain.value = 1;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -9;
      limiter.knee.value = 8;
      limiter.ratio.value = 14;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.12;
      bus.connect(limiter);
      limiter.connect(ctx.destination);
    } catch (err) {
      ctx = null;
      bus = null;
      info.reason = 'graph-refused';
      return false;
    }
    return true;
  }

  function tainted(el) {
    const src = el.currentSrc || el.src || '';
    if (!src || el.crossOrigin) return false;
    if (src.indexOf('blob:') === 0 || src.indexOf('data:') === 0 || src.indexOf('mediasource:') === 0) return false;
    try { return new URL(src, document.baseURI).origin !== location.origin; } catch (err) { return true; }
  }

  function route(el) {
    if (!el || boosted.has(el)) return;
    if (tainted(el)) { info.skipped += 1; info.reason = 'cross-origin-media'; return; }
    let node = nodes.get(el);
    if (!node) {
      try { node = ctx.createMediaElementSource(el); } catch (err) { info.failed += 1; return; }
      nodes.set(el, node);
    }
    try {
      node.disconnect();
      node.connect(bus);
      boosted.add(el);
    } catch (err) { info.failed += 1; }
  }

  function bypass(el) {
    if (!boosted.has(el)) return;
    boosted.delete(el);
    const node = nodes.get(el);
    if (!node || !ctx) return;
    try {
      node.disconnect();
      node.connect(ctx.destination);
    } catch (err) { info.failed += 1; }
  }

  function sync() {
    if (!ctx || !bus) return;
    if (ctx.state !== 'running') { info.reason = 'gesture-needed'; info.engaged = false; return; }
    try { bus.gain.setTargetAtTime(info.target, ctx.currentTime, 0.02); } catch (err) { bus.gain.value = info.target; }
    videos().forEach(route);
    info.engaged = true;
    if (ctx.state !== 'running') info.reason = 'gesture-needed';
  }

  /* A suspended context is the autoplay policy, not a fault: the next press inside the page is the key. */
  function wake() {
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().then(() => { if (info.target > 1) sync(); }).catch(() => {});
      return;
    }
    if (info.target > 1) sync();
  }

  /* Players add and remove media elements constantly, and a page can call play() on an object it never
     attached to the document — so the tree is watched *and* play() is wrapped. */
  function arm() {
    if (armed) return;
    armed = true;
    const refresh = () => { if (info.target > 1 && ctx && ctx.state === 'running') videos().forEach(route); };
    try { new MutationObserver(refresh).observe(document.documentElement, { childList: true, subtree: true }); } catch (err) { info.failed += 1; }
    document.addEventListener('play', refresh, true);
    ['pointerdown', 'keydown', 'touchend'].forEach((type) => document.addEventListener(type, wake, { passive: true }));
    const proto = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
    if (proto && proto.play && !proto.play.__novus) {
      const original = proto.play;
      const wrapped = function (options) { if (info.target > 1 && ctx && ctx.state === 'running') route(this); return original.call(this, options); };
      wrapped.__novus = true;
      try { proto.play = wrapped; } catch (err) { info.failed += 1; }
    }
  }

  function set(value) {
    const raw = Number(value);
    const wanted = Number.isFinite(raw) ? Math.min(CAP, Math.max(0, raw)) : 1;
    info.target = wanted;
    info.reason = '';
    info.skipped = 0;
    if (wanted <= 1.001) {
      [...boosted].forEach(bypass);
      info.engaged = false;
      return read();
    }
    if (!graph()) return read();
    arm();
    if (ctx.state !== 'running') {
      ctx.resume().then(() => sync()).catch(() => { info.reason = 'gesture-needed'; });
      return read();
    }
    sync();
    return read();
  }

  window.__novusGain = { version: 1, set: set, read: () => read() };
})()`;

/**
 * The whole injection for one tab at one percentage. The level is baked in rather than passed to a
 * function so that a document which has never seen Novus still ends up at the right volume the moment
 * this runs.
 * @param {number} percent
 * @returns {string}
 */
function script(percent) {
  return `${BOOTSTRAP}\nwindow.__novusGain.set(${clamp(percent, CAP) / 100});`;
}

/* ---------------------------------------------------------------------- small pure helpers */

/**
 * A percentage that can be stored: rounded, never negative, never past the ceiling of its control.
 * Anything that is not a number falls back to unity, so a hand-edited profile cannot produce NaN gain.
 */
function clamp(value, max, fallback = NEUTRAL) {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(0, num));
}

function hostOf(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Only plausible host → level pairs survive a file that came from somewhere else. Out-of-range numbers are
 * dropped rather than clamped: a hand-edited `99999` is not a level somebody asked for, and quietly turning
 * it into the cap would make the profile look like the app had approved it.
 */
function normaliseRemember(raw) {
  const out = {};
  for (const [host, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    const num = Math.round(Number(value));
    if (!host || host.length > 180 || !Number.isFinite(num) || num < 0 || num > TAB_MAX || num === NEUTRAL) continue;
    out[host.toLowerCase()] = num;
    if (Object.keys(out).length >= REMEMBER_HOSTS) break;
  }
  return out;
}

/* ------------------------------------------------------------------------- live state */

function config() {
  if (!state) {
    const doc = store.get().audio ?? {};
    state = {
      enabled: doc.enabled !== false,
      master: clamp(doc.master, MASTER_MAX),
      remember: normaliseRemember(doc.remember),
    };
  }
  return state;
}

function level(id) {
  return live.get(Number(id))?.gain ?? NEUTRAL;
}

/**
 * What the tab is actually driven to: its own level times the general one, capped. Off means unity —
 * the general switch really does take every page back to normal, not just hide the slider.
 */
function factor(id) {
  const cfg = config();
  if (!cfg.enabled) return NEUTRAL;
  return clamp(Math.round((level(id) * cfg.master) / 100), CAP);
}

function row(id) {
  const entry = live.get(Number(id));
  const page = entry?.page ?? null;
  return {
    id: Number(id),
    host: entry?.host ?? '',
    gain: entry?.gain ?? NEUTRAL,
    factor: factor(id),
    engaged: Boolean(page?.engaged),
    running: Boolean(page?.running),
    media: Number(page?.media ?? 0),
    sources: Number(page?.sources ?? 0),
    skipped: Number(page?.skipped ?? 0),
    failed: Number(page?.failed ?? 0),
    reason: String(page?.reason ?? ''),
  };
}

function status() {
  const cfg = config();
  return {
    ok: true,
    enabled: cfg.enabled,
    master: cfg.master,
    neutral: NEUTRAL,
    cap: CAP,
    tabMax: TAB_MAX,
    masterMax: MASTER_MAX,
    /** One line per open tab, boosted or not: the browser toolbar and this card both read it. */
    tabs: [...live.keys()].sort((a, b) => a - b).map(row),
    remembered: Object.entries(cfg.remember)
      .map(([host, gain]) => ({ host, gain }))
      .sort((a, b) => b.gain - a.gain || a.host.localeCompare(b.host)),
    live: live.size,
  };
}

/**
 * Write the level into the document and keep what it reports. `userGesture` is the whole trick: without a
 * granted activation the AudioContext is born suspended and every boosted page would play silence.
 *
 * The answer is raced against a clock on purpose. A view that has no renderer yet — a blank tab in a hidden
 * window — accepts the script and never replies, and a caller that waits for it would hang the settings card
 * (and the self test) on a page that cannot speak. The level is still stored, and the next real document
 * gets it on `dom-ready`.
 * @returns {Promise<object|null>} the page's own report
 */
async function apply(id) {
  const entry = live.get(Number(id));
  if (!entry?.wc || entry.wc.isDestroyed()) return null;
  try {
    const back = await Promise.race([
      entry.wc.executeJavaScript(script(factor(id)), { userGesture: true }),
      new Promise((resolve) => { setTimeout(() => resolve(null), ANSWER_MS).unref?.(); }),
    ]);
    if (back && typeof back === 'object') {
      entry.page = back;
      return back;
    }
  } catch {
    /* A document that is navigating away has no window to answer; the next dom-ready retries. */
  }
  return entry.page ?? null;
}

function applyAll() {
  return Promise.all([...live.keys()].map((id) => apply(id)));
}

/**
 * A tab has a document — called from `src/main/tabs.js` on `dom-ready`, so a new page inherits whatever
 * its host was last set to and a navigation cannot leave the old graph behind.
 * @returns {number} the level the tab now has
 */
function register(id, webContents, url = '') {
  const key = Number(id);
  const entry = live.get(key) ?? {};
  entry.wc = webContents;
  const host = hostOf(url || webContents?.getURL?.() || '');
  if (host) entry.host = host;
  if (entry.gain === undefined) entry.gain = config().remember[entry.host] ?? NEUTRAL;
  entry.page = null;
  live.set(key, entry);
  void apply(key);
  return entry.gain;
}

/** The tab is closed: forget the level, but keep what the host earned. */
function forget(id) {
  live.delete(Number(id));
}

/** Most-recent-last, capped: a year of browsing must not grow the profile without bound. */
function rememberGain(host, gain) {
  const cfg = config();
  if (!host) return;
  delete cfg.remember[host];
  if (gain === NEUTRAL) return;
  while (Object.keys(cfg.remember).length >= REMEMBER_HOSTS) {
    delete cfg.remember[Object.keys(cfg.remember)[0]];
  }
  cfg.remember[host] = gain;
}

/* ------------------------------------------------------------------------- persistence */

/** Merge into the persisted document; the caller's patch always wins. */
function write() {
  dirty = false;
  const cfg = config();
  store.update((data) => {
    data.audio = {
      enabled: cfg.enabled,
      master: cfg.master,
      remember: { ...cfg.remember },
      at: Date.now(),
    };
  });
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    write();
  }, PERSIST_MS);
  timer.unref?.();
}

/** Write now (quit path, self test). Without a pending change this costs nothing. */
function flush() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (dirty) write();
  return status();
}

/* ------------------------------------------------------------------------- mutations */

/**
 * Every mutation below answers with the *fresh* status rather than the one from before the injection, so a
 * card can paint what the page reported from the same reply that carried the change.
 */
async function setEnabled(on) {
  config().enabled = Boolean(on);
  dirty = true;
  schedule();
  await applyAll();
  return { ok: true, ...status() };
}

async function setMaster(value) {
  config().master = clamp(value, MASTER_MAX);
  dirty = true;
  schedule();
  await applyAll();
  return { ok: true, ...status() };
}

/**
 * The per-tab control. An id that is not open any more is refused rather than remembered, so a stale
 * slider position from a closed tab cannot jump onto a different page that happens to reuse the id.
 */
async function setTab(id, value) {
  const key = Number(id);
  const entry = live.get(key);
  if (!entry) return { error: lang.t('tab.missing') ?? 'Bu sekme artık açık değil.' };
  entry.gain = clamp(value, TAB_MAX);
  rememberGain(entry.host, entry.gain);
  dirty = true;
  schedule();
  await apply(key);
  return { ok: true, tab: row(key), ...status() };
}

function resetTab(id) {
  return setTab(id, NEUTRAL);
}

/** Back to the shipped behaviour everywhere: unity, on, nothing remembered. */
async function resetAll() {
  const cfg = config();
  cfg.enabled = true;
  cfg.master = NEUTRAL;
  cfg.remember = {};
  for (const entry of live.values()) entry.gain = NEUTRAL;
  dirty = true;
  write();
  await applyAll();
  return { ok: true, ...status() };
}

function forgetHost(host) {
  const cfg = config();
  delete cfg.remember[String(host ?? '').toLowerCase()];
  dirty = true;
  schedule();
  return { ok: true, ...status() };
}

/** Read the page's own report instead of the one cached from the last injection. */
async function read(id) {
  const page = await apply(id);
  return { ok: Boolean(page), tab: row(id), page };
}

/**
 * Ask every open tab what it is doing right now. A player that started its video after the last injection
 * has not reported since, so this is the one path that re-injects on purpose — and the report it returns
 * is the page's, not ours.
 */
async function recheck() {
  await Promise.all([...live.keys()].map((id) => apply(id)));
  return status();
}

/**
 * Throw away the hydrated copy and read the durable part from the profile again. Used after a backup import,
 * where the shipped file changed underneath us; open tabs keep their live level, which is the point.
 */
function reload() {
  state = null;
  dirty = false;
  return status();
}

module.exports = {
  NEUTRAL,
  CAP,
  TAB_MAX,
  MASTER_MAX,
  BOOTSTRAP,
  script,
  clamp,
  factor,
  level,
  register,
  forget,
  apply,
  applyAll,
  read,
  row,
  status,
  setEnabled,
  setMaster,
  setTab,
  resetTab,
  resetAll,
  forgetHost,
  recheck,
  reload,
  flush,
  hostOf,
};
