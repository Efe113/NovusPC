'use strict';

/**
 * Hands URLs to real browsers. Two execution paths:
 *   - external: spawn the browser executable with the right switches
 *   - embedded: create a Novus tab (handled by tabs.js)
 *
 * Chromium accepts several URLs in one invocation and opens them as a tab strip,
 * so "search this in 6 engines" is a single process launch, not six.
 */

const { spawn } = require('node:child_process');
const { shell } = require('electron');
const { detectBrowsers } = require('./browsers');
const { buildUrl, buildSearchSteps, interpretInput } = require('./engines');
const adult = require('./adult');
const store = require('./store');

const SWITCHES = {
  chromium: {
    normal: [],
    window: ['--new-window'],
    private: ['--incognito'],
    app: [],
  },
  gecko: {
    normal: ['-new-tab'],
    window: ['-new-window'],
    private: ['-private-window'],
    app: ['-new-window'],
  },
  trident: { normal: [], window: [], private: [], app: [] },
};

const HISTORY_LIMIT = 120;

/** Re-serialise so quoting/spawn can never break on stray spaces or unicode. */
function normalizeUrl(input) {
  try {
    const url = new URL(String(input).trim());
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function resolveBrowser(browserId, browsers) {
  const settings = store.get().settings;
  const wanted = browserId || settings.defaultBrowserOverride || '';
  if (wanted && wanted !== 'default') {
    return browsers.find((b) => b.id === wanted) ?? null;
  }
  const defaultId = settings.defaultBrowserOverride || browsers.find((b) => b.isDefault)?.id;
  return browsers.find((b) => b.id === defaultId) ?? browsers[0] ?? null;
}

function buildArgv(browser, urls, mode) {
  const table = SWITCHES[browser.family] ?? SWITCHES.chromium;
  const extra = table[mode] ?? table.normal;
  if (browser.family === 'chromium' && mode === 'app' && urls.length === 1) {
    return [`--app=${urls[0]}`];
  }
  return [...extra, ...urls];
}

function spawnBrowser(browser, urls, mode) {
  const argv = buildArgv(browser, urls, mode);
  return new Promise((resolve) => {
    const child = spawn(browser.exePath, argv, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    let settled = false;
    const finish = (ok, error) => {
      if (settled) return;
      settled = true;
      resolve({ ok, error, browser: browser.id, command: [browser.exePath, ...argv].join(' ') });
    };
    child.once('error', (err) => finish(false, err.message));
    // Detached launchers return immediately; do not block the UI on the browser exit.
    setTimeout(() => finish(true), 120);
    child.unref();
  });
}

function pushHistory(entry) {
  store.update((data) => {
    data.history = [entry, ...(data.history ?? [])].slice(0, HISTORY_LIMIT);
  });
}

/**
 * @param {{browserId?: string, urls: string[], mode?: string, target?: 'external'|'embedded'}} options
 *        `target: 'embedded'` is resolved by ipc.js (tabs live there); here we only do external.
 */
async function openUrls(options) {
  const { urls, browserId, mode = store.get().settings.openMode, record = true } = options;
  const clean = urls.map(normalizeUrl).filter(Boolean);
  if (!clean.length) return { ok: false, error: 'Geçerli bir URL yok' };

  const { browsers } = await detectBrowsers();
  const browser = resolveBrowser(browserId, browsers);
  if (!browser) {
    // No executable found: let Windows pick the registered handler.
    const results = [];
    for (const url of clean) {
      try {
        await shell.openExternal(url);
        results.push({ ok: true, browser: 'system-shell', command: url });
      } catch (err) {
        results.push({ ok: false, error: err.message, browser: 'system-shell', command: url });
      }
    }
    if (record) pushHistory({ at: Date.now(), kind: 'open', urls: clean, browser: 'system-shell' });
    return results.find((r) => !r.ok) ?? results[0];
  }

  const result = await spawnBrowser(browser, clean, mode);
  if (record && result.ok) {
    pushHistory({ at: Date.now(), kind: 'open', urls: clean, browser: browser.id, mode });
  }
  return result;
}

/** Open one URL in a specific browser, ignoring the user's default. */
async function openInBrowser(url, browserId, mode) {
  return openUrls({ urls: [url], browserId, mode });
}

/**
 * Multi-engine search. Engines are grouped per browser so each browser is started
 * once with all query URLs.
 *
 * @param {{query: string, engineIds?: string[], browserIds?: string[], mode?: string}} params
 */
async function searchEverywhere(params) {
  const { query, engineIds, browserIds, mode, freshness = 'any', deep = false } = params;
  const data = store.get();
  /* Kapalıysa +18 satırları havuzda yoktur: plan burada, isim/renk eşleşmesi burada, geçmiş
     satırı da burada yalnızca görünen motorları görür. */
  const pool = adult.visible(data.engines, data.settings);
  const plan = buildSearchSteps({ query, engines: pool, engineIds, freshness, deep });
  const engines = pool.filter((e) => plan.steps.some((step) => step.id === e.id));
  if (!plan.steps.length) return { ok: false, error: 'Seçili arama motoru yok' };

  const { browsers, defaultBrowserId } = await detectBrowsers();
  const targets = browserIds?.length
    ? browsers.filter((b) => browserIds.includes(b.id))
    : [resolveBrowser(defaultBrowserId, browsers)].filter(Boolean);
  if (!targets.length) return { ok: false, error: 'Tarayıcı bulunamadı' };

  const urls = plan.steps.map((step) => step.url);
  const results = [];
  const stagger = Number(data.settings.staggerMs ?? 120);
  for (const browser of targets) {
    results.push(await openUrls({ urls, browserId: browser.id, mode }));
    if (stagger > 0 && targets.length > 1) await new Promise((r) => setTimeout(r, stagger));
  }
  pushHistory({ at: Date.now(), kind: 'search', query, engines: engines.map((e) => e.id), browsers: targets.map((b) => b.id), freshness, deep: Boolean(deep) });
  return {
    ok: results.every((r) => r.ok),
    results,
    urls,
    steps: plan.steps.map((step) => ({ id: step.id, name: step.name, url: step.url, role: step.role, why: step.why })),
    engines: engines.map((e) => ({ id: e.id, name: e.name, color: e.color })),
    browsers: targets.map((b) => ({ id: b.id, name: b.name })),
    deep: Boolean(deep),
    freshness,
  };
}

/**
 * One-shot entry point used by the search bar: figures out whether the user typed
 * a URL, a `!bang` shortcut or a plain query, then dispatches.
 */
async function runQuery(text, options = {}) {
  const data = store.get();
  const pool = adult.visible(data.engines, data.settings);
  const parsed = interpretInput(text, pool);
  if (parsed.kind === 'url') {
    return { ...await openUrls({ urls: [parsed.url], ...options }), kind: 'url', url: parsed.url };
  }
  if (parsed.kind === 'bang') {
    const engine = pool.find((e) => e.id === parsed.engineId);
    return openUrls({ urls: [buildUrl(engine, parsed.query, { freshness: options.freshness })], ...options });
  }
  const preset = options.engineIds ?? (data.settings.searchPreset === 'all'
    ? undefined
    : pool.filter((e) => e.enabled).map((e) => e.id));
  return searchEverywhere({ query: parsed.query, engineIds: preset, browserIds: options.browserIds, mode: options.mode, freshness: options.freshness, deep: options.deep });
}

module.exports = {
  openUrls,
  openInBrowser,
  searchEverywhere,
  runQuery,
  normalizeUrl,
  resolveBrowser,
  buildArgv,
};
