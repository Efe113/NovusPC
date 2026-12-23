'use strict';

/**
 * Layered security scan (1.1.0, item 8) — the "Güvenlik Taraması" block under Onar.
 *
 * Six layers run in order, and each one answers a different question. Nothing here downloads anything:
 * the signature table is `src/shared/security-signatures.json`, compiled into the app, and the extra
 * lists a person pastes in live in the store.
 *
 *  1. **posture**   — is the machine's own protection switched on: Defender real-time, definition age,
 *                     behaviour monitoring, registered antivirus, the three firewall profiles, UAC,
 *                     automatic updates, WDigest, LSA protection, hidden extensions, RDP, guest, SMBv1.
 *  2. **signatures** — known-bad names: 15 masquerades (a system binary running where it must not),
 *                     15 typo'd names, 27 published risk-tool names, 18 ransom-note names, plus every
 *                     SHA-256 the person imported. Where a file claims to be a system binary, its hash
 *                     is compared with the copy in System32 — a verifiable test that needs no internet.
 *  3. **startup**    — the persistence points Windows reads at sign-in, from the Run keys and the
 *                     Startup folders out to IFEO Debugger, AppInit_DLLs, print monitors and LSA
 *                     packages, i.e. the keys that Task Manager never shows.
 *  4. **processes**  — every running process with its image path, publisher and Authenticode state,
 *                     matched against the known-name table; unmatched, missing-on-disk, low-trust and
 *                     listening processes are reported separately.
 *  5. **hosts**      — hosts file consistency: what differs from the empty Microsoft file, whether any
 *                     banking, search or mail name points somewhere other than a sinkhole, plus size,
 *                     attributes and the services file beside it.
 *  6. **files**      — a budgeted walk of the low trust folders looking for the suspicious extensions
 *                     (exe, dll, sys, scr, vbs, js, ps1, hta …) and checking their signatures.
 *
 * Two rules hold throughout:
 *  - **read-only** — the module never deletes, moves, kills or writes outside its own log. The only
 *                    writes are `store.securityLog` and `store.securityRules`. Revealing a finding in
 *                    Explorer goes through the existing `sys:revealPath`, which the person clicks.
 *  - **no path from the renderer** — layers are addressed by id, and file paths only ever travel the
 *                    other way (main → renderer) as text to display. The candidate lists handed to
 *                    PowerShell are written to a temp file and read back, because a file name is free
 *                    to contain a quote and this scanner runs over exactly the names a attacker chose.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const store = require('./store');
const lang = require('./lang');
const startup = require('./startup');
const repair = require('./repair');
const { queryTree } = require('./win/registry');
const SIG = require('../shared/security-signatures.json');

const HARNESS = process.argv.includes('--selftest');

/* How much of the disk one scan is allowed to look at. A scan must finish in seconds on a real machine,
   so the walk is budgeted instead of exhaustive, and a report that stopped early says so. */
const BUDGET = {
  files: HARNESS ? 320 : 9000,
  depth: HARNESS ? 3 : 7,
  walkMs: HARNESS ? 4000 : 25000,
  sigs: HARNESS ? 14 : 90,
  hashes: HARNESS ? 4 : 12,
  findings: 160,
  /* What the history keeps per scan. The live report carries all of them; the saved row has to stay small
     enough that ten of them never bloat the settings file. */
  storedFindings: 24,
};
const SEC_LOG_MAX = 10;
/** Anything above this is not hashed; signature databases never contain a 100 MB user file. */
const HASH_MAX_BYTES = 64 * 1024 * 1024;

const SEVERITIES = ['high', 'medium', 'low', 'info'];

/* --------------------------------------------------------------- environment */

const HOME = os.homedir();
const ENVIRONMENT = {
  '%SystemRoot%': process.env.SystemRoot || 'C:\\Windows',
  '%Windir%': process.env.SystemRoot || 'C:\\Windows',
  '%SystemDrive%': process.env.SystemDrive || 'C:',
  '%TEMP%': process.env.TEMP || path.join(process.env.LOCALAPPDATA || HOME, 'Temp'),
  '%LOCALAPPDATA%': process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'),
  '%APPDATA%': process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'),
  '%ProgramData%': process.env.ProgramData || 'C:\\ProgramData',
  '%PUBLIC%': process.env.Public || path.join(HOME, '..', 'Public'),
  '%USERPROFILE%': process.env.USERPROFILE || HOME,
  '%ProgramFiles%': process.env['ProgramFiles'] || 'C:\\Program Files',
  '%ProgramFiles(x86)%': process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
};

/** `%APPDATA%\x` → the real path, with an unknown variable left alone so it can still be matched. */
function expand(value) {
  let out = String(value ?? '');
  for (const [token, replacement] of Object.entries(ENVIRONMENT)) {
    if (out.includes(token)) out = out.split(token).join(replacement);
  }
  return out;
}

const SYSTEM32 = path.join(ENVIRONMENT['%SystemRoot%'], 'System32');
const HOSTS_FILE = path.join(SYSTEM32, 'drivers', 'etc', 'hosts');
const SERVICES_FILE = path.join(SYSTEM32, 'drivers', 'etc', 'services');

/** The four directory sets, expanded once. Trailing separators are dropped for clean prefixes. */
const DIRS = {
  windows: (SIG.dirs?.windows ?? []).map((v) => expand(v).replace(/[\\/]+$/, '')),
  trusted: (SIG.dirs?.trusted ?? []).map((v) => expand(v).replace(/[\\/]+$/, '')),
  exempt: (SIG.dirs?.exempt ?? []).map((v) => expand(v).replace(/[\\/]+$/, '')),
  lowTrust: (SIG.dirs?.lowTrust ?? []).map((v) => expand(v).replace(/[\\/]+$/, '')),
};

const RISKY_EXT = new Set((SIG.extensions?.risky ?? []).map((e) => String(e).toLowerCase()));
const COVERT_EXT = new Set((SIG.extensions?.covert ?? []).map((e) => String(e).toLowerCase()));
const RANSOM_NOTES = new Set((SIG.ransomNotes ?? []).map((n) => String(n).toLowerCase()));
const KNOWN_NAMES = new Map((SIG.knownNames ?? []).map((row) => [String(row.name).toLowerCase(), row]));
const TYPOS = new Set((SIG.typos ?? []).map((n) => String(n).toLowerCase()));
const MASQUERADES = (SIG.masquerades ?? []).map((row) => ({
  ...row,
  name: String(row.name).toLowerCase(),
  expect: (row.expect ?? []).map((v) => expand(v).replace(/[\\/]+$/, '')),
}));
const MASQUERADE_BY_NAME = new Map(MASQUERADES.map((row) => [row.name, row]));
const PATTERN_BY_ID = new Map((SIG.patterns ?? []).map((row) => [row.id, row]));
const PROCESS_NAMES = {
  windows: new Set((SIG.processes?.windows ?? []).map((n) => String(n).toLowerCase())),
  apps: new Set((SIG.processes?.apps ?? []).map((n) => String(n).toLowerCase())),
  security: new Set((SIG.processes?.security ?? []).map((n) => String(n).toLowerCase())),
  pathless: new Set((SIG.processes?.pathless ?? []).map((n) => String(n).toLowerCase())),
};
const REMOTE_TOOLS = new Set((SIG.remoteTools ?? []).map((n) => String(n).toLowerCase()));

/** Catalogue copy is an inline `tr`/`en` pair, exactly like the repair catalogue. */
function at(pair) {
  const here = lang.currentLang();
  return String((pair && (pair[here] ?? pair.tr)) ?? '');
}

/** Compiled once: the pattern rows are data in the JSON, and a bad one must not stall a scan. */
function patternOf(id) {
  const row = PATTERN_BY_ID.get(id);
  if (!row?.regex) return null;
  patternOf.cache ??= new Map();
  if (!patternOf.cache.has(id)) {
    try {
      patternOf.cache.set(id, new RegExp(row.regex, 'i'));
    } catch {
      patternOf.cache.set(id, null);
    }
  }
  return patternOf.cache.get(id) ?? null;
}

/* ------------------------------------------------------------------- naming */

const base = (p) => path.basename(String(p ?? '')).toLowerCase();
const extOf = (p) => path.extname(String(p ?? '')).replace(/^\./, '').toLowerCase();

/**
 * Where does this path sit? Low trust is answered before the Windows prefix on purpose: `%SystemRoot%\Temp`
 * exists, and it is a temp folder, not a system folder.
 */
function pathTrust(candidate) {
  const raw = String(candidate ?? '').trim().replace(/^"|"$/g, '');
  if (!raw) return 'unknown';
  const full = path.resolve(expand(raw)).replace(/[\\/]+$/, '');
  const lower = full.toLowerCase();
  const under = (list) => list.some((dir) => dir && (lower === dir.toLowerCase() || lower.startsWith(`${dir.toLowerCase()}${path.sep}`)));
  if (under(DIRS.exempt)) return 'exempt';
  if (under(DIRS.lowTrust)) return 'low';
  if (under(DIRS.windows)) return 'windows';
  if (under(DIRS.trusted)) return 'trusted';
  return 'other';
}

/** Normalised Shannon entropy of a name: 0 for "notepad", ~1 for "kq3z1x9f". */
function entropy(text) {
  const body = String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (body.length < 2) return 0;
  const counts = new Map();
  for (const ch of body) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let total = 0;
  for (const n of counts.values()) {
    const p = n / body.length;
    total -= p * Math.log2(p);
  }
  const symbols = Math.max(2, Math.log2(36));
  return Number((total / symbols).toFixed(3));
}

/** A bare, meaningless name of the kind droppers use: `kq3z1x9f.exe`, `a1b2c3.dll`. */
function looksRandom(name) {
  const stem = base(name).replace(/\.[a-z0-9]+$/i, '');
  if (stem.length < 6 || stem.length > 14) return false;
  if (!/^[a-z0-9]+$/.test(stem)) return false;
  const vowels = (stem.match(/[aeiou]/g) ?? []).length;
  const digits = (stem.match(/\d/g) ?? []).length;
  return entropy(stem) > 0.78 || (vowels === 0 && stem.length >= 8) || digits >= 3;
}

/* ---------------------------------------------------------------- signatures */

/**
 * One file name against the whole name table. `where` is the directory it was found in, which is what
 * turns "svchost.exe" from a match into a hit.
 * @returns {{ hit: boolean, severity?: string, sig?: string, family?: string, reason?: string }}
 */
function matchName(name, where = '') {
  const stem = base(name);
  if (!stem) return { hit: false };
  if (TYPOS.has(stem)) {
    return { hit: true, severity: 'high', sig: `typo:${stem}`, family: 'Masquerade', reason: at({ tr: 'Sistem süreci adının bozuk yazımı.', en: 'A misspelled system process name.' }) };
  }
  if (RANSOM_NOTES.has(stem)) {
    return { hit: true, severity: 'high', sig: 'ransom-note', family: 'Ransomware note', reason: at({ tr: 'Fidye notu adıyla bilinen dosya adı.', en: 'A file name used by ransom notes.' }) };
  }
  const known = KNOWN_NAMES.get(stem);
  if (known) {
    return { hit: true, severity: known.severity ?? 'medium', sig: `name:${stem}`, family: known.family, reason: at(known.why) };
  }
  const mask = MASQUERADE_BY_NAME.get(stem);
  if (mask) {
    const trust = pathTrust(where);
    const ok = mask.expect.some((dir) => {
      const parent = String(where ?? '').toLowerCase();
      return parent && parent.startsWith(dir.toLowerCase());
    });
    if (!ok) {
      return {
        hit: true,
        // The same binary in Program Files is a version you installed; in Temp it is a disguise.
        severity: trust === 'low' ? 'high' : mask.severity ?? 'medium',
        sig: `masquerade:${stem}`,
        family: 'Masquerade',
        reason: at(mask.why),
      };
    }
    return { hit: false, expected: true };
  }
  const double = patternOf('double-ext');
  if (double?.test(String(name))) {
    return { hit: true, severity: 'high', sig: 'pattern:double-ext', family: 'Deception', reason: at(patternReason('double-ext')) };
  }
  return { hit: false };
}

function patternReason(id) {
  return PATTERN_BY_ID.get(id)?.why ?? { tr: id, en: id };
}

/** Text a command line carries: used for Run keys, task actions and service images alike. */
function parseCommandline(command) {
  const initial = String(command ?? '').trim();
  if (!initial) return { exe: '', args: '', raw: '' };
  /* `"C:\Program Files\x.exe" --arg`: the opening quote is read as a quote and never stripped off,
     because the first space of such a line sits inside the path, not between the exe and its args. */
  const quoted = /^"([^"]+)"([\s\S]*)$/.exec(initial);
  if (quoted) return { exe: quoted[1], args: quoted[2].trim(), raw: initial };
  const raw = initial.replace(/^"|"$/g, '');
  const match = /^(\S+?\.(?:exe|com|scr|dll|bat|cmd|vbs|ps1|js|msi))/i.exec(raw);
  if (match) return { exe: match[1], args: raw.slice(match[1].length).trim(), raw };
  const first = raw.split(/\s+/)[0] ?? '';
  return { exe: first, args: raw.slice(first.length).trim(), raw };
}

/**
 * Judge one persistence command. Returns the findings for it, never an empty-only shape: the caller
 * wants to know *why* a line was flagged, and a line can be flagged for two reasons at once.
 */
function checkCommand(name, command, { layer, source, severityFloor } = {}) {
  const out = [];
  const { exe, args, raw } = parseCommandline(command);
  const stem = base(exe);
  const trust = pathTrust(exe || raw);
  const push = (finding) => out.push({
    layer: layer ?? 'startup',
    source: source ?? 'startup',
    severity: finding.severity,
    sig: finding.sig,
    title: `${name || stem || raw}`.slice(0, 90),
    detail: finding.reason,
    path: exe || raw,
    evidence: [raw.slice(0, 240), at({ tr: 'Yer', en: 'Location' }) + `: ${trust}`].filter(Boolean),
    hint: finding.hint,
  });

  const named = matchName(stem, path.dirname(exe || raw));
  if (named.hit) push({ ...named, hint: at({ tr: 'Dosyayı açmadan önce bir daha düşünün; kaldırmak için Onar sayfasındaki temizlik yeterli değildir.', en: 'Think before opening it; the cleaner on the Onar page will not remove it.' }) });

  /* A Windows binary name that is simply unknown, running out of user data. */
  if (stem && PROCESS_NAMES.windows.has(stem.replace(/\.exe$/, '')) && trust === 'low') {
    push({
      severity: 'high',
      sig: 'windows-name-in-low-trust',
      reason: at({ tr: 'Sistem bileşeni adında bir dosya kullanıcı verisi içinde duruyor.', en: 'A file named like a system component sits inside user data.' }),
    });
  }
  if (trust === 'low' && RISKY_EXT.has(extOf(exe || raw))) {
    push({
      severity: looksRandom(stem) ? 'high' : 'medium',
      sig: looksRandom(stem) ? 'random-low-trust' : 'low-trust-executable',
      reason: looksRandom(stem)
        ? at({ tr: 'Anlamsız ad + düşük güvenilen klasör + çalıştırılabilir uzantı.', en: 'Meaningless name + low trust folder + executable extension.' })
        : at({ tr: 'Kalıcı çalıştırma, düşük güvenilen bir klasördeki ikiliyi gösteriyor.', en: 'A persistence point aimed at a binary inside a low trust folder.' }),
    });
  }
  if (stem && !extOf(stem)) {
    push({ severity: 'low', sig: 'no-extension', reason: at({ tr: 'Uzantısız hedef; Windows bunu yine de çalıştırabilir.', en: 'Target without an extension; Windows may still run it.' }) });
  }
  if (COVERT_EXT.has(extOf(exe || raw))) {
    push({ severity: 'medium', sig: `covert-ext:${extOf(exe || raw)}`, reason: at({ tr: 'Eski ama hâlâ çalışan gizli çalıştırma uzantısı.', en: 'An old but still executable disguise extension.' }) });
  }
  for (const id of ['lolbin', 'encoded-power', 'miner-hint', 'browser-hijack']) {
    const rx = patternOf(id);
    if (rx?.test(`${exe} ${args}`)) {
      push({
        severity: PATTERN_BY_ID.get(id)?.severity ?? 'medium',
        sig: `pattern:${id}`,
        reason: at(patternReason(id)),
      });
    }
  }
  if (exe && !/[\\/]/.test(exe) && !/^(rundll32|regsvr32|mshta|cmd|conhost)\b/i.test(exe)) {
    /* `Run` values normally hold a full path; a bare name is resolved through PATH and can be planted. */
    push({ severity: 'low', sig: 'bare-name', reason: at({ tr: 'Tam yol verilmemiş; dosya PATH üzerinden bulunur.', en: 'No full path given; the file is looked up through PATH.' }) });
  }
  const floor = severityFloor ?? null;
  if (floor) for (const row of out) if (SEVERITIES.indexOf(row.severity) > SEVERITIES.indexOf(floor)) row.severity = floor;
  return out;
}

/* ------------------------------------------------------------- host entries */

/** hosts line → is it a hijack attempt rather than a blocker? Pure, so the self test can feed it. */
function diffHosts(text, meta = {}) {
  const body = String(text ?? '');
  const parsed = repair.parseHosts(body, meta);
  const findings = [];
  const sensitive = (() => {
    try {
      return new RegExp(SIG.hosts?.sensitiveHint ?? '(?!)', 'i');
    } catch {
      return null;
    }
  })();
  const sinks = new Set(SIG.hosts?.sinkholes ?? ['0.0.0.0', '127.0.0.1', '::1']);
  const localNames = new Set(SIG.hosts?.localhostNames ?? ['localhost']);
  const redirected = [];
  const hijacks = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const [target, ...names] = line.split(/\s+/);
    if (!target || !names.length) continue;
    if (sinks.has(target.toLowerCase())) continue;
    for (const name of names) {
      if (localNames.has(name.toLowerCase())) continue;
      redirected.push(`${name} → ${target}`);
      if (sensitive?.test(name)) hijacks.push(`${name} → ${target}`);
    }
  }
  const lines = body.split(/\r?\n/).filter((line) => line.trim()).length;
  const header = body.split(/\r?\n/).find((line) => line.trim()) ?? '';
  const template = SIG.hosts?.copyright ?? '';
  const rows = {
    entries: parsed.entries,
    blocked: parsed.blocked,
    redirected,
    hijacks,
    lines,
    bytes: parsed.bytes,
    oversized: lines > (SIG.hosts?.maxSaneLines ?? 60) || parsed.bytes > (SIG.hosts?.maxSaneBytes ?? 65536),
    customHeader: Boolean(template) && !header.includes('microsoft') && !/^\s*#/.test(header),
  };
  if (hijacks.length) {
    findings.push({
      severity: 'high',
      sig: 'hosts-sensitive-redirect',
      title: at({ tr: 'hosts: hassas adlar başka adrese yönleniyor', en: 'hosts: sensitive names redirected elsewhere' }),
      detail: at({ tr: 'Banka, posta veya arama adresleri kendi sunucusu dışında bir yere gidiyor.', en: 'Banking, mail or search addresses resolve somewhere other than their own servers.' }),
      evidence: hijacks.slice(0, 6),
    });
  } else if (redirected.length) {
    findings.push({
      severity: 'medium',
      sig: 'hosts-redirect',
      title: at({ tr: 'hosts: engelleme dışı yönlendirme', en: 'hosts: entries that are not blocking' }),
      detail: at({ tr: 'Sinkhole dışında bir hedefe giden satırlar.', en: 'Lines pointing somewhere other than a sinkhole.' }),
      evidence: redirected.slice(0, 6),
    });
  }
  if (rows.oversized) {
    findings.push({
      severity: 'medium',
      sig: 'hosts-oversized',
      title: at({ tr: 'hosts alışılmadık derecede büyük', en: 'hosts is unusually large' }),
      detail: `${lines} ${at({ tr: 'satır', en: 'lines' })} · ${parsed.bytes} B`,
      evidence: [],
    });
  }
  if (meta.hidden || meta.system) {
    findings.push({
      severity: 'low',
      sig: 'hosts-attributes',
      title: at({ tr: 'hosts gizli/sistem özelliği taşıyor', en: 'hosts carries a hidden or system attribute' }),
      detail: at({ tr: 'Kullanıcı dosyayı göremez hâle gelir.', en: 'The person can no longer see the file.' }),
      evidence: [meta.file ?? HOSTS_FILE],
    });
  }
  return { findings, ...rows, counts: { entries: parsed.entries, blocked: parsed.blocked, offSite: parsed.offSite } };
}

/* ------------------------------------------------------------- processes */

/**
 * One process row against the tables. Pure: the caller hands in what the machine reported plus the set
 * of PIDs that own a listening socket, and gets back the findings and the classification.
 */
function classifyProcess(row, { listening = new Set(), signatures = {} } = {}) {
  const name = String(row?.name ?? '').toLowerCase();
  const exe = String(row?.path ?? '');
  const out = { name: row?.name ?? '', pid: row?.pid ?? 0, known: false, bucket: 'unknown', findings: [] };
  if (!name) return out;
  if (PROCESS_NAMES.pathless.has(name)) {
    out.known = true;
    out.bucket = 'kernel';
    return out;
  }
  const trust = pathTrust(exe);
  const sig = signatures[exe.toLowerCase()] ?? null;
  const windows = PROCESS_NAMES.windows.has(name);
  const apps = PROCESS_NAMES.apps.has(name);
  const security = PROCESS_NAMES.security.has(name);

  /* 1. The image is claimed to be a system binary — check the folder, then the hash later. */
  const named = matchName(`${name}.exe`, exe ? path.dirname(exe) : '');
  if (named.hit) {
    out.findings.push({
      severity: named.severity,
      sig: named.sig,
      title: `${name}.exe`,
      detail: named.reason,
      path: exe,
      evidence: [exe || at({ tr: 'yol okunamadı', en: 'path unreadable' })],
    });
  }
  /* 2. A process whose file no longer exists: the classic way to hide after a drop. */
  if (exe && row.missing) {
    out.findings.push({
      severity: 'high',
      sig: 'ghost-process',
      title: name,
      detail: at({ tr: 'Diskteki ikili artık yok; süreç bellekte kalmış.', en: 'The image is gone from disk; the process is still in memory.' }),
      path: exe,
      evidence: [exe],
    });
  }
  if (!exe && !PROCESS_NAMES.pathless.has(name) && !windows) {
    out.findings.push({
      severity: 'low',
      sig: 'unreadable-image',
      title: name,
      detail: at({ tr: 'İmaj yolu okunamıyor; korumalı bir süreç ya da yeni bir şey olabilir.', en: 'The image path cannot be read; either a protected process or something new.' }),
      evidence: [`pid ${out.pid}`],
    });
  }
  /* 3. Known by name? Then it is only interesting when it is in the wrong folder. */
  if (windows || apps || security) {
    out.known = true;
    out.bucket = windows ? 'windows' : security ? 'security' : 'app';
    if (windows && trust === 'low') {
      out.findings.push({
        severity: 'high',
        sig: 'windows-name-in-low-trust',
        title: name,
        detail: at({ tr: 'Windows bileşeni adı, kullanıcı verisi içinde çalışıyor.', en: 'A Windows component name running out of user data.' }),
        path: exe,
        evidence: [exe],
      });
    }
    if (REMOTE_TOOLS.has(name)) {
      out.findings.push({
        severity: 'info',
        sig: 'remote-tool',
        title: name,
        detail: at({ tr: 'Uzak masaüstü aracı çalışıyor; sen kurmadıysan kontrol et.', en: 'A remote access tool is running; check it if you did not install one.' }),
        path: exe,
        evidence: [exe],
      });
    }
  } else {
    out.known = false;
    out.bucket = 'unmatched';
    const unsigned = sig && String(sig.status).toLowerCase() !== 'valid';
    const weight = trust === 'low' ? 'medium' : unsigned ? 'low' : 'info';
    out.findings.push({
      severity: weight,
      sig: `unmatched:${name}`,
      title: name,
      detail: at({
        tr: 'Novus’un bilinen ad listesinde yok; bu tek başına zararlı demek değil.',
        en: 'Not in the known-name list; on its own that is not proof of anything.',
      }),
      path: exe,
      evidence: [exe || `pid ${out.pid}`, `publisher: ${row.company || '—'}`, `signature: ${sig?.status ?? '—'}`].filter(Boolean),
    });
  }
  /* 4. An unmatched process holding a listening port is the one that matters. */
  if (!out.known && listening.has(Number(out.pid))) {
    out.findings.push({
      severity: 'medium',
      sig: 'unmatched-listener',
      title: name,
      detail: at({ tr: 'Eşi benzeri olmayan bir süreç bir portu dinliyor.', en: 'An unmatched process is holding a listening port.' }),
      path: exe,
      evidence: [`pid ${out.pid}`],
    });
  }
  if (trust === 'low' && out.known) out.bucket += ':low-trust';
  return out;
}

/** `netstat -ano` text → the set of PIDs with a listening socket. Pure. */
function parseNetstat(text) {
  const listening = new Set();
  const rows = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const proto = String(cols[0] ?? '').toLowerCase();
    if (!/^tcp|^udp/.test(proto)) continue;
    const local = cols[1] ?? '';
    const state = proto.startsWith('tcp') ? (cols[3] ?? '').toUpperCase() : 'LISTEN';
    const pid = Number(cols[cols.length - 1]) || 0;
    if (!pid) continue;
    if (state === 'LISTENING' || state === 'LISTEN') {
      listening.add(pid);
      rows.push({ proto, local, pid });
    }
  }
  return { listening, rows };
}

/** The temp-file output of the Authenticode batch, parsed into a path → status map. */
function parseSignatureList(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text || '').trim() || '[]');
  } catch {
    return {};
  }
  const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  const out = {};
  for (const row of list) {
    const key = String(row?.path ?? '').toLowerCase();
    if (!key) continue;
    const subject = String(row?.signer ?? '');
    const issuer = /CN=([^,]+)/i.exec(subject)?.[1] ?? '';
    out[key] = {
      status: String(row?.status ?? 'Unknown'),
      signer: issuer.replace(/^Microsoft (Windows|Code)/i, 'Microsoft'),
    };
  }
  return out;
}

/** Pastes a `hash, family` list in. Accepts one column too. Pure, so the self test can feed it. */
function parseHashInput(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cols = line.split(/[;,\t ]+/).map((part) => part.trim()).filter(Boolean);
    const hash = cols.find((col) => /^[a-f0-9]{32,64}$/i.test(col));
    if (!hash) continue;
    const family = cols.filter((col) => col !== hash).join(' ') || at({ tr: 'İçe aktarılan imza', en: 'Imported signature' });
    out.push({ hash: hash.toLowerCase(), family: family.slice(0, 60), severity: 'high' });
  }
  return out;
}

/* ------------------------------------------------------------------ verdict */

const WEIGHT = { high: 26, medium: 9, low: 3, info: 0 };

/** Score and one-word verdict, from the finding list alone. */
function verdictFor(findings) {
  const counts = { high: 0, medium: 0, low: 0, info: 0, total: 0 };
  for (const row of findings ?? []) {
    const key = SEVERITIES.includes(row.severity) ? row.severity : 'low';
    counts[key] += 1;
    counts.total += 1;
  }
  const score = Math.max(0, 100 - counts.high * WEIGHT.high - counts.medium * WEIGHT.medium - counts.low * WEIGHT.low);
  let verdict = 'clean';
  if (counts.high) verdict = 'severe';
  else if (counts.medium >= 3) verdict = 'risk';
  else if (counts.medium || counts.low > 4) verdict = 'caution';
  return { ...counts, score, verdict };
}

/** Stable identity of a finding, used by the ignore list and by the dedupe pass. */
function signatureOf(finding) {
  const where = String(finding?.path ?? '').toLowerCase().replace(/[\\/]+$/, '');
  return `${finding?.layer ?? 'scan'}|${finding?.sig ?? finding?.title ?? '?'}|${where.slice(0, 180)}`;
}

/** Merge severity so two layers reporting one file keep the worse answer. */
const WORSE = (a, b) => (SEVERITIES.indexOf(a) <= SEVERITIES.indexOf(b) ? a : b);

/* ------------------------------------------------------------------- report */

/** Everything a stored row must not be: huge. The full report lives in memory for the session. */
function shrink(report) {
  const trimText = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').slice(0, limit);
  const rank = (row) => {
    const index = SEVERITIES.indexOf(row?.severity);
    return index < 0 ? SEVERITIES.length : index;
  };
  return {
    id: report.id,
    at: report.at,
    durationMs: report.durationMs,
    deep: Boolean(report.deep),
    partial: Boolean(report.partial),
    verdict: report.verdict,
    score: report.score,
    counts: { high: report.high ?? 0, medium: report.medium ?? 0, low: report.low ?? 0, info: report.info ?? 0, total: report.total ?? 0 },
    layers: (report.layers ?? []).map((row) => ({
      id: row.id,
      status: row.status,
      ms: row.ms,
      count: row.count,
      error: trimText(row.error, 120) || null,
    })),
    /* Worst rows first: a trimmed history that kept twelve "info" lines and lost the one high finding
       would be worse than no history at all. */
    findings: (report.findings ?? [])
      .slice()
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, BUDGET.storedFindings)
      .map((row) => ({
        layer: row.layer,
        severity: row.severity,
        /* The key is what un-hides the row, so it keeps the full length signatureOf produced. */
        key: trimText(row.key, 300),
        sig: trimText(row.sig, 90),
        title: trimText(row.title, 90),
        detail: trimText(row.detail, 180),
        path: trimText(row.path, 240),
        evidence: (row.evidence ?? []).slice(0, 2).map((line) => trimText(line, 120)),
        hint: trimText(row.hint, 140),
      })),
    ignored: report.ignored ?? 0,
    env: report.env ?? null,
  };
}

/** One finding row for the report, with every field clamped. */
function finding(layer, row) {
  const severity = SEVERITIES.includes(row.severity) ? row.severity : 'low';
  const out = {
    layer,
    severity,
    sig: String(row.sig ?? row.title ?? 'note').slice(0, 90),
    title: String(row.title ?? '').slice(0, 90),
    detail: String(row.detail ?? '').slice(0, 300),
    path: String(row.path ?? '').slice(0, 260),
    evidence: (row.evidence ?? []).slice(0, 6).map((line) => String(line).slice(0, 260)),
    hint: row.hint ? String(row.hint).slice(0, 240) : hints(layer),
    source: row.source,
  };
  /* The hide list is addressed by this key, so the renderer never has to rebuild one. */
  out.key = signatureOf(out);
  return out;
}

/** Per-layer advice, kept next to the layers so a new one comes with its own sentence. */
function hints(layer) {
  return at({
    posture: { tr: 'Eksik ayarı Windows’un kendi güvenlik ekranından aç.', en: 'Turn the missing setting back on from Windows’ own security page.' },
    signatures: { tr: 'Dosyayı açmadan veya çalıştırmadan önce yolunu doğrula.', en: 'Check where the file sits before opening or running it.' },
    startup: { tr: 'Onar sayfasındaki Başlangıç yöneticisinden kapatabilirsin.', en: 'You can switch it off in the startup manager on this page.' },
    processes: { tr: 'Süreci durdurmak için Görev Yöneticisi değil, buradaki liste kullanılır.', en: 'Stop it from the process table, not from a search.' },
    hosts: { tr: 'Kendin eklemediysen hosts dosyasını varsayılana döndür.', en: 'Restore hosts to the default if you did not add these lines.' },
    files: { tr: 'İmzasız bir ikiliyi düşük güvenilen klasörde bırakma.', en: 'Do not leave an unsigned binary sitting in a low trust folder.' },
  }[layer] ?? { tr: 'Bulguyu elle doğrula.', en: 'Verify the finding by hand.' });
}

/* ------------------------------------------------------------------- probes */

/** Never throws: an absent tool is reported as data, because a scan must still finish and say so. */
function runTool(cmd, args, timeout = 25000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 24 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        timedOut: Boolean(err?.killed),
        missing: err?.code === 'ENOENT',
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      });
    });
  });
}

const power = (script, timeout = 25000) =>
  runTool('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeout);

/** `ConvertTo-Json` hands back a bare object when there is one row. */
function jsonRows(text) {
  try {
    const parsed = JSON.parse(String(text || '').trim() || '[]');
    return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  } catch {
    return [];
  }
}

const jsonValue = (text) => {
  try {
    return JSON.parse(String(text || '').trim() || 'null');
  } catch {
    return null;
  }
};

/**
 * Every process with its image path and publisher. `Path` and `MainModule` throw for the protected
 * ones, which is caught per process so one access-denied cannot cost the whole list.
 */
async function collectProcesses() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$rows=@(Get-Process | ForEach-Object {',
    '  $p=$_; $exe=\'\'; $company=\'\'; $desc=\'\'',
    '  try { $exe=$p.Path } catch {}',
    '  try { $vi=$p.MainModule.FileVersionInfo; $company=$vi.CompanyName; $desc=$vi.FileDescription } catch {}',
    "  [pscustomobject]@{ name=$p.ProcessName; pid=$p.Id; path=$exe; company=$company; desc=$desc }",
    '})',
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await power(script, 30000);
  const seen = new Set();
  const rows = jsonRows(res.stdout)
    .map((row) => {
      const exe = String(row?.path ?? '');
      return {
        name: String(row?.name ?? ''),
        pid: Number(row?.pid) || 0,
        path: exe,
        company: String(row?.company ?? '').slice(0, 80),
        desc: String(row?.desc ?? '').slice(0, 80),
        /* A process outlives its own file all the time; the name says it, the check proves it. */
        missing: Boolean(exe) && !fs.existsSync(expand(exe)),
      };
    })
    .filter((row) => {
      if (!row.name || seen.has(row.pid)) return false;
      seen.add(row.pid);
      return true;
    });
  return { rows, failed: res.missing || res.timedOut, total: rows.length };
}

async function netstatText() {
  const res = await runTool('netstat.exe', ['-ano'], 20000);
  return res.stdout;
}

/** Task name, path and the command line each action runs. */
async function scheduledTasks() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$rows=@(Get-ScheduledTask | ForEach-Object {',
    '  $t=$_',
    '  foreach ($a in @($t.Actions)) {',
    "    [pscustomobject]@{ name=$t.TaskName; path=$t.TaskPath; state=[string]$t.State; exec=[string]$a.Execute; args=[string]$a.Arguments }",
    '  }',
    '})',
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await power(script, 45000);
  return {
    rows: jsonRows(res.stdout).map((row) => ({
      name: String(row?.name ?? ''),
      path: String(row?.path ?? '\\'),
      state: String(row?.state ?? ''),
      exec: String(row?.exec ?? ''),
      args: String(row?.args ?? ''),
    })).filter((row) => row.name),
    failed: res.missing || res.timedOut,
  };
}

async function serviceImages() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    "$rows=@(Get-CimInstance -ClassName Win32_Service | ForEach-Object { [pscustomobject]@{ name=$_.Name; display=$_.DisplayName; path=[string]$_.PathName; state=$_.State; start=$_.StartMode } })",
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await power(script, 30000);
  return {
    rows: jsonRows(res.stdout).map((row) => ({
      name: String(row?.name ?? ''),
      display: String(row?.display ?? ''),
      path: String(row?.path ?? ''),
      state: String(row?.state ?? ''),
      start: String(row?.start ?? ''),
    })).filter((row) => row.name),
    failed: res.missing || res.timedOut,
  };
}

/**
 * Authenticode state for a set of paths. The list is written to a temp file and read back inside
 * PowerShell: a scanned file name is attacker-chosen text, and this is the one place where that text
 * has to cross into a command. Paths stay data, never source.
 */
async function verifySignatures(paths) {
  const list = [...new Set((paths ?? []).map((p) => String(p ?? '').trim()).filter((p) => p && p.length < 500))];
  if (!list.length) return {};
  const file = path.join(os.tmpdir(), `novus-sig-${process.pid}-${Math.random().toString(36).slice(2)}.txt`);
  try {
    await fsp.writeFile(file, list.join('\n'), 'utf8');
  } catch {
    return {};
  }
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    `$paths=@(Get-Content -LiteralPath '${file.replace(/'/g, "''")}')`,
    '$rows=@(foreach ($p in $paths) {',
    '  $s=Get-AuthenticodeSignature -LiteralPath $p',
    "  [pscustomobject]@{ path=$p; status=[string]$s.Status; signer=[string]$s.SignerCertificate.Subject }",
    '})',
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  try {
    const res = await power(script, HARNESS ? 30000 : 90000);
    return parseSignatureList(res.stdout);
  } finally {
    fsp.rm(file, { force: true }).catch(() => {});
  }
}

/** SHA-256 of a file, guarded by size: an archive signature scan never needs a 400 MB video. */
async function sha256(file) {
  const full = expand(file);
  try {
    const stat = await fsp.stat(full);
    if (!stat.isFile() || stat.size > HASH_MAX_BYTES) return null;
    const hash = crypto.createHash('sha256');
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(full);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', resolve);
    });
    return hash.digest('hex');
  } catch {
    return null;
  }
}

/** One PowerShell pass over what Windows itself thinks its protection state is. */
async function postureSnapshot() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$out=[ordered]@{ mp=$null; av=@(); fw=@(); smb=$null; guest=$null }',
    '$mp=Get-MpComputerStatus',
    'if ($mp) { $out.mp=[ordered]@{ rtp=$mp.RealTimeProtectionEnabled; behavior=$mp.BehaviorMonitorEnabled; icsv=$mp.IoavProtectionEnabled; updated=$mp.AntivirusSignatureLastUpdated.ToString("o"); set=$mp.AntivirusSignatureVersion; rtav=$mp.QuickScanOverdue; service=[string]$mp.AMServiceEnabled } }',
    "$out.av=@(@(Get-CimInstance -Namespace 'root/SecurityCenter2' -ClassName AntiVirusProduct | ForEach-Object { [pscustomobject]@{ name=$_.displayName; state=$_.productState } }))",
    '$out.fw=@(@(Get-NetFirewallProfile | ForEach-Object { [pscustomobject]@{ name=$_.Name; on=$_.Enabled } }))',
    '$s=Get-SmbServerConfiguration; if ($s) { $out.smb=$s.EnableSMB1Protocol }',
    "$g=Get-LocalUser -Name 'Guest'; if ($g) { $out.guest=[string]$g.Enabled }",
    'ConvertTo-Json -InputObject $out -Compress',
  ].join('\n');
  const res = await power(script, HARNESS ? 20000 : 40000);
  const parsed = jsonValue(res.stdout) ?? {};
  /* Registry-backed settings are read in parallel: six `reg export` calls cost about a second. */
  const keys = SIG.postureKeys ?? {};
  const [uac, wdigest, lsa, terminal, advanced, update] = await Promise.all([
    keys.uac ? queryTree(keys.uac) : null,
    keys.wdigest ? queryTree(keys.wdigest) : null,
    keys.lsa ? queryTree(keys.lsa) : null,
    keys.terminal ? queryTree(keys.terminal) : null,
    keys.advanced ? queryTree(keys.advanced) : null,
    keys.update ? queryTree(keys.update) : null,
  ]);
  const read = (tree, name) => {
    if (!tree) return undefined;
    for (const values of tree.values()) if (values && name in values) return values[name];
    return undefined;
  };
  return {
    mp: parsed.mp ?? null,
    av: Array.isArray(parsed.av) ? parsed.av : [],
    fw: Array.isArray(parsed.fw) ? parsed.fw : [],
    smb: parsed.smb ?? null,
    guest: parsed.guest ?? null,
    reg: {
      EnableLUA: read(uac, 'EnableLUA'),
      ConsentPromptBehaviorAdmin: read(uac, 'ConsentPromptBehaviorAdmin'),
      UseLogonCredential: read(wdigest, 'UseLogonCredential'),
      RunAsPPL: read(lsa, 'RunAsPPL'),
      fDenyTSConnections: read(terminal, 'fDenyTSConnections'),
      HideFileExt: read(advanced, 'HideFileExt'),
      AUOptions: read(update, 'AUOptions'),
    },
    failed: res.missing || res.timedOut,
  };
}

/** The truth table from `posture`: a probe id, the value Windows gave, and whether that is bad. */
function postureState(id, snap) {
  const reg = snap.reg ?? {};
  const mp = snap.mp ?? null;
  const flag = (bad, detail) => ({ bad, detail });
  switch (id) {
    case 'defender-rtp': return mp ? flag(mp.rtp !== true, `RealTimeProtection=${mp.rtp ?? '?'}`) : flag(null, 'Defender not present');
    case 'defender-behavior': return mp ? flag(mp.behavior === false, `BehaviorMonitor=${mp.behavior ?? '?'}`) : flag(null, 'Defender not present');
    case 'defender-definitions': {
      if (!mp) return flag(null, 'Defender not present');
      const updated = Date.parse(String(mp.updated ?? ''));
      const age = Number.isFinite(updated) ? Math.floor((Date.now() - updated) / 86400000) : null;
      /* The property is a date, so the age is a subtraction. No date at all means "cannot judge". */
      return flag(age !== null && age > 14, age === null ? `signatureSet=${mp.set ?? '?'}` : `${age}d since definitions update`);
    }
    case 'av-registered': {
      const live = (snap.av ?? []).filter((row) => Number(row.state) && (Number(row.state) & 0x10) !== 0);
      return flag(!live.length && !mp, (snap.av ?? []).map((row) => row.name).join(', ') || 'none');
    }
    case 'firewall-profiles': {
      const off = (snap.fw ?? []).filter((row) => row.on === false).map((row) => row.name);
      return flag(off.length > 0, off.join(', ') || (snap.fw ?? []).length + ' profiles on');
    }
    case 'uac-enabled': return flag(Number(reg.EnableLUA) === 0, `EnableLUA=${reg.EnableLUA ?? 'absent'}`);
    case 'uac-prompt': return flag(Number(reg.ConsentPromptBehaviorAdmin) === 0, `ConsentPromptBehaviorAdmin=${reg.ConsentPromptBehaviorAdmin ?? 'absent'}`);
    case 'autoupdate': return flag(Number(reg.AUOptions) === 1, `AUOptions=${reg.AUOptions ?? 'not pinned by policy'}`);
    case 'wdigest': return flag(Number(reg.UseLogonCredential) === 1, `UseLogonCredential=${reg.UseLogonCredential ?? 'absent'}`);
    case 'lsa-ppl': return flag(!Number(reg.RunAsPPL), `RunAsPPL=${reg.RunAsPPL ?? 'absent'}`);
    case 'hide-file-ext': return flag(Number(reg.HideFileExt) === 1, `HideFileExt=${reg.HideFileExt ?? 'absent'}`);
    case 'rdp': return flag(Number(reg.fDenyTSConnections) === 0, `fDenyTSConnections=${reg.fDenyTSConnections ?? 'absent'}`);
    case 'guest': return flag(String(snap.guest).toLowerCase() === 'true', `Guest=${snap.guest ?? 'unknown'}`);
    case 'smb1': return flag(snap.smb === true, `EnableSMB1Protocol=${snap.smb ?? 'unknown'}`);
    default: return flag(null, 'no probe');
  }
}

/* ------------------------------------------------------------------ context */

/**
 * One scan's shared data. Each collector runs at most once and the Authenticode results are memoised
 * per path, so three layers asking about the same folder cost one PowerShell call.
 */
function makeContext({ deep }) {
  const cache = {};
  const signatures = new Map();
  let sigQuota = BUDGET.sigs;
  const ctx = {
    deep: Boolean(deep),
    harness: HARNESS,
    startedAt: Date.now(),
    processes: () => (cache.processes ??= collectProcesses()),
    tasks: () => (cache.tasks ??= scheduledTasks()),
    services: () => (cache.services ??= serviceImages()),
    startupList: () => (cache.startupList ??= startup.list()),
    netstat: () => (cache.netstat ??= netstatText().then((text) => parseNetstat(text))),
    posture: () => (cache.posture ??= postureSnapshot()),
    walk: () => (cache.walk ??= walkLowTrust()),
    hosts: () => (cache.hosts ??= readHosts()),
    /** Ask for the signature state of these paths; only the unknown ones are fetched. */
    async verify(paths) {
      const wanted = [...new Set((paths ?? []).filter(Boolean))];
      const missing = wanted.filter((p) => !signatures.has(p.toLowerCase())).slice(0, Math.max(0, sigQuota));
      if (missing.length) {
        sigQuota -= missing.length;
        const got = await verifySignatures(missing);
        for (const [key, value] of Object.entries(got)) signatures.set(key, value);
        /* Anything the batch could not answer is still remembered, so it is never asked twice. */
        for (const p of missing) if (!signatures.has(p.toLowerCase())) signatures.set(p.toLowerCase(), null);
      }
      const out = {};
      for (const p of wanted) {
        const hit = signatures.get(p.toLowerCase());
        if (hit) out[p.toLowerCase()] = hit;
      }
      return out;
    },
    hashes: new Map(),
    /** Hash a candidate at most BUDGET.hashes times per scan. */
    async hash(file) {
      const key = expand(file).toLowerCase();
      if (ctx.hashes.has(key)) return ctx.hashes.get(key);
      if (ctx.hashes.size >= BUDGET.hashes) return null;
      const value = await sha256(file);
      ctx.hashes.set(key, value);
      return value;
    },
  };
  return ctx;
}

/** hosts plus its neighbours: attributes and the services file that sits in the same folder. */
async function readHosts() {
  let text = '';
  let size = 0;
  let hidden = false;
  let system = false;
  let readOnly = false;
  try {
    text = await fsp.readFile(HOSTS_FILE, 'utf8');
    const stat = await fsp.stat(HOSTS_FILE);
    size = stat.size;
    readOnly = (stat.mode & 0o200) === 0;
  } catch { /* a machine that cannot read hosts reports that plainly */ }
  let services = { ok: false, bytes: 0, lines: 0 };
  try {
    const buf = await fsp.readFile(SERVICES_FILE, 'utf8');
    services = { ok: true, bytes: buf.length, lines: buf.split(/\r?\n/).filter(Boolean).length };
  } catch { /* not fatal */ }
  if (text) {
    const res = await power(`$i=Get-Item -LiteralPath '${HOSTS_FILE.replace(/'/g, "''")}' -Force; if ($i) { "$($i.Attributes)" }`, 15000);
    const attrs = String(res.stdout).toLowerCase();
    hidden = attrs.includes('hidden');
    system = attrs.includes('system') && !attrs.includes('systemvolume');
  }
  return { text, size, hidden, system, readOnly, services, readable: Boolean(text) };
}

/**
 * Budgeted walk of the low trust folders. Depth, file count and wall-clock are all capped, and reparse
 * points are skipped because an AppData junction can otherwise loop the walk forever.
 */
async function walkLowTrust() {
  const deadline = Date.now() + BUDGET.walkMs;
  const out = [];
  const seen = new Set();
  const queue = DIRS.lowTrust.map((dir) => ({ dir, depth: 0 })).filter((row) => fs.existsSync(row.dir));
  let walked = 0;
  let truncated = false;
  while (queue.length && walked < BUDGET.files && Date.now() < deadline) {
    const { dir, depth } = queue.shift();
    let handles;
    try {
      handles = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of handles) {
      if (walked >= BUDGET.files || Date.now() >= deadline) { truncated = true; break; }
      const full = path.join(dir, entry.name);
      walked += 1;
      if (entry.isSymbolicLink() || entry.isFIFO || entry.isSocket) continue;
      if (entry.isDirectory()) {
        if (depth < BUDGET.depth) queue.push({ dir: full, depth: depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      const stem = entry.name.toLowerCase();
      const ext = extOf(stem);
      const interesting = RANSOM_NOTES.has(stem) || RISKY_EXT.has(ext);
      if (!interesting) continue;
      const key = full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      let stat = null;
      try {
        stat = await fsp.stat(full);
      } catch { /* vanished mid-walk */ }
      out.push({
        file: full,
        name: entry.name,
        ext,
        bytes: Number(stat?.size) || 0,
        mtime: Number(stat?.mtimeMs) || 0,
        trust: pathTrust(full),
      });
      if (out.length >= BUDGET.files) { truncated = true; break; }
    }
  }
  return { rows: out, visited: walked, truncated, roots: queue.length === 0 };
}

/* ------------------------------------------------------------------- layers */

const LAYER_COPY = {
  posture: { tr: 'Duruş', en: 'Posture', desc: { tr: 'Windows’un kendi koruması açık mı?', en: 'Is Windows’ own protection switched on?' } },
  signatures: { tr: 'İmzalar', en: 'Signatures', desc: { tr: 'Bilinen zararlı ve risk aracı adları ile hash eşleşmeleri.', en: 'Known bad names, risk tools and hash matches.' } },
  startup: { tr: 'Kalıcılık', en: 'Persistence', desc: { tr: 'Açılış yerleri ve Görev Yöneticisinde görünmeyen anahtarlar.', en: 'Startup points and the keys Task Manager never shows.' } },
  processes: { tr: 'Süreçler', en: 'Processes', desc: { tr: 'Çalışan her şey: imza, yayıncı, dinlenen port.', en: 'Everything running: signature, publisher, open ports.' } },
  hosts: { tr: 'hosts', en: 'hosts', desc: { tr: 'Ad çözümleme dosyasının tutarlılığı.', en: 'Consistency of the name resolution file.' } },
  files: { tr: 'Şüpheli dosyalar', en: 'Suspicious files', desc: { tr: 'Düşük güvenilen klasörlerdeki imzasız ikililer.', en: 'Unsigned binaries inside low trust folders.' } },
};

const LAYER_IDS = Object.keys(LAYER_COPY);

/** Layer 1. */
async function layerPosture(ctx) {
  const snap = await ctx.posture();
  const findings = [];
  for (const row of SIG.posture ?? []) {
    const state = postureState(row.id, snap);
    if (state.bad === null) {
      findings.push(finding('posture', {
        severity: 'info',
        sig: `posture:${row.id}:na`,
        title: at(row.title),
        detail: at({ tr: 'Bu denetim bu makinede yanıt vermedi.', en: 'This probe did not answer on this machine.' }) + ` (${state.detail})`,
      }));
      continue;
    }
    if (!state.bad) continue;
    findings.push(finding('posture', {
      severity: row.severity,
      sig: `posture:${row.id}`,
      title: at(row.title),
      detail: `${at(row.why)} · ${state.detail}`,
    }));
  }
  const env = {
    av: (snap.av ?? []).map((row) => String(row.name ?? '')).filter(Boolean).slice(0, 6),
    defender: snap.mp ? { rtp: snap.mp.rtp === true, set: String(snap.mp.set ?? '') } : null,
    firewall: (snap.fw ?? []).map((row) => ({ name: String(row.name ?? ''), on: row.on !== false })).slice(0, 4),
    measured: true,
  };
  return { findings, counts: { checks: (SIG.posture ?? []).length }, env, partial: snap.failed };
}

/** Layer 2 — the compiled name table, the imported hashes and the local hash baseline. */
async function layerSignatures(ctx) {
  const candidates = new Map();
  const add = (file, origin) => {
    const full = expand(String(file ?? '').replace(/^"|"$/g, ''));
    if (!full || !/[\\/]/.test(full)) return;
    const key = full.toLowerCase();
    if (!candidates.has(key)) candidates.set(key, { file: full, origins: [] });
    candidates.get(key).origins.push(origin);
  };
  const [procs, tasks, services, startupList, walk] = await Promise.all([
    ctx.processes(), ctx.tasks(), ctx.services(), ctx.startupList(), ctx.deep ? ctx.walk() : Promise.resolve({ rows: [] }),
  ]);
  for (const row of procs.rows) add(row.path, 'process');
  for (const row of tasks.rows) add(row.exec, 'task');
  for (const row of services.rows) add(parseCommandline(row.path).exe, 'service');
  for (const row of startupList.entries ?? []) add(parseCommandline(row.command).exe, 'startup');
  for (const row of walk.rows ?? []) add(row.file, 'disk');

  const findings = [];
  const imported = (store.get().securityRules?.hashes ?? []);
  const compiled = SIG.knownBadHashes ?? [];
  const wanted = new Map([...imported, ...compiled].map((row) => [String(row.hash).toLowerCase(), row]));
  let hashChecks = 0;
  for (const { file, origins } of candidates.values()) {
    const hit = matchName(path.basename(file), path.dirname(file));
    if (hit.hit) {
      findings.push(finding('signatures', {
        severity: hit.severity,
        sig: hit.sig,
        title: path.basename(file),
        detail: `${hit.family ? `${hit.family} · ` : ''}${hit.reason}`,
        path: file,
        evidence: [...new Set(origins)].slice(0, 4),
      }));
      continue;
    }
    /* Only the two claims worth a read: an executable in a low trust folder, or one that wears a
       system name. Everything else stays unhashed, which is what keeps the walk inside its budget. */
    const claimsSystem = MASQUERADE_BY_NAME.get(base(file));
    const risky = RISKY_EXT.has(extOf(file)) && pathTrust(file) === 'low';
    if (!claimsSystem && !risky) continue;
    if (hashChecks >= BUDGET.hashes) continue;
    hashChecks += 1;
    const digest = await ctx.hash(file);
    if (!digest) continue;
    const known = wanted.get(digest);
    if (known) {
      findings.push(finding('signatures', {
        severity: known.severity ?? 'high',
        sig: `hash:${String(known.hash).slice(0, 12)}`,
        title: path.basename(file),
        detail: `${at({ tr: 'İmza listesindeki hash eşleşti', en: 'Hash matched the signature list' })}: ${known.family}`,
        path: file,
        evidence: [digest.slice(0, 16), ...new Set(origins)].slice(0, 4),
      }));
    } else if (claimsSystem) {
      /* Same name as a system binary, different bytes: verified without ever leaving the machine. */
      const original = path.join(SYSTEM32, path.basename(file));
      const baseline = await sha256(original);
      if (baseline && baseline !== digest) {
        findings.push(finding('signatures', {
          severity: 'high',
          sig: `hash-mismatch:${base(file)}`,
          title: path.basename(file),
          detail: at({ tr: 'Sistem ikilisiyle aynı ad, farklı içerik.', en: 'Same name as the system binary, different content.' }),
          path: file,
          evidence: [file, original],
        }));
      }
    }
  }
  return {
    findings,
    counts: { candidates: candidates.size, names: KNOWN_NAMES.size + TYPOS.size + MASQUERADES.size, imported: imported.length },
    partial: procs.failed || tasks.failed || services.failed || walk.truncated,
  };
}

/** Layer 3 — the persistence points. */
async function layerStartup(ctx) {
  const findings = [];
  const list = await ctx.startupList();
  let checked = 0;
  for (const row of list.entries ?? []) {
    checked += 1;
    const hits = checkCommand(row.name, row.command, { layer: 'startup', source: row.slot });
    for (const hit of hits) {
      findings.push(finding('startup', {
        ...hit,
        title: `${row.name} · ${row.hive}`,
        evidence: [row.command.slice(0, 240), row.enabled === false ? at({ tr: 'devre dışı', en: 'disabled' }) : at({ tr: 'etkin', en: 'enabled' })],
      }));
    }
  }
  /* The keys the startup manager does not read: IFEO, AppInit, print monitors, LSA, services. */
  const trees = new Map();
  for (const row of SIG.registry ?? []) {
    if (row.name || row.child) continue;
    if (/^HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run(Once)?$/i.test(row.key)) continue;
    let tree = trees.get(row.key);
    if (!tree) {
      tree = await queryTree(row.key);
      trees.set(row.key, tree);
    }
    checked += 1;
    for (const [key, values] of tree.entries()) {
      for (const [name, command] of Object.entries(values ?? {})) {
        if (name === '@' || typeof command !== 'string' || !command.trim()) continue;
        for (const hit of checkCommand(name, command, { layer: 'startup', source: key.split('\\').slice(-2).join('\\') })) {
          findings.push(finding('startup', {
            ...hit,
            severity: WORSE(hit.severity ?? 'low', row.severity ?? 'low'),
            title: `${at(row.why)} · ${name}`.slice(0, 90),
            detail: `${hit.detail} · ${key}`.slice(0, 300),
          }));
        }
      }
    }
  }
  /* Single named values that must hold a specific string: Winlogon Shell / Userinit, AppInit_DLLs. */
  for (const row of SIG.registry ?? []) {
    if (!row.name) continue;
    const tree = await queryTree(row.key);
    const values = tree.get(row.key.toUpperCase()) ?? new Map();
    const got = values[row.name];
    checked += 1;
    if (got === undefined) continue;
    const text = String(got).trim();
    const ok = !row.expect || text.toLowerCase().includes(String(row.expect).toLowerCase());
    if (ok && (!text || pathTrust(text) !== 'low')) continue;
    findings.push(finding('startup', {
      severity: row.severity ?? 'high',
      sig: `registry:${row.id}`,
      title: `${row.key.split('\\').slice(-1)[0]} · ${row.name}`,
      detail: `${at(row.why)} · ${row.expect ? `${at({ tr: 'beklenen', en: 'expected' })} ${row.expect}` : ''} → ${text}`.slice(0, 300),
      path: text,
      evidence: [row.key],
    }));
  }
  /* Child-key carriers: IFEO Debugger, service ImagePath, print monitors. */
  for (const row of SIG.registry ?? []) {
    if (!row.child) continue;
    const tree = await queryTree(row.key);
    checked += 1;
    let hits = 0;
    for (const [key, values] of tree.entries()) {
      const value = values?.[row.child];
      if (!value || typeof value !== 'string') continue;
      const target = parseCommandline(value).exe || value;
      const trust = pathTrust(target);
      /* Microsoft's own services and the Windows folder are the whole point of these keys; anything
         else living there is what a person wants to be told about. */
      if (trust === 'windows' && !looksRandom(base(target))) continue;
      hits += 1;
      if (hits > 12) break;
      findings.push(finding('startup', {
        severity: trust === 'low' ? 'high' : row.severity ?? 'medium',
        sig: `child:${row.id}`,
        title: `${key.split('\\').slice(-1)[0]} · ${row.child}`.slice(0, 90),
        detail: `${at(row.why)}`,
        path: target,
        evidence: [value.slice(0, 220), `${at({ tr: 'yer', en: 'location' })}: ${trust}`],
      }));
    }
  }
  const tasks = await ctx.tasks();
  for (const row of tasks.rows) {
    if (String(row.path ?? '').toUpperCase().startsWith('\\MICROSOFT\\WINDOWS')) continue;
    const line = `${row.exec} ${row.args}`.trim();
    checked += 1;
    for (const hit of checkCommand(row.name, line, { layer: 'startup', source: 'task' })) {
      findings.push(finding('startup', {
        ...hit,
        title: `${row.path.replace(/\\+$/, '')}\\${row.name}`.slice(0, 90),
        detail: `${hit.detail} · ${row.state}`,
      }));
    }
  }
  return { findings, counts: { checked }, partial: tasks.failed };
}

/** Layer 4. */
async function layerProcesses(ctx) {
  const [procs, net] = await Promise.all([ctx.processes(), ctx.netstat()]);
  const unknown = procs.rows.filter((row) => {
    const name = String(row.name ?? '').toLowerCase();
    return !PROCESS_NAMES.windows.has(name) && !PROCESS_NAMES.apps.has(name) && !PROCESS_NAMES.security.has(name) && !PROCESS_NAMES.pathless.has(name);
  });
  const signatures = await ctx.verify(unknown.map((row) => row.path));
  const findings = [];
  const buckets = { unmatched: 0, windows: 0, app: 0, security: 0, kernel: 0 };
  for (const row of procs.rows) {
    const classified = classifyProcess(row, { listening: net.listening, signatures });
    buckets[classified.bucket.split(':')[0]] = (buckets[classified.bucket.split(':')[0]] ?? 0) + 1;
    for (const hit of classified.findings) {
      findings.push(finding('processes', {
        ...hit,
        evidence: [...(hit.evidence ?? []), `pid ${classified.pid}`].slice(0, 4),
      }));
    }
  }
  return {
    findings,
    counts: { total: procs.total, unmatched: buckets.unmatched ?? 0, listeners: net.rows.length, ...buckets },
    partial: procs.failed,
  };
}

/** Layer 5. */
async function layerHosts(ctx) {
  const data = await ctx.hosts();
  if (!data.readable) {
    return {
      findings: [finding('hosts', {
        severity: 'low',
        sig: 'hosts-unreadable',
        title: at({ tr: 'hosts okunamadı', en: 'hosts could not be read' }),
        detail: HOSTS_FILE,
      })],
      counts: { entries: 0 },
      partial: true,
    };
  }
  const info = diffHosts(data.text, { file: HOSTS_FILE, size: data.size, hidden: data.hidden, system: data.system });
  const findings = info.findings.map((row) => finding('hosts', row));
  if (data.readOnly) {
    findings.push(finding('hosts', {
      severity: 'info',
      sig: 'hosts-readonly',
      title: at({ tr: 'hosts salt okunur işaretli', en: 'hosts is marked read-only' }),
      detail: at({ tr: 'Bir program yazamıyor olabilir; kendin kilitlediysen normal.', en: 'A program may not be able to write it; normal if you locked it yourself.' }),
    }));
  }
  if (!data.services.ok) {
    findings.push(finding('hosts', {
      severity: 'medium',
      sig: 'services-file-missing',
      title: at({ tr: 'drivers\\etc\\services dosyası yok', en: 'drivers\\etc\\services is missing' }),
      detail: SERVICES_FILE,
    }));
  } else if (data.services.lines < 20) {
    findings.push(finding('hosts', {
      severity: 'high',
      sig: 'services-file-tampered',
      title: at({ tr: 'services dosyası kırpılmış', en: 'the services file has been cut down' }),
      detail: `${data.services.lines} ${at({ tr: 'satır', en: 'lines' })}`,
    }));
  }
  return { findings, counts: { entries: info.entries, blocked: info.blocked, redirected: info.redirected.length, lines: info.lines, bytes: info.bytes }, partial: false };
}

/** Layer 6. */
async function layerFiles(ctx) {
  const walk = await ctx.walk();
  const execs = walk.rows.filter((row) => RISKY_EXT.has(row.ext)).slice(0, BUDGET.sigs);
  const signatures = await ctx.verify(execs.map((row) => row.file));
  const findings = [];
  const fresh = Date.now() - 72 * 3600 * 1000;
  for (const row of walk.rows) {
    const stem = row.name.toLowerCase();
    if (RANSOM_NOTES.has(stem)) {
      findings.push(finding('files', {
        severity: 'high',
        sig: 'ransom-note',
        title: row.name,
        detail: at({ tr: 'Fidye notu adıyla bilinen dosya.', en: 'A file known by a ransom-note name.' }),
        path: row.file,
        evidence: [row.file],
      }));
      continue;
    }
    const named = matchName(row.name, path.dirname(row.file));
    if (named.hit) {
      findings.push(finding('files', {
        severity: named.severity,
        sig: named.sig,
        title: row.name,
        detail: `${named.family ? `${named.family} · ` : ''}${named.reason}`,
        path: row.file,
        evidence: [row.file],
      }));
      continue;
    }
    const double = patternOf('double-ext');
    if (double?.test(row.name)) {
      findings.push(finding('files', {
        severity: 'high',
        sig: 'pattern:double-ext',
        title: row.name,
        detail: at(patternReason('double-ext')),
        path: row.file,
        evidence: [row.file],
      }));
      continue;
    }
    if (row.trust !== 'low' || !RISKY_EXT.has(row.ext)) continue;
    const sig = signatures[row.file.toLowerCase()] ?? null;
    const unsigned = !sig || String(sig.status).toLowerCase() !== 'valid';
    if (COVERT_EXT.has(row.ext)) {
      findings.push(finding('files', {
        severity: 'medium',
        sig: `covert-ext:${row.ext}`,
        title: row.name,
        detail: at({ tr: `Düşük güvenilen klasörde .${row.ext} uzantılı dosya.`, en: `A .${row.ext} file sitting in a low trust folder.` }),
        path: row.file,
        evidence: [row.file],
      }));
    } else if (unsigned && looksRandom(stem)) {
      findings.push(finding('files', {
        severity: row.mtime && row.mtime > fresh ? 'high' : 'medium',
        sig: 'random-low-trust',
        title: row.name,
        detail: at({ tr: 'Anlamsız ad, imzasız, yeni üretilmiş.', en: 'Meaningless name, unsigned, recently created.' }),
        path: row.file,
        evidence: [row.file, `${row.bytes} B`, `signature: ${sig?.status ?? '—'}`],
      }));
    } else if (unsigned && ['exe', 'scr', 'dll'].includes(row.ext) && row.mtime > fresh && row.bytes < 4 * 1024 * 1024) {
      findings.push(finding('files', {
        severity: 'medium',
        sig: 'fresh-unsigned-binary',
        title: row.name,
        detail: at({ tr: 'Son 72 saatte yazılmış imzasız ikili.', en: 'An unsigned binary written in the last 72 hours.' }),
        path: row.file,
        evidence: [row.file, `${row.bytes} B`],
      }));
    }
  }
  return {
    findings,
    counts: { visited: walk.visited, risky: walk.rows.length, verified: Object.keys(signatures).length },
    partial: walk.truncated,
  };
}

const LAYER_RUNNERS = {
  posture: layerPosture,
  signatures: layerSignatures,
  startup: layerStartup,
  processes: layerProcesses,
  hosts: layerHosts,
  files: layerFiles,
};

/* ------------------------------------------------------------------- public */

function layerList() {
  return LAYER_IDS.map((id) => ({ id, label: at(LAYER_COPY[id]), desc: at(LAYER_COPY[id].desc) }));
}

function catalogueStats() {
  return {
    version: SIG.version,
    updated: SIG.updated,
    names: KNOWN_NAMES.size,
    masquerades: MASQUERADES.size,
    typos: TYPOS.size,
    ransomNotes: RANSOM_NOTES.size,
    registry: (SIG.registry ?? []).length,
    posture: (SIG.posture ?? []).length,
    knownProcessNames: PROCESS_NAMES.windows.size + PROCESS_NAMES.apps.size + PROCESS_NAMES.security.size,
    offline: true,
  };
}

function rules() {
  const data = store.get();
  return {
    hashes: (data.securityRules?.hashes ?? []).length,
    ignored: (data.securityRules?.ignored ?? []).length,
    hashList: (data.securityRules?.hashes ?? []).slice(0, 20),
  };
}

/** The one scan at a time; a second request joins the first instead of starting another walk. */
let running = null;

/**
 * "Since last scan" diff (1.2.0): compares two stored rows finding by finding. Only layers both
 * scans actually ran (and neither failed) are compared, so a one-layer scan never reports every
 * other layer's finding as resolved. Pure: reads nothing, writes nothing.
 */
function diffReports(previous, current) {
  const findingsOf = (row) => (Array.isArray(row?.findings) ? row.findings : []);
  const idOf = (row) => String(row?.key || signatureOf(row));
  const doneLayers = (row) => new Set(
    (Array.isArray(row?.layers) ? row.layers : [])
      .filter((item) => item?.id && item.status !== 'failed')
      .map((item) => item.id),
  );
  const prevLayers = previous ? doneLayers(previous) : new Set();
  const currLayers = current ? doneLayers(current) : new Set();
  const shared = new Set([...currLayers].filter((id) => prevLayers.has(id)));
  const comparable = Boolean(previous?.at) && Boolean(current?.at) && shared.size > 0;
  const base = {
    comparable,
    since: previous?.at ?? 0,
    previousId: previous?.id ?? null,
    latestId: current?.id ?? '',
    layers: [...shared].sort(),
    added: 0,
    resolved: 0,
    newKeys: [],
    resolvedKeys: [],
  };
  if (!comparable) return base;
  const scope = (row) => findingsOf(row).filter((item) => shared.has(item?.layer));
  const prevRows = scope(previous);
  const currRows = scope(current);
  const prevIds = new Set(prevRows.map(idOf));
  const currIds = new Set(currRows.map(idOf));
  const fresh = currRows.filter((row) => !prevIds.has(idOf(row)));
  const gone = prevRows.filter((row) => !currIds.has(idOf(row)));
  return {
    ...base,
    added: fresh.length,
    resolved: gone.length,
    newKeys: fresh.slice(0, 60).map(idOf),
    resolvedKeys: gone.slice(0, 60).map(idOf),
  };
}

function diffOf(log) {
  /* Defender hızlı tarama satırları aynı geçmiş kuyruğunu paylaşır (src/main/defender.js);
     "son taramadan beri" farkı yalnızca katmanlı taramalar arasında hesaplanır. */
  const list = (Array.isArray(log) ? log : []).filter((row) => row && row.kind !== 'defender');
  return diffReports(list[1] ?? null, list[0] ?? null);
}

function status() {
  const data = store.get();
  const log = data.securityLog ?? [];
  return {
    last: log[0] ?? null,
    diff: diffOf(log),
    running: Boolean(running),
    layers: layerList(),
    catalogue: catalogueStats(),
    rules: rules(),
    harness: HARNESS,
  };
}

/** A second request while one is in flight joins it instead of starting another walk. */
async function scan({ ids, deep = false, onProgress } = {}) {
  if (running) return { ...(await running.promise), joined: true };
  const chosen = (Array.isArray(ids) && ids.length ? ids : LAYER_IDS).filter((id) => LAYER_RUNNERS[id]);
  const ctx = makeContext({ deep });
  const started = Date.now();
  const job = (async () => {
    const layers = [];
    const all = [];
    let env = null;
    let partial = false;
    let step = 0;
    for (const id of chosen) {
      step += 1;
      onProgress?.({ step, total: chosen.length, layer: id, label: at(LAYER_COPY[id]), status: 'running' });
      const began = Date.now();
      let result = null;
      let state = 'done';
      try {
        result = await LAYER_RUNNERS[id](ctx);
        if (result?.partial) state = 'partial';
      } catch (err) {
        state = 'failed';
        result = { findings: [], counts: {}, error: String(err?.message ?? err).slice(0, 200) };
      }
      const rows = result?.findings ?? [];
      all.push(...rows);
      env = result?.env ?? env;
      partial = partial || Boolean(result?.partial);
      layers.push({ id, status: state, ms: Date.now() - began, count: rows.length, error: result?.error ?? null, counts: result?.counts ?? {} });
      onProgress?.({ step, total: chosen.length, layer: id, label: at(LAYER_COPY[id]), status: state, count: rows.length });
    }
    /* Same file, two layers: keep the worst severity and one copy of the rest. */
    const merged = new Map();
    for (const row of all) {
      const key = signatureOf(row);
      const prev = merged.get(key);
      if (!prev) { merged.set(key, row); continue; }
      prev.severity = WORSE(prev.severity, row.severity);
      prev.evidence = [...new Set([...(prev.evidence ?? []), ...(row.evidence ?? [])])].slice(0, 6);
      prev.layers = [...new Set([prev.layer, row.layer])];
    }
    const ignoredList = store.get().securityRules?.ignored ?? [];
    let ignored = 0;
    const kept = [];
    for (const row of merged.values()) {
      if (ignoredList.includes(row.sig) || ignoredList.includes(signatureOf(row))) { ignored += 1; continue; }
      kept.push(row);
    }
    kept.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || String(a.layer).localeCompare(String(b.layer)));
    const trimmed = kept.slice(0, BUDGET.findings);
    const verdict = verdictFor(trimmed);
    const report = {
      id: `scan-${started}`,
      at: started,
      durationMs: Date.now() - started,
      deep: Boolean(deep),
      partial,
      layers,
      findings: trimmed,
      ignored,
      env,
      signature: catalogueStats(),
      ...verdict,
    };
    const stored = shrink(report);
    store.update((data) => {
      data.securityLog = [stored, ...(data.securityLog ?? [])].slice(0, SEC_LOG_MAX);
    });
    return { ok: true, report, stored, status: status() };
  })();
  running = { promise: job };
  try {
    return await job;
  } finally {
    running = null;
  }
}

async function history() {
  return { log: store.get().securityLog ?? [], status: status() };
}

async function clearHistory() {
  store.update((data) => {
    data.securityLog = [];
  });
  return { ok: true, log: [], status: status() };
}

async function ignore(signature) {
  const sig = String(signature ?? '').slice(0, 260);
  if (!sig) return { error: at({ tr: 'Bulgu kimliği yok.', en: 'No finding identity given.' }) };
  store.update((data) => {
    const list = data.securityRules?.ignored ?? [];
    data.securityRules = { ...data.securityRules, ignored: [...new Set([...list, sig])].slice(0, 200) };
  });
  return { ok: true, status: status() };
}

async function unignore(signature) {
  const sig = String(signature ?? '');
  store.update((data) => {
    const list = (data.securityRules?.ignored ?? []).filter((row) => row !== sig);
    data.securityRules = { ...data.securityRules, ignored: list };
  });
  return { ok: true, status: status() };
}

async function clearIgnored() {
  store.update((data) => {
    data.securityRules = { hashes: data.securityRules?.hashes ?? [], ignored: [] };
  });
  return { ok: true, status: status() };
}

/** Pasted `sha256, family` lines become catalogue entries. No download, ever. */
async function importHashes(text) {
  const rows = parseHashInput(text);
  if (!rows.length) return { error: at({ tr: 'Hiç geçerli hash bulunamadı.', en: 'No usable hash was found.' }), added: 0, status: status() };
  store.update((data) => {
    const before = data.securityRules?.hashes ?? [];
    const byHash = new Map(before.map((row) => [String(row.hash).toLowerCase(), row]));
    for (const row of rows) byHash.set(row.hash, row);
    data.securityRules = { hashes: [...byHash.values()].slice(0, 500), ignored: data.securityRules?.ignored ?? [] };
  });
  return { ok: true, added: rows.length, status: status() };
}

async function clearHashes() {
  store.update((data) => {
    data.securityRules = { hashes: [], ignored: data.securityRules?.ignored ?? [] };
  });
  return { ok: true, status: status() };
}

module.exports = {
  /* pure mappers, exported for src/main/selftest.js */
  pathTrust,
  entropy,
  looksRandom,
  matchName,
  parseCommandline,
  checkCommand,
  diffHosts,
  classifyProcess,
  parseNetstat,
  parseSignatureList,
  parseHashInput,
  verdictFor,
  signatureOf,
  shrink,
  diffReports,
  diffOf,
  postureState,
  expand,
  SIG,
  DIRS,
  BUDGET,
  /* scan surface */
  layerList,
  LAYER_IDS,
  LAYER_RUNNERS,
  catalogueStats,
  status,
  scan,
  history,
  clearHistory,
  ignore,
  unignore,
  clearIgnored,
  importHashes,
  clearHashes,
};
