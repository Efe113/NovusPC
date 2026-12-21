'use strict';

/**
 * Detects every browser installed on this Windows machine and which one is the
 * system default. Three independent sources are merged so that portable installs,
 * Store installs and registry leftovers are all handled:
 *
 *   1. HK[LM|CU]\SOFTWARE\Clients\StartMenuInternet  (authoritative, incl. ProgIds)
 *   2. ...\CurrentVersion\App Paths\<browser>.exe    (per-app install path)
 *   3. Hard-coded well-known install paths           (portable / exotic layouts)
 */

const fs = require('node:fs');
const path = require('node:path');
const { queryTree, childKeys } = require('./win/registry');

const START_ROOTS = [
  'HKCU\\SOFTWARE\\Clients\\StartMenuInternet',
  'HKLM\\SOFTWARE\\Clients\\StartMenuInternet',
  'HKLM\\SOFTWARE\\WOW6432Node\\Clients\\StartMenuInternet',
  'HKCU\\SOFTWARE\\WOW6432Node\\Clients\\StartMenuInternet',
];

const APP_PATH_ROOTS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths',
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths',
];

const URL_ASSOC_ROOT =
  'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations';

const PROGRAM_FILES = process.env['ProgramFiles'] || 'C:\\Program Files';
const PROGRAM_FILES_X86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const LOCAL_APPDATA = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');

/** Identity table keyed by executable file name. */
const KNOWN = {
  'chrome.exe': { id: 'chrome', name: 'Google Chrome', vendor: 'Google', family: 'chromium', color: '#F4B400' },
  'msedge.exe': { id: 'edge', name: 'Microsoft Edge', vendor: 'Microsoft', family: 'chromium', color: '#0F6CBD' },
  'firefox.exe': { id: 'firefox', name: 'Mozilla Firefox', vendor: 'Mozilla', family: 'gecko', color: '#FF7139' },
  'firefox-esr.exe': { id: 'firefox-esr', name: 'Firefox ESR', vendor: 'Mozilla', family: 'gecko', color: '#FF7139' },
  'brave.exe': { id: 'brave', name: 'Brave', vendor: 'Brave Software', family: 'chromium', color: '#FB545B' },
  'opera.exe': { id: 'opera', name: 'Opera', vendor: 'Opera Software', family: 'chromium', color: '#FF1B2D' },
  'opera gx.exe': { id: 'opera-gx', name: 'Opera GX', vendor: 'Opera Software', family: 'chromium', color: '#FF1B2D' },
  'vivaldi.exe': { id: 'vivaldi', name: 'Vivaldi', vendor: 'Vivaldi Technologies', family: 'chromium', color: '#EF2B2D' },
  'chromium.exe': { id: 'chromium', name: 'Chromium', vendor: 'Chromium', family: 'chromium', color: '#5BB9F0' },
  'yandex.exe': { id: 'yandex', name: 'Yandex Browser', vendor: 'Yandex', family: 'chromium', color: '#FC3F1D' },
  'whale.exe': { id: 'whale', name: 'Naver Whale', vendor: 'Naver', family: 'chromium', color: '#1E7FFF' },
  'elbrowser.exe': { id: 'samsung', name: 'Samsung Internet', vendor: 'Samsung', family: 'chromium', color: '#6694FF' },
  'iexplore.exe': { id: 'iexplore', name: 'Internet Explorer', vendor: 'Microsoft', family: 'trident', color: '#4A90D9', legacy: true },
};

/** Well-known ProgIds → browser id, used when URLAssociations is missing. */
const PROGD_HINTS = [
  ['chromehtml', 'chrome'],
  ['mseedge', 'edge'],
  ['firefoxurl', 'firefox'],
  ['bravehtml', 'brave'],
  ['operastable', 'opera'],
  ['vivaldiurl', 'vivaldi'],
  ['yandex', 'yandex'],
  ['iexplorer', 'iexplore'],
];

/** Last-resort install locations, used when the registry says nothing. */
const WELL_KNOWN_PATHS = {
  'chrome.exe': [
    path.join(PROGRAM_FILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(PROGRAM_FILES_X86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(LOCAL_APPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ],
  'msedge.exe': [
    path.join(PROGRAM_FILES_X86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(PROGRAM_FILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ],
  'firefox.exe': [
    path.join(PROGRAM_FILES, 'Mozilla Firefox', 'firefox.exe'),
    path.join(PROGRAM_FILES_X86, 'Mozilla Firefox', 'firefox.exe'),
    path.join(LOCAL_APPDATA, 'Mozilla Firefox', 'firefox.exe'),
  ],
  'brave.exe': [
    path.join(PROGRAM_FILES_X86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    path.join(PROGRAM_FILES, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
  ],
  'opera.exe': [path.join(LOCAL_APPDATA, 'Programs', 'Opera', 'opera.exe')],
  'vivaldi.exe': [
    path.join(PROGRAM_FILES_X86, 'Vivaldi', 'Application', 'vivaldi.exe'),
    path.join(LOCAL_APPDATA, 'Programs', 'Vivaldi', 'Application', 'vivaldi.exe'),
  ],
  'chromium.exe': [
    path.join(PROGRAM_FILES_X86, 'Chromium', 'Application', 'chromium.exe'),
    path.join(LOCAL_APPDATA, 'Chromium', 'Application', 'chromium.exe'),
  ],
};

function expandEnv(raw) {
  if (!raw) return '';
  return raw.replace(/%([^%]+)%/g, (_, name) => process.env[name] ?? '');
}

/** Pull the executable out of a registry command line such as `"…exe" %1`. */
function exeFromCommand(command) {
  if (!command) return '';
  const text = expandEnv(command).trim();
  if (text.startsWith('"')) {
    const end = text.indexOf('"', 1);
    return end > 0 ? text.slice(1, end) : text.replace(/"/g, '');
  }
  // Unquoted: cut at the first argument that looks like a switch or %1.
  const match = /^(\S+?\.exe)/i.exec(text);
  return match ? match[1] : text.split(/\s+/)[0] ?? '';
}

function collectProgIds(tree, browserKey) {
  const ids = new Set();
  const upper = browserKey.toUpperCase();
  for (const [key, values] of tree) {
    if (!key.startsWith(`${upper}\\`)) continue;
    const tail = key.slice(upper.length + 1);
    // Browsers publish ProgIds under Capabilities\URLAssociations (some use InstallCapabilities).
    if (!/URLASSOCIATIONS$/.test(tail)) continue;
    for (const [name, value] of Object.entries(values)) {
      if (name === '@' || typeof value !== 'string') continue;
      if (/^https?$/i.test(name) || /HTML$|URL$|HTM$/i.test(value)) ids.add(String(value).toLowerCase());
    }
  }
  return [...ids];
}

function identityFor(exePath, registryName) {
  const base = (exePath ? path.basename(exePath) : registryName || '').toLowerCase();
  const known = KNOWN[base];
  if (known) return { ...known, exeName: base };
  const cleaned = (registryName || path.basename(base, '.exe') || 'browser')
    .replace(/[^\w.-]+/g, '-')
    .toLowerCase();
  return {
    id: cleaned || 'browser',
    name: registryName || path.basename(base),
    vendor: '',
    family: 'chromium',
    color: '#7C8894',
    exeName: base,
    inferred: true,
  };
}

function buildFromStartMenu(tree, rootKey) {
  const out = [];
  const rootUpper = rootKey.toUpperCase();
  if (!tree.has(rootUpper)) return out;
  for (const key of childKeys(tree, rootKey)) {
    const values = tree.get(key) || {};
    const registryName = values['@'] || key.split('\\').pop();
    const command = tree.get(`${key.toUpperCase()}\\SHELL\\OPEN\\COMMAND`)?.['@'];
    const caps = {
      ...(tree.get(`${key.toUpperCase()}\\CAPABILITIES`) ?? {}),
      ...(tree.get(`${key.toUpperCase()}\\INSTALLCAPABILITIES`) ?? {}),
    };
    const icon = tree.get(`${key.toUpperCase()}\\DEFAULTICON`)?.['@'] || caps['FriendlyIconName'] || '';
    const exePath =
      exeFromCommand(command) || exeFromCommand(icon.split(',')[0]) || '';
    if (!exePath) continue;
    out.push({
      registryName,
      exePath,
      displayName: caps['ApplicationName'] || caps['FriendlyAppName'] || registryName,
      description: caps['ApplicationDescription'] || '',
      progIds: collectProgIds(tree, key),
      source: rootUpper.startsWith('HKCU') ? 'hkcu' : 'hklm',
    });
  }
  return out;
}

function buildFromAppPaths(tree) {
  const out = [];
  for (const root of APP_PATH_ROOTS) {
    if (!tree.has(root.toUpperCase())) continue;
    for (const name of Object.keys(KNOWN)) {
      for (const key of childKeys(tree, root)) {
        if (!key.toUpperCase().endsWith(`\\${name.toUpperCase()}`)) continue;
        const values = tree.get(key) || {};
        const exePath = expandEnv(values['@'] || '').replace(/^"|"$/g, '');
        if (!exePath) continue;
        out.push({
          registryName: values['ApplicationName'] || KNOWN[name].name,
          exePath,
          displayName: KNOWN[name].name,
          description: '',
          progIds: [],
          source: 'app-paths',
        });
      }
    }
  }
  return out;
}

function buildFromWellKnown() {
  const out = [];
  for (const [exeName, candidates] of Object.entries(WELL_KNOWN_PATHS)) {
    for (const exePath of candidates) {
      if (!fs.existsSync(exePath)) continue;
      out.push({
        registryName: KNOWN[exeName]?.name ?? exeName,
        exePath,
        displayName: KNOWN[exeName]?.name ?? exeName,
        description: '',
        progIds: [],
        source: 'path-scan',
      });
      break;
    }
  }
  return out;
}

function readDefaultProgId(urlTree) {
  for (const scheme of ['http', 'https']) {
    const values = urlTree.get(`${URL_ASSOC_ROOT}\\${scheme}\\USERCHOICE`.toUpperCase());
    const progId = values?.ProgId || values?.progid;
    if (progId) return String(progId);
  }
  return '';
}

function matchDefault(browsers, progId) {
  if (!progId) return '';
  const needle = progId.toLowerCase();
  const byCaps = browsers.find((b) => b.progIds.some((p) => p === needle));
  if (byCaps) return byCaps.id;
  const hint = PROGD_HINTS.find(([prefix]) => needle.startsWith(prefix));
  if (hint && browsers.some((b) => b.id === hint[1])) return hint[1];
  // Fall back to comparing the ProgId against each browser's exe name.
  const byExe = browsers.find((b) => needle.startsWith(b.exeName.replace('.exe', '')));
  return byExe ? byExe.id : '';
}

let cache = null;
let cacheAt = 0;
const CACHE_TTL_MS = 60_000;

/**
 * @param {{force?: boolean}} options
 * @returns {Promise<{browsers: object[], defaultBrowserId: string, defaultProgId: string, scannedAt: number}>}
 */
async function detectBrowsers(options = {}) {
  if (!options.force && cache && Date.now() - cacheAt < CACHE_TTL_MS) return cache;

  const trees = await Promise.all([
    ...START_ROOTS.map((k) => queryTree(k)),
    queryTree(APP_PATH_ROOTS[0]),
    queryTree(APP_PATH_ROOTS[1]),
    queryTree(URL_ASSOC_ROOT),
  ]);
  const startTrees = trees.slice(0, START_ROOTS.length);
  const appPathTree = new Map([...trees[START_ROOTS.length], ...trees[START_ROOTS.length + 1]]);
  const urlTree = trees[trees.length - 1];

  const raw = [];
  for (let i = 0; i < startTrees.length; i += 1) {
    raw.push(...buildFromStartMenu(startTrees[i], START_ROOTS[i]));
  }
  raw.push(...buildFromAppPaths(appPathTree));
  raw.push(...buildFromWellKnown());

  // Deduplicate on (id, exe path); prefer the richest record for the ProgIds.
  const byId = new Map();
  for (const entry of raw) {
    if (!entry.exePath || !fs.existsSync(entry.exePath)) continue;
    const identity = identityFor(entry.exePath, entry.registryName);
    const previous = byId.get(identity.id);
    const merged = previous ?? {
      id: identity.id,
      name: entry.displayName || identity.name,
      vendor: identity.vendor,
      family: identity.family,
      color: identity.color,
      legacy: Boolean(identity.legacy),
      exeName: identity.exeName,
      exePath: entry.exePath,
      progIds: [],
      sources: [],
    };
    merged.progIds = [...new Set([...merged.progIds, ...entry.progIds.map((p) => p.toLowerCase())])];
    merged.sources = [...new Set([...merged.sources, entry.source])];
    if (!merged.exePath || fs.existsSync(entry.exePath)) merged.exePath = entry.exePath;
    byId.set(merged.id, merged);
  }

  const browsers = [...byId.values()].sort((a, b) => {
    if (a.legacy !== b.legacy) return a.legacy ? 1 : -1;
    return a.name.localeCompare(b.name);
  });

  const defaultProgId = readDefaultProgId(urlTree);
  const defaultBrowserId = matchDefault(browsers, defaultProgId);
  for (const browser of browsers) browser.isDefault = browser.id === defaultBrowserId;

  cache = {
    browsers,
    defaultBrowserId,
    defaultProgId,
    scannedAt: Date.now(),
    count: browsers.length,
  };
  cacheAt = Date.now();
  return cache;
}

module.exports = { detectBrowsers, KNOWN, exeFromCommand };
