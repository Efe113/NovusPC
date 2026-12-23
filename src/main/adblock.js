'use strict';

/**
 * Yerleşik reklam engelleyici (1.1.0).
 *
 * A filter-list engine in the AdBlock Plus syntax — the format EasyList and EasyPrivacy are written
 * in — applied to the network stack that the embedded tabs share. Nothing is downloaded: the shipped
 * rule set lives in `src/shared/adblock-rules.txt`, and an operator who wants the real EasyList
 * imports the file themselves from the settings card.
 *
 * Supported syntax, and only this:
 *   ||domain^        host and every subdomain            /ads/banner   substring (case-insensitive)
 *   |https://x       start-anchored pattern              /re/          regular expression
 *   @@…              exception, wins over a block rule   $image,script type restriction
 *   ##.selector      cosmetic rule, injected as CSS      $third-party  third-party restriction
 *   $domain=…        deliberately NOT supported: the rule is dropped rather than guessed at.
 *
 * Counting is in-memory; the lifetime total is flushed to the store at most every few seconds, so a
 * page that trips two hundred rules costs two hundred dictionary lookups and no disk access.
 *
 * 1.2.0 adds the per-site allowlist: a host the user exempted is never blocked and keeps its page
 * unstyled, checked before the tables so an allowed site never reaches the regex lane or the tally.
 * Blocked requests are also reported to a per-tab counter hook (`setTabCounter`) so the strip can
 * count what each tab lost.
 *
 * 1.3.0 adds `refreshLists`: an explicit button re-reads the operator's imported list files from
 * disk and recompiles — still nothing is fetched. A file that disappeared is reported, not dropped.
 */

const fs = require('node:fs');
const path = require('node:path');
const { session } = require('electron');
const store = require('./store');

const BUILTIN_FILE = path.join(__dirname, '..', 'shared', 'adblock-rules.txt');

/** Compiled tables. Rebuilt whenever the rule sources change, never per request. */
let tables = null;
/** Live tally for this run: `blocked` plus a per-host count, capped so it cannot grow forever. */
const tally = { blocked: 0, hosts: new Map(), dropped: 0, last: 0 };
let attached = false;
let flushTimer = null;
let dirty = false;
/** Site allowlist compiled to a Set, rebuilt with the tables (1.2.0). */
let allowSet = new Set();
/** İçe aktarılan listelerin son derlemedeki hâli (1.3.0): dosya → {ok, bytes, lines, stamp}. */
let listMeta = new Map();
/** Per-tab hit callback registered by src/main/tabs.js (1.2.0); null when nobody listens. */
let tabCounter = null;

const TOP_LIMIT = 40;
const FLUSH_MS = 4000;

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** AdBlock's `^` separator: anything that can end a hostname or a path segment. */
function patternToSource(body) {
  let out = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '^') out += '[^a-zA-Z0-9._%~-]';
    else if (ch === '*') out += '.*';
    else out += ch.replace(/[.+?${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

/**
 * @param {string[]} texts every source concatenated, in priority order
 * @returns {{hosts: Set<string>, patterns: object[], exceptions: object, cosmetic: Set<string>,
 *   dropped: number, read: number}}
 */
function compile(texts) {
  const out = {
    hosts: new Set(),
    patterns: [],
    cosmetic: new Set(),
    exceptions: { hosts: new Set(), patterns: [] },
    dropped: 0,
    read: 0,
  };

  for (const text of texts) {
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('!') || line.startsWith('[') || line.includes('###+')) continue;
      out.read += 1;

      /* Cosmetic rules: only the generic form, a domain-prefixed one is skipped rather than
         applied everywhere. `#$#` style property injection is not supported at all. */
      const cosmetic = line.indexOf('##');
      if (cosmetic > 0) { out.dropped += 1; continue; }
      if (cosmetic === 0) {
        const selector = line.slice(2).trim();
        if (selector && !selector.includes('#$#') && selector.length < 200) out.cosmetic.add(selector);
        continue;
      }

      const exception = line.startsWith('@@');
      let body = exception ? line.slice(2) : line;

      // Options: the last `$…` run that only contains option characters.
      let types = null;
      let thirdParty = null;
      let important = false;
      const optionMatch = /\$([a-zA-Z0-9~_.,:*/&=-]+)$/.exec(body);
      if (optionMatch) {
        const options = optionMatch[1].split(',');
        body = body.slice(0, optionMatch.index);
        let recognised = true;
        for (const option of options) {
          if (option === 'important') { important = true; continue; }
          if (option === 'third-party') { thirdParty = true; continue; }
          if (option === '~third-party') { thirdParty = false; continue; }
          if (option.startsWith('domain=')) { recognised = false; break; }
          if (['script', 'image', 'stylesheet', 'object', 'subdocument', 'font', 'media', 'xmlhttprequest', 'ping', 'websocket', 'document', 'popup', 'other'].includes(option)) {
            types = types ?? new Set();
            types.add(option);
            continue;
          }
          recognised = false;
        }
        /* An unparseable option list means we do not know what the author meant; dropping the rule
           is safer than applying it to the wrong thing. */
        if (!recognised) { out.dropped += 1; continue; }
      }
      if (!body) continue;

      // Regex literal.
      if (body.length > 2 && body.startsWith('/') && body.endsWith('/')) {
        try {
          const re = new RegExp(body.slice(1, -1), 'i');
          (exception ? out.exceptions.patterns : out.patterns).push({ re, types, thirdParty, important, text: body });
        } catch {
          out.dropped += 1;
        }
        continue;
      }

      // Host rule: `||host^` with nothing behind the separator.
      if (body.startsWith('||')) {
        /* The trailing `^` is the separator that closes a hostname, not more pattern: without this
           every `||domain^` rule would fall through to the slow regex lane. */
        const rest = body.slice(2).replace(/\^$/, '');
        const cut = rest.search(/[/?^]/);
        const hostPart = (cut < 0 ? rest : rest.slice(0, cut)).toLowerCase().replace(/\.$/, '');
        const trailing = cut < 0 ? '' : rest.slice(cut);
        if (hostPart && !trailing && /^[a-z0-9.-]+$/.test(hostPart)) {
          (exception ? out.exceptions.hosts : out.hosts).add(hostPart);
          continue;
        }
        // host + path: the host part still gets the fast suffix treatment inside the regex
        const source = `^https?://(?:[a-z0-9-]*\\.)*${hostPart.replace(/\./g, '\\.')}[^a-zA-Z0-9._%~-]?${patternToSource(trailing)}`;
        try {
          (exception ? out.exceptions.patterns : out.patterns).push({
            re: new RegExp(source, 'i'), types, thirdParty, important, text: body,
          });
        } catch {
          out.dropped += 1;
        }
        continue;
      }

      // Anchored or plain substring.
      const anchored = body.startsWith('|') && !body.startsWith('||');
      if (anchored) body = body.slice(1);
      const source = `${anchored ? '^' : ''}${patternToSource(body)}`;
      try {
        (exception ? out.exceptions.patterns : out.patterns).push({
          re: new RegExp(source, 'i'), types, thirdParty, important, text: body,
        });
      } catch {
        out.dropped += 1;
      }
    }
  }
  return out;
}

/** Walk `a.b.example.com` → `b.example.com` → `example.com`, the way a suffix list is meant to match. */
function hostHit(set, host) {
  if (!host) return '';
  for (let start = 0; ;) {
    const slice = host.slice(start);
    if (set.has(slice)) return slice;
    const next = host.indexOf('.', start);
    if (next < 0) return '';
    start = next + 1;
  }
}

/**
 * Canonical form of a site the user exempted (1.2.0): a bare lowercase hostname. A pasted URL is
 * reduced to its host, a leading `*.` and any trailing dot are dropped, and anything that is not a
 * plain hostname comes back empty so it can never enter the list.
 */
function cleanHost(input) {
  let raw = String(input ?? '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.includes('://')) {
    try {
      raw = new URL(raw).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  raw = raw.replace(/^\*\./, '').replace(/^\.+|\.+$/g, '');
  if (!raw || raw.length > 120 || raw.includes('..')) return '';
  if (!/^[a-z0-9.-]+$/.test(raw)) return '';
  return raw;
}

/** The allowlist entry that covers `host` (a parent domain covers its subdomains), or ''. */
function allowedHost(host) {
  if (!host) return '';
  if (!tables) reload();
  return hostHit(allowSet, host);
}

/** True when the address itself sits on an allowed host. */
function isAllowed(url) {
  return Boolean(allowedHost(hostOf(url)));
}

function typeOf(details) {
  const t = String(details.resourceType ?? 'other').toLowerCase();
  return t === 'main_frame' ? 'document' : t === 'iframe' ? 'subdocument' : t;
}

/**
 * The whole decision, synchronously.
 * @returns {{rule: string, host: string}|null} what blocked it, or null when the request may pass
 */
function match(url, details = {}) {
  if (!url) return null;
  if (!tables) reload();
  const host = hostOf(url);
  let decision = null;

  const hit = hostHit(tables.hosts, host);
  if (hit) decision = { rule: `||${hit}^`, host: hit, important: false };

  /* A host hit is already a verdict, so the regex lane is not consulted: scanning anyway would let a
     path rule overwrite the host the list is supposed to report, and make the fast lane a lie. */
  if (!decision) {
    for (const entry of tables.patterns) {
      if (entry.types && details.type && !entry.types.has(details.type)) continue;
      if (entry.thirdParty !== null && details.thirdParty !== entry.thirdParty) continue;
      if (entry.re.test(url)) {
        decision = { rule: entry.text, host: host || entry.text, important: entry.important };
        break;
      }
    }
  }
  if (!decision) return null;
  if (decision.important) return decision;

  // Exceptions: only worth checking once something actually matched.
  if (hostHit(tables.exceptions.hosts, host)) return null;
  for (const entry of tables.exceptions.patterns) if (entry.re.test(url)) return null;
  return decision;
}

function settings() {
  return store.get().adBlock ?? { enabled: true, total: 0, custom: [], lists: [], allowlist: [] };
}

function enabled() {
  return Boolean(settings().enabled);
}

/** Read every source and rebuild the tables. Cheap enough to call after any edit. */
function reload() {
  const doc = settings();
  const texts = [];
  let builtin = '';
  try {
    builtin = fs.readFileSync(BUILTIN_FILE, 'utf8');
  } catch {
    builtin = '';
  }
  texts.push(builtin);
  const meta = new Map();
  for (const file of doc.lists ?? []) {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) throw new Error('not a file');
      const text = fs.readFileSync(file, 'utf8');
      texts.push(text);
      /* mtime + boyut, "yenile" düğmesinin dosyanın değişip değişmediğini söylemesine yeter. */
      meta.set(file, { ok: true, bytes: Buffer.byteLength(text), lines: text.split(/\r?\n/).length, stamp: `${Math.round(stat.mtimeMs)}:${stat.size}` });
    } catch {
      /* an unreadable import is simply not in force; the row still says it is missing */
      meta.set(file, { ok: false, bytes: 0, lines: 0, stamp: '' });
    }
  }
  listMeta = meta;
  texts.push((doc.custom ?? []).join('\n'));
  tables = compile(texts);
  allowSet = new Set((doc.allowlist ?? []).map(cleanHost).filter(Boolean));
  return tables;
}

function bump(host) {
  tally.blocked += 1;
  tally.last = Date.now();
  const key = host || 'diğer';
  tally.hosts.set(key, (tally.hosts.get(key) ?? 0) + 1);
  if (tally.hosts.size > TOP_LIMIT * 3) {
    const keep = [...tally.hosts.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_LIMIT);
    tally.hosts = new Map(keep);
  }
  dirty = true;
  if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
}

/* Requests counted into the persisted total already. Kept next to the flush that moves it, because a
   second flush must not charge the same requests again. */
let flushed = 0;

/* Same rule the tab strip follows (`src/main/tabs.js`): a self-test or a screenshot run reports real
   numbers but never spends the operator's profile. Counting stays in memory, only the write is shut. */
function quiet() {
  return process.argv.includes('--selftest') || process.argv.some((arg) => arg.startsWith('--shot='));
}

function flush() {
  flushTimer = null;
  if (!dirty) return;
  dirty = false;
  const delta = tally.blocked - flushed;
  flushed = tally.blocked;
  if (delta <= 0 || quiet()) return;
  store.update((data) => {
    data.adBlock = {
      ...settings(),
      total: Number(data.adBlock?.total ?? 0) + delta,
      since: data.adBlock?.since || Date.now(),
    };
  });
}

/** Register the listener. Called once from src/main/index.js, after the session exists. */
function attach() {
  if (attached) return { ok: true, already: true };
  if (!tables) reload();
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (!enabled()) return callback({ cancel: false });
    return callback({ cancel: inspect(details.url, describe(details)) });
  });
  attached = true;
  return { ok: true };
}

/** The three facts about a request the tables need. */
function describe(details) {
  const pageHost = hostOf(details.initiator || details.documentUrl || '');
  const same = pageHost && pageHost === hostOf(details.url);
  return { type: typeOf(details), thirdParty: pageHost ? !same : false, pageHost, webContentsId: details.webContentsId };
}

/**
 * One request through the tables: the answer is whether it is cancelled, and a hit is counted here so
 * the tally and the decision can never drift apart. `attach()` uses it, and so does the self test —
 * which is what lets the blocker be proven without a live page. The master switch lives in here rather
 * than in the caller, because a switch that only silences one of two callers is not a switch.
 */
function inspect(url, details = {}) {
  if (!enabled()) return false;
  const pageHost = details.pageHost !== undefined ? details.pageHost : hostOf(details.initiator || details.documentUrl || '');
  /* İzin listesi (1.2.0): the user's exemption beats every rule, for requests the site makes and for
     anything loaded into it. Checked before the tables so an allowed page is one suffix lookup and
     never reaches the regex lane or the tally. */
  if (allowedHost(hostOf(url)) || allowedHost(pageHost)) return false;
  const hit = match(url, details);
  if (!hit) return false;
  bump(hit.host);
  if (typeof tabCounter === 'function' && details.webContentsId != null) {
    try { tabCounter(details.webContentsId); } catch { /* a closed tab must not break the request path */ }
  }
  return true;
}

/** Cosmetic rules as one stylesheet, for `webContents.insertCSS` in the embedded tabs. */
function cosmeticCss() {
  if (!tables || !tables.cosmetic.size) return '';
  return `${[...tables.cosmetic].join(',\n')}{display:none!important;visibility:hidden!important}`;
}

function applyCosmetics(webContents) {
  if (!enabled()) return false;
  /* İzin listesi (1.2.0): an allowed site keeps its page exactly as authored. */
  try {
    if (allowedHost(hostOf(webContents.getURL()))) return false;
  } catch { /* a destroyed view is simply not dressed */ }
  const css = cosmeticCss();
  if (!css) return false;
  try {
    webContents.insertCSS(css, { cssOrigin: 'user' });
    return true;
  } catch {
    return false;
  }
}

function status() {
  const doc = settings();
  if (!tables) reload();
  return {
    ok: true,
    enabled: Boolean(doc.enabled),
    blocked: tally.blocked,
    total: Number(doc.total ?? 0) + tally.blocked - flushed,
    since: doc.since || 0,
    hosts: [...tables.hosts].length,
    patterns: tables.patterns.length,
    cosmetic: tables.cosmetic.size,
    exceptions: tables.exceptions.hosts.size + tables.exceptions.patterns.length,
    /* Both arrays, not a count: the settings card lists what is in force and offers a remove button on
       each line, and one response per paint is cheaper than a second handler for the same facts. */
    customRules: [...(doc.custom ?? [])],
    listFiles: [...(doc.lists ?? [])],
    /* Canonical hosts only, so the strip can compare the active hostname directly (1.2.0). */
    allowlist: (doc.allowlist ?? []).map(cleanHost).filter(Boolean),
    dropped: tables.dropped,
    read: tables.read,
    builtInFile: BUILTIN_FILE,
  };
}

function top() {
  return [...tally.hosts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([host, count]) => ({ host, count }));
}

function setEnabled(next) {
  const on = Boolean(next);
  store.update((data) => {
    data.adBlock = { ...settings(), enabled: on };
  });
  flush();
  return status();
}

function addRule(rule) {
  const text = String(rule ?? '').trim();
  if (!text || text.length > 300 || /[\r\n]/.test(text)) return { error: 'Kural geçerli değil.' };
  const custom = [...(settings().custom ?? [])];
  if (custom.includes(text)) return { error: 'Bu kural zaten var.' };
  custom.unshift(text);
  store.update((data) => {
    data.adBlock = { ...settings(), custom: custom.slice(0, 400) };
  });
  reload();
  return { ok: true, ...status() };
}

function removeRule(rule) {
  const custom = (settings().custom ?? []).filter((item) => item !== rule);
  store.update((data) => {
    data.adBlock = { ...settings(), custom };
  });
  reload();
  return { ok: true, ...status() };
}

/** Import a downloaded EasyList-style file. Read-only: the original stays where it is. */
function importList(file) {
  const source = String(file ?? '');
  if (!source || !fs.existsSync(source)) return { error: 'Dosya bulunamadı.' };
  let text = '';
  try {
    text = fs.readFileSync(source, 'utf8');
  } catch {
    return { error: 'Dosya okunamadı.' };
  }
  if (!text.includes('[') && !text.includes('||') && !text.includes('/')) return { error: 'Bu bir filtre listesi gibi görünmüyor.' };
  const lists = [...new Set([...(settings().lists ?? []), source])];
  store.update((data) => {
    data.adBlock = { ...settings(), lists };
  });
  reload();
  return { ok: true, file: source, bytes: Buffer.byteLength(text), ...status() };
}

function removeList(file) {
  const lists = (settings().lists ?? []).filter((item) => item !== file);
  store.update((data) => {
    data.adBlock = { ...settings(), lists };
  });
  reload();
  return { ok: true, ...status() };
}

/**
 * İçe aktarılan listeleri diskten yeniden okur ve tabloları derler (1.3.0). Kullanıcı kendi
 * kopyasını güncelledikten sonra bu düğmeye basar; hiçbir şey indirilmez, dosyalar taşınmaz.
 * Kaybolan dosya ayarlardan silinmez, satırıyla raporlanır — geçici olarak erişilemeyen bir disk
 * listeyi sessizce unutturmasın.
 */
function refreshLists() {
  const files = [...(settings().lists ?? [])];
  const before = new Map(files.map((file) => [file, listMeta.get(file)?.stamp ?? '']));
  reload();
  const rows = files.map((file) => {
    const now = listMeta.get(file) ?? { ok: false, bytes: 0, lines: 0, stamp: '' };
    return {
      file,
      name: path.basename(file),
      ok: now.ok,
      changed: now.ok && before.get(file) !== now.stamp,
      bytes: now.bytes,
      lines: now.lines,
    };
  });
  const missing = rows.filter((row) => !row.ok).length;
  const changed = rows.filter((row) => row.changed).length;
  /* `status()` first: its `total` is the blocked-request tally the settings card renders, and it
     must not be clobbered by the list count. The list count has its own field (1.3.0). */
  return { ...status(), ok: true, listTotal: rows.length, refreshed: rows.length - missing, changed, missing, lists: rows };
}

/** Exempt a site from every rule (1.2.0). Answers with the whole `status()` like every edit. */
function allowHost(input) {
  const host = cleanHost(input);
  if (!host) return { error: 'Site adresi geçerli değil.' };
  const list = (settings().allowlist ?? []).map(cleanHost).filter(Boolean);
  if (!list.includes(host)) list.unshift(host);
  store.update((data) => {
    data.adBlock = { ...settings(), allowlist: list.slice(0, 200) };
  });
  reload();
  return { ok: true, host, ...status() };
}

function unallowHost(input) {
  const host = cleanHost(input);
  if (!host) return { error: 'Site adresi geçerli değil.' };
  /* Kapatılan alan adını kapsayan üst kayıt da düşer; yoksa düğme "kapalı" görünürken alt alan adı
     izinli kalırdı (1.2.0). */
  const list = (settings().allowlist ?? [])
    .map(cleanHost)
    .filter((item) => item && item !== host && !host.endsWith(`.${item}`));
  store.update((data) => {
    data.adBlock = { ...settings(), allowlist: list };
  });
  reload();
  return { ok: true, host, ...status() };
}

/** Dry run for the settings card: what would happen to this address, without touching the network. */
function test(url, pageUrl = '') {
  if (!tables) reload();
  const target = String(url ?? '').trim();
  if (!/^https?:\/\//i.test(target)) return { error: 'Bir http(s) adresi yaz.' };
  const pageHost = hostOf(pageUrl);
  const targetHost = hostOf(target);
  /* İzin listesi (1.2.0): kuru deneme canlı kancayla aynı soruyu yanıtlar — izinli bir site ne
     hedefken ne de sayfa olarak engellenir. */
  if (allowedHost(targetHost) || allowedHost(pageHost)) {
    return { ok: true, blocked: false, rule: '', host: targetHost, allowed: true };
  }
  const hit = match(target, { thirdParty: pageHost ? pageHost !== targetHost : false });
  return { ok: true, blocked: Boolean(hit), rule: hit?.rule ?? '', host: targetHost, allowed: false };
}

/** Register the per-tab hit hook (1.2.0); pass null to detach it. */
function setTabCounter(fn) {
  tabCounter = typeof fn === 'function' ? fn : null;
}

function reset() {
  tally.blocked = 0;
  tally.hosts = new Map();
  flushed = 0;
  store.update((data) => {
    data.adBlock = { ...settings(), total: 0, since: Date.now() };
  });
  return status();
}

module.exports = {
  attach,
  status,
  top,
  setEnabled,
  addRule,
  removeRule,
  importList,
  removeList,
  refreshLists,
  allowHost,
  unallowHost,
  allowedHost,
  isAllowed,
  cleanHost,
  setTabCounter,
  applyCosmetics,
  cosmeticCss,
  match,
  inspect,
  test,
  reset,
  reload,
  compile,
  quiet,
  BUILTIN_FILE,
};
