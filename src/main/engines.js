'use strict';

/**
 * External search engines. None of this is a browser: Novus only builds the
 * query URL and hands it to a real, installed browser (or an embedded tab).
 * `{q}` is replaced with the URL-encoded query.
 */

const DEFAULT_ENGINES = [
  // --- general web ---
  { id: 'google', name: 'Google', shortcut: 'g', category: 'genel', color: '#4285F4', template: 'https://www.google.com/search?q={q}', enabled: true, preset: 'fast' },
  { id: 'bing', name: 'Bing', shortcut: 'b', category: 'genel', color: '#008373', template: 'https://www.bing.com/search?q={q}', enabled: true, preset: 'fast' },
  { id: 'duckduckgo', name: 'DuckDuckGo', shortcut: 'dd', category: 'genel', color: '#DE5833', template: 'https://duckduckgo.com/?q={q}', enabled: true, preset: 'fast' },
  { id: 'startpage', name: 'Startpage', shortcut: 'sp', category: 'genel', color: '#05216B', template: 'https://www.startpage.com/sp/search?query={q}', enabled: false },
  { id: 'brave', name: 'Brave Search', shortcut: 'bs', category: 'genel', color: '#FB545B', template: 'https://search.brave.com/search?q={q}', enabled: false },
  { id: 'ecosia', name: 'Ecosia', shortcut: 'e', category: 'genel', color: '#75B299', template: 'https://www.ecosia.org/search?q={q}', enabled: false },
  { id: 'mojeek', name: 'Mojeek', shortcut: 'mj', category: 'genel', color: '#009BB2', template: 'https://www.mojeek.com/search?q={q}', enabled: false },
  { id: 'qwant', name: 'Qwant', shortcut: 'qw', category: 'genel', color: '#5C97FF', template: 'https://www.qwant.com/?q={q}', enabled: false },

  // --- knowledge ---
  { id: 'wikipedia', name: 'Wikipedia TR', shortcut: 'w', category: 'bilgi', color: '#636466', template: 'https://tr.wikipedia.org/w/index.php?search={q}', enabled: true },
  { id: 'wikipedia-en', name: 'Wikipedia EN', shortcut: 'we', category: 'bilgi', color: '#636466', template: 'https://en.wikipedia.org/w/index.php?search={q}', enabled: false },

  // --- video / audio ---
  { id: 'youtube', name: 'YouTube', shortcut: 'yt', category: 'video', color: '#FF0000', template: 'https://www.youtube.com/results?search_query={q}', enabled: true, preset: 'fast' },
  { id: 'twitch', name: 'Twitch', shortcut: 'tw', category: 'video', color: '#9146FF', template: 'https://www.twitch.tv/search?term={q}', enabled: false },

  // --- developer ---
  { id: 'github', name: 'GitHub', shortcut: 'gh', category: 'kod', color: '#6E40C9', template: 'https://github.com/search?q={q}', enabled: true, preset: 'dev' },
  { id: 'stackoverflow', name: 'Stack Overflow', shortcut: 'so', category: 'kod', color: '#F48024', template: 'https://stackoverflow.com/search?q={q}', enabled: true, preset: 'dev' },
  { id: 'mdn', name: 'MDN', shortcut: 'mdn', category: 'kod', color: '#000000', template: 'https://developer.mozilla.org/en-US/search?q={q}', enabled: true, preset: 'dev' },
  { id: 'npm', name: 'npm', shortcut: 'npm', category: 'kod', color: '#C12127', template: 'https://www.npmjs.com/search?q={q}', enabled: false },

  // --- shopping / maps / other ---
  { id: 'google-tr', name: 'Google (tr)', shortcut: 'gt', category: 'genel', color: '#34A853', template: 'https://www.google.com/search?q={q}&hl=tr', enabled: false },
  { id: 'maps', name: 'Haritalar', shortcut: 'm', category: 'diger', color: '#34A853', template: 'https://www.google.com/maps/search/{q}', enabled: false },
  { id: 'reddit', name: 'Reddit', shortcut: 'r', category: 'diger', color: '#FF4500', template: 'https://www.reddit.com/search/?q={q}', enabled: false },
  { id: 'perplexity', name: 'Perplexity', shortcut: 'p', category: 'yapay-zeka', color: '#20B8CD', template: 'https://www.perplexity.ai/?q={q}', enabled: false },

  // --- 0.5.0 expansion: 10 new engines (30 total) ---
  { id: 'yandex', name: 'Yandex', shortcut: 'ya', category: 'genel', color: '#FC3F1D', template: 'https://yandex.com/search/?text={q}', enabled: false },
  { id: 'kagi', name: 'Kagi', shortcut: 'kg', category: 'genel', color: '#FFB319', template: 'https://kagi.com/search?q={q}', enabled: false },
  { id: 'marginalia', name: 'Marginalia', shortcut: 'mg', category: 'bilgi', color: '#1F6FEB', template: 'https://search.marginalia.nu/search?query={q}', enabled: false },
  { id: 'scholar', name: 'Google Scholar', shortcut: 'sc', category: 'bilim', color: '#4285F4', template: 'https://scholar.google.com/scholar?q={q}', enabled: false },
  { id: 'arxiv', name: 'arXiv', shortcut: 'ax', category: 'bilim', color: '#B31B1B', template: 'https://arxiv.org/search/?query={q}&searchtype=all', enabled: false },
  { id: 'pubmed', name: 'PubMed', shortcut: 'pm', category: 'bilim', color: '#326599', template: 'https://pubmed.ncbi.nlm.nih.gov/?term={q}', enabled: false },
  { id: 'hackernews', name: 'Hacker News', shortcut: 'hn', category: 'kod', color: '#FF6600', template: 'https://hn.algolia.com/?q={q}', enabled: false, preset: 'dev' },
  { id: 'pypi', name: 'PyPI', shortcut: 'py', category: 'kod', color: '#3775A9', template: 'https://pypi.org/search/?q={q}', enabled: false, preset: 'dev' },
  { id: 'crates', name: 'crates.io', shortcut: 'cr', category: 'kod', color: '#B7410E', template: 'https://crates.io/search?q={q}', enabled: false, preset: 'dev' },
  { id: 'phind', name: 'Phind', shortcut: 'ph', category: 'yapay-zeka', color: '#5C5CFF', template: 'https://www.phind.com/search?q={q}', enabled: false },
];

const CATEGORIES = ['genel', 'bilgi', 'bilim', 'video', 'kod', 'diger', 'yapay-zeka'];

/** Freshness windows, mapped per engine in buildUrl (engines that ignore it stay untouched). */
const FRESHNESS = {
  day: { label: 'son 24 saat', tbs: 'qdr:d', df: 'd', tf: 'pd', hnMs: 864e5 },
  week: { label: 'son hafta', tbs: 'qdr:w', df: 'w', tf: 'pw', hnMs: 7 * 864e5 },
  month: { label: 'son ay', tbs: 'qdr:m', df: 'm', tf: 'pm', hnMs: 30 * 864e5 },
  year: { label: 'son yıl', tbs: 'qdr:y', df: 'y', tf: 'py', hnMs: 365 * 864e5 },
};

/** Build a runnable URL for one engine + query. */
function buildUrl(engine, query, options = {}) {
  const { freshness = 'any', now = Date.now() } = options ?? {};
  const encoded = encodeURIComponent(query);
  let url = engine.template.includes('{q}')
    ? engine.template.replace(/\{q\}/g, encoded)
    : `${engine.template}${engine.template.includes('?') ? '&' : '?'}q=${encoded}`;
  const window = FRESHNESS[freshness];
  if (!window) return url;
  if (engine.id === 'google' || engine.id === 'google-tr') url += `&tbs=${window.tbs}`;
  else if (engine.id === 'duckduckgo') url += `&df=${window.df}`;
  else if (engine.id === 'brave') url += `&tf=${window.tf}`;
  else if (engine.id === 'hackernews') {
    url += `&numericFilters=${encodeURIComponent(`created_at_i>${Math.floor((now - window.hnMs) / 1000)}`)}`;
  }
  return url;
}

/**
 * Deep-search query parser. Engines already understand these operators; Novus parses
 * them so the UI can show what the query means and so deep mode knows when an exact
 * phrase pass would add anything.
 */
function parseQuery(text) {
  const raw = String(text ?? '').trim();
  const operators = [];
  const terms = [];
  let rest = raw;
  rest = rest.replace(/"([^"]+)"/g, (_, phrase) => {
    operators.push({ type: 'phrase', value: phrase });
    return ' ';
  });
  for (const token of rest.split(/\s+/).filter(Boolean)) {
    if (token === 'OR' || token === '|') {
      operators.push({ type: 'or', value: 'OR' });
      continue;
    }
    const op = /^(-?)(site|filetype|ext|intitle|inurl):(.+)$/i.exec(token);
    if (op) {
      const type = op[2].toLowerCase() === 'ext' ? 'filetype' : op[2].toLowerCase();
      operators.push({ type, value: op[3], exclude: op[1] === '-' });
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      operators.push({ type: 'exclude', value: token.slice(1) });
      continue;
    }
    terms.push(token);
  }
  return {
    raw,
    clean: terms.join(' '),
    terms,
    operators,
    sites: operators.filter((o) => o.type === 'site' && !o.exclude).map((o) => o.value),
    filetypes: operators.filter((o) => o.type === 'filetype' && !o.exclude).map((o) => o.value),
    phrases: operators.filter((o) => o.type === 'phrase').map((o) => o.value),
    excludes: operators.filter((o) => o.type === 'exclude' || o.exclude).map((o) => o.value),
    hasOr: operators.some((o) => o.type === 'or'),
    wordCount: terms.length,
  };
}

/**
 * Turn a query into the concrete pages a run should open. Deep mode adds two
 * layers on top of the selected engines: an exact-phrase pass on the first general
 * engine (multi-word queries without quotes), and the academic engines (Scholar +
 * arXiv) when the selection does not already include any.
 */
function buildSearchSteps({ query, engines = [], engineIds, freshness = 'any', deep = false, now = Date.now() } = {}) {
  const text = String(query ?? '').trim();
  const parsed = parseQuery(text);
  const selected = engines.filter((e) => (engineIds ? engineIds.includes(e.id) : e.enabled));
  const steps = [];
  const push = (engine, stepQuery, role, why) => {
    const url = buildUrl(engine, stepQuery, { freshness, now });
    if (!url || steps.some((s) => s.url === url)) return;
    steps.push({ engine, id: engine.id, name: engine.name, color: engine.color, query: stepQuery, url, role, why });
  };
  for (const engine of selected) push(engine, text, 'birincil', '');
  if (deep) {
    const general = selected.find((e) => (e.category || 'genel') === 'genel') ?? selected[0];
    if (general && parsed.wordCount >= 2 && !parsed.phrases.length) {
      push(general, `"${parsed.clean || text.replace(/"/g, '')}"`, 'tam ifade', 'Tam ifade eşleşmesi');
    }
    const academic = ['scholar', 'arxiv'];
    if (!selected.some((e) => academic.includes(e.id))) {
      for (const id of academic) {
        const engine = engines.find((e) => e.id === id);
        if (engine) push(engine, text, 'akademik', 'Akademik kaynak');
      }
    }
  }
  return { query: text, parsed, freshness, deep: Boolean(deep), steps };
}

const ID_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
const SHORTCUT_RE = /^[a-z0-9]{1,12}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Validate a renderer-supplied engine before it is stored (add or edit). Ids and
 * `!bang` shortcuts share one namespace and stay lowercase so `interpretInput`
 * resolves them predictably. Returns `{ engine }` (whitelisted fields) or `{ error }`.
 */
function validateEngine(input, engines = [], { create = false } = {}) {
  if (!input || typeof input !== 'object') return { error: 'Motor verisi eksik.' };
  const id = String(input.id ?? '').trim().toLowerCase();
  if (!ID_RE.test(id)) return { error: 'Kimlik 2–24 karakter olmalı: küçük harf, rakam ve tire.' };
  const existing = engines.find((e) => e.id === id);
  if (create && existing) return { error: 'Bu kimlikle bir motor zaten var.' };

  const merged = { ...(existing ?? {}), ...input, id };
  const name = String(merged.name ?? '').trim();
  if (!name || name.length > 40) return { error: 'Görünen ad 1–40 karakter olmalı.' };
  const template = String(merged.template ?? '').trim();
  if (!/^https?:\/\//i.test(template)) return { error: 'Şablon http:// veya https:// ile başlamalı.' };
  if (template.length > 500) return { error: 'Şablon çok uzun (en fazla 500 karakter).' };

  const shortcut = String(merged.shortcut ?? '').trim().toLowerCase().replace(/^!/, '');
  if (shortcut && !SHORTCUT_RE.test(shortcut)) return { error: 'Kısayol 1–12 karakter olmalı: küçük harf ve rakam.' };
  if (shortcut) {
    const clash = engines.find((e) => e.id !== id && (e.shortcut?.toLowerCase() === shortcut || e.id.toLowerCase() === shortcut));
    if (clash) return { error: `"!${shortcut}" kısayolu ${clash.name} motorunda kullanılıyor.` };
  }
  const idClash = engines.find((e) => e.id !== id && e.shortcut?.toLowerCase() === id);
  if (idClash) return { error: `"${id}" kimliği ${idClash.name} motorunun kısayoluyla çakışıyor.` };

  const category = CATEGORIES.includes(merged.category) ? merged.category : 'diger';
  const color = COLOR_RE.test(String(merged.color ?? '')) ? String(merged.color) : (existing?.color ?? '#7C8894');
  const enabled = merged.enabled === undefined ? true : Boolean(merged.enabled);
  const engine = { id, name, shortcut, category, color, template, enabled };
  if (merged.preset) engine.preset = merged.preset;
  return { engine };
}

/**
 * Decide what the user meant: a direct URL, a `!bang` shortcut, or a plain query.
 * @returns {{kind: 'url'|'bang'|'search', url?: string, engineId?: string, query: string}}
 */
function interpretInput(text, engines) {
  const input = String(text ?? '').trim();
  if (!input) return { kind: 'search', query: '' };

  if (/^https?:\/\//i.test(input)) return { kind: 'url', url: input, query: input };
  if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(input) && !input.includes(' ')) {
    return { kind: 'url', url: `https://${input}`, query: input };
  }

  const [first, ...rest] = input.split(/\s+/);
  if (first.startsWith('!') && rest.length) {
    const bang = first.slice(1).toLowerCase();
    const hit = engines.find((e) => e.shortcut?.toLowerCase() === bang || e.id === bang);
    if (hit) return { kind: 'bang', engineId: hit.id, query: rest.join(' ') };
  }
  return { kind: 'search', query: input };
}

module.exports = { DEFAULT_ENGINES, CATEGORIES, FRESHNESS, buildUrl, interpretInput, parseQuery, buildSearchSteps, validateEngine };
