'use strict';

/**
 * Kurulu uygulamalar yöneticisi (1.3.0).
 *
 * Üç Uninstall kayıt kökü okunur: makine (64 bit), makine (32 bit / WOW6432Node) ve kullanıcı.
 * Kayıtlar `reg export` ile UTF-16LE okunduğu için Türkçe adlar bozulmaz (src/main/win/registry.js).
 * Güncelleme satırları (`ParentKeyName`, `ReleaseType`) ve `SystemComponent=1` bileşenleri elenir;
 * kalan her satır ad, sürüm, yayıncı, kurulum tarihi, boyut ve kaldırılabilirlik bilgisini taşır.
 *
 * `uninstall` yalnızca tarama sırasında bellekte tutulan kimlikten çalışır: renderer bir komut
 * gönderemez, yalnızca listede gördüğü kimliği ve `confirm: true` bayrağını iletir. Komut kayıt
 * defterindeki `UninstallString` / `QuietUninstallString` değeridir; MSI çağrılarında `/I` → `/X`
 * çevrilir ki doğrudan kaldırma akışı açılsın. Kaldırıcı ayrı bir süreç olarak başlatılır ve
 * bitmesi beklenmez — kendi penceresini gösterir, kullanıcı onayı orada da sorulur.
 */

const { spawn } = require('node:child_process');
const { queryTree } = require('./win/registry');
const lang = require('./lang');

const ROOTS = [
  { key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', scope: 'machine' },
  { key: 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', scope: 'machine' },
  { key: 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', scope: 'user' },
];

/** Güncelleme / yama paketleri: kaldırılabilir uygulama değiller. */
const SKIP_RELEASE = /(update|güncelleme|hotfix|security|güvenlik|service pack)/i;
const TTL = 60_000;

let cache = { at: 0, data: null };
/** id → { key, name, cmd, quiet } — yalnızca bu modülün içinde, IPC'ye kapalı. */
let registry = new Map();
let inflight = null;

function hashId(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0');
}

function str(values, name) {
  const raw = values?.[name];
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
}

function num(values, name) {
  const raw = values?.[name];
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === 'string') {
    const parsed = Number(raw.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** `20240115` → `2024-01-15`; geçersizse boş dizge. */
function isoDate(raw) {
  const text = String(raw ?? '').trim();
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (!match) return '';
  const [, y, m, d] = match;
  const month = Number(m);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  return `${y}-${m}-${d}`;
}

/**
 * Bir Uninstall ağacını satırlara çevirir (saf fonksiyon; selftest kendi örnek ağacını verir).
 * @returns {{rows: object[], refs: Array<{id:string, key:string, name:string, cmd:string, quiet:string}>}}
 */
function rowsFromTree(tree, scope = 'machine') {
  const rows = [];
  const refs = [];
  if (!tree || typeof tree.entries !== 'function') return { rows, refs };
  for (const [key, values] of tree) {
    if (!values) continue;
    const name = str(values, 'DisplayName');
    if (!name) continue;
    if (num(values, 'SystemComponent') === 1) continue;
    if (str(values, 'ParentKeyName')) continue;
    const release = str(values, 'ReleaseType');
    if (release && SKIP_RELEASE.test(release)) continue;
    const cmd = str(values, 'UninstallString');
    const quiet = str(values, 'QuietUninstallString');
    const kind = /msiexec/i.test(cmd || quiet) ? 'msi' : cmd || quiet ? 'exe' : 'none';
    const id = `inst:${hashId(String(key).toLowerCase())}`;
    rows.push({
      id,
      name: name.slice(0, 160),
      version: str(values, 'DisplayVersion').slice(0, 60),
      publisher: str(values, 'Publisher').slice(0, 120),
      installDate: isoDate(str(values, 'InstallDate')),
      sizeKb: Math.max(0, Math.round(num(values, 'EstimatedSize'))),
      scope: scope === 'user' ? 'user' : 'machine',
      kind,
      uninstallable: Boolean(cmd || quiet),
    });
    refs.push({ id, key: String(key), name, cmd, quiet });
  }
  return { rows, refs };
}

/** Kayıtlı Uninstall ağaçlarını okuyup satırları ada göre sıralar. 60 saniye önbelleklenir. */
async function list({ force = false } = {}) {
  if (!force && cache.data && Date.now() - cache.at < TTL) return cache.data;
  if (inflight) return inflight;
  inflight = (async () => {
    const trees = await Promise.all(ROOTS.map((root) => queryTree(root.key)));
    const seen = new Set();
    const nextRegistry = new Map();
    const rows = [];
    ROOTS.forEach((root, index) => {
      const { rows: found, refs } = rowsFromTree(trees[index], root.scope);
      const byId = new Map(refs.map((ref) => [ref.id, ref]));
      for (const row of found) {
        const dedupe = `${row.name.toLocaleLowerCase()}|${row.version.toLocaleLowerCase()}|${row.publisher.toLocaleLowerCase()}`;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        const ref = byId.get(row.id);
        if (ref) {
          nextRegistry.set(row.id, ref);
          rows.push(row);
        }
      }
    });
    rows.sort((a, b) => a.name.localeCompare(b.name, 'tr') || a.version.localeCompare(b.version, 'tr'));
    registry = nextRegistry;
    const data = { items: rows, total: rows.length, scanAt: Date.now() };
    cache = { at: Date.now(), data };
    return data;
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/** Kayıt defterindeki komutu çalıştırılabilir kaldırma biçimine çevirir (MSI /I → /X). */
function uninstallCommand(ref, preferQuiet = false) {
  const first = preferQuiet ? ref?.quiet || ref?.cmd : ref?.cmd || ref?.quiet;
  let command = String(first || '').trim();
  if (!command) return '';
  if (/msiexec/i.test(command) && !/\/x\b/i.test(command)) {
    command = command.replace(/\/i\b/i, '/x');
  }
  return command;
}

/**
 * Onaylı kaldırma: yalnızca taranmış kimlik kabul edilir ve komut kayıt defterinden gelir.
 * @returns {Promise<{ok?: boolean, id?: string, name?: string, error?: string}>}
 */
async function uninstall({ id, confirm } = {}) {
  if (typeof id !== 'string' || !id) return { error: lang.t('ins.missing') };
  if (confirm !== true) return { error: lang.t('ins.confirmRequired') };
  let ref = registry.get(id);
  if (!ref) {
    await list({ force: true });
    ref = registry.get(id);
  }
  if (!ref) return { error: lang.t('ins.missing') };
  const upper = ref.key.toUpperCase();
  if (!ROOTS.some((root) => upper.startsWith(`${root.key.toUpperCase()}\\`))) return { error: lang.t('ins.missing') };
  const command = uninstallCommand(ref);
  if (!command) return { error: lang.t('ins.noUninstall') };

  try {
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `"${command}"`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    return { error: lang.t('ins.launchFailed') };
  }
  /* Liste bayatlamasın: bir sonraki tarama kayıtları baştan okur. */
  cache = { at: 0, data: null };
  return { ok: true, id: ref.id ?? id, name: ref.name };
}

module.exports = { list, uninstall, rowsFromTree, isoDate, uninstallCommand, ROOTS };
