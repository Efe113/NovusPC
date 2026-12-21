'use strict';

/**
 * App & game launcher (0.5.0).
 *
 * Scans the two Start Menu "Programs" trees (resolving .lnk targets with the
 * WScript.Shell COM object in one PowerShell pass) plus installed Steam games from
 * `libraryfolders.vdf` / `appmanifest_*.acf`. The scan is cached for a minute.
 *
 * `openApp(id)` only opens ids that came from that scan: .lnk shortcuts under the
 * Start Menu trees (re-checked against the root path), http(s)/steam .url entries,
 * and `steam://rungameid/<appid>` for Steam titles. The renderer never sends paths.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { shell } = require('electron');
const { queryTree } = require('./win/registry');

const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const PROGRAM_DATA = process.env.ProgramData || 'C:\\ProgramData';

const START_DIRS = [
  { dir: path.join(ROAMING, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), scope: 'user' },
  { dir: path.join(PROGRAM_DATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), scope: 'common' },
];

/** Shortcuts whose names clearly point at docs/uninstallers are noise in a launcher. */
const SKIP_NAME = /(uninstall|kaldır|readme|beni oku|release notes|sürüm not|license|lisans|website|web sitesi|documentation|belgeler|kılavuz|\bhelp\b|yardım)/i;
const SKIP_STEAM = /(redistributable|proton|steamworks|steam linux runtime|steamvr)/i;

const SCAN_TTL = 60_000;
let cache = { at: 0, data: null };
let registry = new Map();
let inflight = null;

function hashId(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0');
}

function execPowerShell(script, timeout = 30000) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      resolve({ text: (stdout || '').trim(), failed: Boolean(err) });
    });
  });
}

function startGroup(rel) {
  const parts = String(rel || '').split(/[\\/]/).filter(Boolean);
  return parts.length > 1 ? parts[0] : 'Diğer';
}

/** Resolve every Start Menu shortcut in one COM pass; returns raw rows. */
async function readStartMenuRows() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$sh=New-Object -ComObject WScript.Shell',
    '$dirs=@("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs","$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs")',
    '$out=@()',
    'foreach($d in $dirs){',
    '  if(!(Test-Path -LiteralPath $d)){ continue }',
    "  $files=Get-ChildItem -LiteralPath $d -Recurse -File | Where-Object { $_.Extension -ieq '.lnk' -or $_.Extension -ieq '.url' }",
    '  foreach($f in $files){',
    "    $target=''; $argline=''; $icon=''",
    '    try {',
    "      if($f.Extension -ieq '.lnk'){ $s=$sh.CreateShortcut($f.FullName); $target=$s.TargetPath; $argline=$s.Arguments; $icon=$s.IconLocation }",
    "      else { $lines=Get-Content -LiteralPath $f.FullName; $u=$lines | Where-Object { $_ -match '^URL=' } | Select-Object -First 1; if($u){ $target=$u.Substring(4) }; $ic=$lines | Where-Object { $_ -match '^IconFile=' } | Select-Object -First 1; if($ic){ $icon=$ic.Substring(9) } }",
    '    } catch {}',
    "    $rel=$f.FullName.Substring($d.Length).TrimStart('\\')",
    '    $out+=[pscustomobject]@{ name=$f.BaseName; path=$f.FullName; rel=$rel; target=[string]$target; args=[string]$argline; icon=[string]$icon }',
    '  }',
    '}',
    'ConvertTo-Json -InputObject $out -Compress -Depth 4',
  ].join('\n');
  const res = await execPowerShell(script);
  if (!res.text) return [];
  try {
    const parsed = JSON.parse(res.text);
    return (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean);
  } catch {
    return [];
  }
}

async function scanStartMenu() {
  const rows = await readStartMenuRows();
  const roots = START_DIRS.map((entry) => path.resolve(entry.dir).toLowerCase());
  const apps = [];
  const seen = new Set();
  for (const row of rows) {
    const name = String(row.name || '').trim();
    const file = String(row.path || '');
    const target = String(row.target || '').trim();
    if (!name || !file || !target) continue;
    if (SKIP_NAME.test(name)) continue;
    const resolved = path.resolve(file);
    const lowered = resolved.toLowerCase();
    const rootIndex = roots.findIndex((root) => lowered.startsWith(`${root}${path.sep}`));
    if (rootIndex === -1) continue;
    const isUrl = /\.url$/i.test(resolved);
    if (isUrl && !/^(https?:|steam:)/i.test(target)) continue;
    const id = `sm:${hashId(lowered)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    apps.push({
      id,
      name,
      source: 'startmenu',
      scope: START_DIRS[rootIndex].scope,
      group: startGroup(String(row.rel || '').split(/[\\/]/).slice(1).join('\\')),
      kind: isUrl ? 'url' : 'shortcut',
      path: resolved,
      target,
      args: String(row.args || ''),
    });
  }
  return apps;
}

/** Pure parser for Steam's `libraryfolders.vdf` (every `"path" "…"` pair). */
function parseLibraryFolders(text) {
  const out = [];
  const re = /"path"\s+"((?:[^"\\]|\\.)*)"/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const value = match[1].replace(/\\\\/g, '\\');
    if (value) out.push(value);
  }
  return [...new Set(out)];
}

/** Pure parser for one `appmanifest_<id>.acf`: appid, name, SizeOnDisk. */
function parseAppManifest(text) {
  const pick = (field) => {
    const re = new RegExp(`"${field}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'i');
    const match = re.exec(String(text || ''));
    return match ? match[1] : null;
  };
  const appid = pick('appid');
  const name = pick('name');
  if (!appid || !name || !/^\d+$/.test(appid)) return null;
  return { appid, name, size: Number(pick('SizeOnDisk')) || 0 };
}

async function findSteamDir() {
  const [hkcu, hklm] = await Promise.all([
    queryTree('HKCU\\Software\\Valve\\Steam'),
    queryTree('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam'),
  ]);
  const fromUser = hkcu.get('HKCU\\SOFTWARE\\VALVE\\STEAM')?.SteamPath;
  const fromMachine = hklm.get('HKLM\\SOFTWARE\\WOW6432NODE\\VALVE\\STEAM')?.InstallPath;
  return typeof fromUser === 'string' && fromUser ? fromUser : typeof fromMachine === 'string' && fromMachine ? fromMachine : null;
}

async function scanSteam() {
  const steamDir = await findSteamDir();
  if (!steamDir || !fs.existsSync(steamDir)) return { found: false, games: [] };
  const libraries = new Set([steamDir]);
  const vdfFile = path.join(steamDir, 'steamapps', 'libraryfolders.vdf');
  try {
    for (const lib of parseLibraryFolders(await fsp.readFile(vdfFile, 'utf8'))) libraries.add(lib);
  } catch { /* single-library install */ }

  const games = [];
  const seen = new Set();
  for (const library of libraries) {
    const steamapps = path.join(library, 'steamapps');
    let names = [];
    try {
      names = await fsp.readdir(steamapps);
    } catch {
      continue;
    }
    for (const file of names.filter((entry) => /^appmanifest_\d+\.acf$/i.test(entry))) {
      try {
        const info = parseAppManifest(await fsp.readFile(path.join(steamapps, file), 'utf8'));
        if (!info || seen.has(info.appid)) continue;
        if (info.appid === '228980' || SKIP_STEAM.test(info.name)) continue;
        seen.add(info.appid);
        games.push({
          id: `steam:${info.appid}`,
          name: info.name,
          source: 'steam',
          scope: 'user',
          group: 'Steam',
          kind: 'steam',
          appid: info.appid,
          target: `steam://rungameid/${info.appid}`,
          size: info.size,
        });
      } catch { /* unreadable manifest — skip */ }
    }
  }
  return { found: true, games };
}

/** Scan Start Menu + Steam. Cached for 60 s unless `force` is set. */
async function scanApps({ force = false } = {}) {
  if (!force && cache.data && Date.now() - cache.at < SCAN_TTL) return cache.data;
  if (inflight) return inflight;
  inflight = (async () => {
    const [start, steam] = await Promise.all([scanStartMenu(), scanSteam()]);
    const byId = new Map();
    for (const item of [...steam.games, ...start]) byId.set(item.id, item);
    registry = new Map(byId);
    const apps = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    const data = {
      apps,
      total: apps.length,
      steamFound: steam.found,
      steamCount: steam.games.length,
      scanAt: Date.now(),
    };
    cache = { at: Date.now(), data };
    return data;
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/** Open one scanned entry by id. The path never comes from the renderer. */
async function openApp({ id } = {}) {
  if (typeof id !== 'string' || !id) return { error: 'Uygulama belirtilmedi.' };
  let entry = registry.get(id);
  if (!entry) {
    await scanApps();
    entry = registry.get(id);
  }
  if (!entry) return { error: 'Uygulama bulunamadı; listeyi yeniden taramayı dene.' };

  if (entry.kind === 'steam') {
    await shell.openExternal(`steam://rungameid/${entry.appid}`);
    return { ok: true, name: entry.name };
  }
  if (entry.kind === 'url') {
    if (!/^(https?:|steam:)/i.test(entry.target)) return { error: 'Desteklenmeyen bağlantı türü.' };
    await shell.openExternal(entry.target);
    return { ok: true, name: entry.name };
  }

  // Shortcut: must still sit under one of the Start Menu roots and still exist.
  const resolved = path.resolve(entry.path);
  const lowered = resolved.toLowerCase();
  const allowed = START_DIRS.some(({ dir }) => lowered.startsWith(`${path.resolve(dir).toLowerCase()}${path.sep}`));
  if (!allowed || !/\.(lnk|url)$/i.test(resolved)) return { error: 'Kısayol izin verilen klasörde değil.' };
  if (!fs.existsSync(resolved)) return { error: 'Kısayol artık mevcut değil.' };
  const err = await shell.openPath(resolved);
  if (err) return { error: err };
  return { ok: true, name: entry.name };
}

/* ------------------------------------------------- game library (0.7.0) */

/** Groups and names that reliably mean "this is a game", not a utility. */
const GAME_GROUP = /^(oyun|games?|steam|epic games|ea app|battle\.net|gog|riot games|minecraft|rockstar games)/i;
const GAME_NAME = /\b(gta|grand theft|counter-strike|cs2|csgo|dota|fortnite|valorant|league of legends|minecraft|rust|apex|warzone|call of duty|cyberpunk|elden ring|witcher|palworld|helldivers|baldur|euro ?truck|fifa|ea fc|nba|need for speed|assassin|far cry|tomb raider|resident evil|silent|halo|doom|quake|rocket league|team fortress|terraria|valheim|satisfactory|factorio|rimworld|project zomboid|the sims|cities skylines|age of empires|total war|steep|rainbow six|escape from tarkov|pubg|free fire|crossfire|zula|momento|nosgoth|metin2|flyff)/i;

/** Pure filter so the self test can feed canned app rows. */
function gamesOf(apps = []) {
  return apps.filter((app) => {
    if (!app || app.kind === 'url') return false;
    if (app.source === 'steam') return true;
    const text = `${app.group ?? ''} ${app.name ?? ''}`;
    if (SKIP_NAME.test(app.name ?? '')) return false;
    return GAME_GROUP.test(String(app.group ?? '')) || GAME_NAME.test(text);
  });
}

/** Launcher scan narrowed to games; same cache, same id contract as openApp. */
async function listGames(options = {}) {
  const scan = await scanApps(options);
  const games = gamesOf(scan.apps);
  return { games, total: games.length, scanAt: scan.scanAt, steamFound: scan.steamFound };
}

module.exports = {
  scanApps,
  openApp,
  gamesOf,
  listGames,
  parseLibraryFolders,
  parseAppManifest,
  START_DIRS,
};
