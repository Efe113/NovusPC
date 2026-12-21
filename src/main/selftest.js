'use strict';

/**
 * In-app self test: `npx electron . --selftest`
 * Runs against an isolated userData dir so it never touches real saved links.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, Menu, screen } = require('electron');
const links = require('./links');
const store = require('./store');
const cleaner = require('./cleaner');
const { detectBrowsers } = require('./browsers');
const { buildArgv, normalizeUrl } = require('./opener');
const { buildUrl, interpretInput, DEFAULT_ENGINES, CATEGORIES, parseQuery, buildSearchSteps, validateEngine } = require('./engines');
const stream = require('./novus-stream');
const startup = require('./startup');
const procs = require('./procs');
const apps = require('./apps');
const disk = require('./disk');
const gpu = require('./gpu');
const profiles = require('./profiles');
const schedule = require('./schedule');
const netdiag = require('./netdiag');
const health = require('./health');
const backup = require('./backup');
const report = require('./report');
const tray = require('./tray');
const update = require('./update');
const lang = require('./lang');
const { savedWindowBounds } = require('./tabs');
const { queryTree, parseRegText } = require('./win/registry');

const results = [];

/** reg.exe helper for the startup / procs sandbox round-trips below. */
function regExe(args) {
  return new Promise((resolve) => {
    const child = spawn('reg.exe', args, { windowsHide: true });
    let out = '';
    child.stdout?.on('data', (chunk) => { out += chunk; });
    child.stderr?.on('data', (chunk) => { out += chunk; });
    child.on('error', () => resolve({ code: 1, out }));
    child.on('close', (code) => resolve({ code, out }));
  });
}

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.log(`  FAIL  ${name} → ${err.message}`);
  }
}

async function runSelfTest({ tabs, mounted = false, probe = null, rendererErrors = [], getWindow = null }) {
  console.log('\n=== Novus self test ===');

  await check('store persists to disk under the Novus name', () => {
    store.setSettings({ tabHome: 'https://example.com' });
    assert.equal(path.basename(store.file), 'novus-data.json');
    const raw = fs.readFileSync(store.file, 'utf8');
    assert.ok(raw.includes('https://example.com'));
  });

  await check('shell preferences have safe defaults', () => {
    const { settings } = store.load();
    assert.ok(['pills', 'chrome', 'compact', 'vertical', 'switcher'].includes(settings.tabLayout), 'tabLayout default invalid');
    assert.equal(typeof settings.sidebarCollapsed, 'boolean');
    assert.ok(['grid', 'list'].includes(settings.hubView), 'hubView default invalid');
    assert.ok(Array.isArray(settings.recentCommands));
    assert.ok(Array.isArray(settings.recentQueries));
    // 0.8.0: both new switches ship on, and they are booleans so `!== false` guards work.
    assert.equal(typeof settings.closeToTray, 'boolean');
    assert.equal(typeof settings.weeklyReport, 'boolean');
    assert.equal(typeof store.get().trayHintAt, 'number', 'trayHintAt sayı değil');
    // 0.9.0: the language ships unanswered so the first launch asks once. For the update sources
    // the invariant is *no request without a click*: nothing checks on its own, and only
    // `updateRepo` is pre-filled — with the product's own public release feed, so an installed
    // Novus has somewhere to look. `updateUrl`/`updateDir` stay empty because they outrank the
    // repo in pickSource() and would silently hide it. Read from the shipped defaults — the
    // self-test profile survives between runs.
    const fresh = store.defaultSettings();
    assert.equal(fresh.lang, 'tr', 'varsayılan dil Türkçe değil');
    assert.equal(fresh.langAsked, false, 'ilk soru zaten cevaplı doğuyor');
    assert.equal(fresh.updateArmed, false, 'kurulum onayı açık doğuyor');
    assert.equal(fresh.updateChannel, 'stable', 'kanal kararlı değil');
    for (const key of ['updateUrl', 'updateDir']) {
      assert.equal(fresh[key], '', `${key} dolu doğuyor`);
    }
    assert.match(fresh.updateRepo, /^[\w.-]+\/[\w.-]+$/, `varsayılan depo adresi owner/repo değil: ${fresh.updateRepo}`);
    // The default feed and the published package must be the same repository, or the card would
    // look for releases in a place nobody uploads to.
    const repoUrl = String(require(path.join(__dirname, '..', '..', 'package.json')).repository?.url ?? '');
    assert.ok(repoUrl.includes(fresh.updateRepo), `package.json repository ${repoUrl} ile varsayılan depo ${fresh.updateRepo} aynı değil`);
    for (const key of ['lang', 'langAsked', 'updateUrl', 'updateRepo', 'updateDir', 'updateChannel', 'updateArmed']) {
      assert.ok(key in settings, `kayıtlı profilde ${key} yok`);
    }
  });

  await check('link add → read → update → delete', () => {
    const added = links.add({ title: 'Test', url: 'example.com/a', group: 'G1' });
    assert.ok(added.link, 'add failed');
    assert.equal(added.link.url, 'https://example.com/a', 'bare host should get https');
    const updated = links.update(added.link.id, { favorite: true });
    assert.equal(updated.link.favorite, true);
    assert.equal(links.toggleFavorite(added.link.id).link.favorite, false);
    assert.ok(links.list().some((l) => l.id === added.link.id));
    assert.ok(links.remove(added.link.id).removed);
    assert.ok(!links.list().some((l) => l.id === added.link.id));
  });

  await check('invalid url rejected', () => {
    assert.ok(links.add({ title: 'nope', url: 'not a url at all' }).error);
  });

  await check('normalizeUrl blocks non-http schemes', () => {
    assert.equal(normalizeUrl('file:///C:/Windows/system32/cmd.exe'), '');
    assert.equal(normalizeUrl('javascript:alert(1)'), '');
    assert.ok(normalizeUrl('https://ok.example/x').startsWith('https://ok.example/x'));
  });

  await check('query interpretation', () => {
    const engines = [...DEFAULT_ENGINES];
    assert.equal(interpretInput('https://a.b/c', engines).kind, 'url');
    assert.equal(interpretInput('github.com', engines).kind, 'url');
    assert.equal(interpretInput('!gh monorepo', engines).kind, 'bang');
    assert.equal(interpretInput('!gh monorepo', engines).engineId, 'github');
    assert.equal(interpretInput('en iyi fps ayarları', engines).kind, 'search');
  });

  await check('engine url building escapes query', () => {
    const github = DEFAULT_ENGINES.find((e) => e.id === 'github');
    assert.equal(buildUrl(github, 'a b&c'), 'https://github.com/search?q=a%20b%26c');
  });

  await check('engine catalogue: 30 unique engines and shortcuts', () => {
    assert.equal(DEFAULT_ENGINES.length, 30, 'motor sayısı 30 değil');
    assert.equal(new Set(DEFAULT_ENGINES.map((e) => e.id)).size, 30, 'motor kimlikleri tekil değil');
    assert.equal(new Set(DEFAULT_ENGINES.map((e) => e.shortcut)).size, 30, 'kısayollar tekil değil');
    const categories = new Set(CATEGORIES);
    for (const engine of DEFAULT_ENGINES) {
      assert.ok(categories.has(engine.category), `${engine.id}: bilinmeyen kategori ${engine.category}`);
      assert.ok(/^https:\/\//.test(engine.template) && engine.template.includes('{q}'), `${engine.id}: şablon hatalı`);
      assert.equal(typeof engine.enabled, 'boolean', `${engine.id}: enabled alanı yok`);
    }
    for (const id of ['yandex', 'kagi', 'marginalia', 'scholar', 'arxiv', 'pubmed', 'hackernews', 'pypi', 'crates', 'phind']) {
      assert.ok(DEFAULT_ENGINES.some((e) => e.id === id), `${id} motoru eklenmemiş`);
    }
    assert.ok(CATEGORIES.includes('bilim'), 'bilim kategorisi yok');
  });

  await check('deep-search parser, freshness urls and step plan', () => {
    const parsed = parseQuery('site:github.com "exact match" filetype:pdf -eski intitle:kurulum OR arxiv');
    assert.deepEqual(parsed.sites, ['github.com']);
    assert.deepEqual(parsed.filetypes, ['pdf']);
    assert.deepEqual(parsed.phrases, ['exact match']);
    assert.ok(parsed.excludes.includes('eski'));
    assert.ok(parsed.hasOr);
    assert.ok(parsed.operators.some((op) => op.type === 'intitle' && op.value === 'kurulum'));
    assert.equal(parsed.clean, 'arxiv');
    assert.equal(parsed.wordCount, 1);

    const google = DEFAULT_ENGINES.find((e) => e.id === 'google');
    assert.match(buildUrl(google, 'novus', { freshness: 'week' }), /&tbs=qdr:w$/);
    assert.equal(buildUrl(google, 'novus', { freshness: 'any' }), 'https://www.google.com/search?q=novus');
    assert.match(buildUrl(DEFAULT_ENGINES.find((e) => e.id === 'duckduckgo'), 'x', { freshness: 'day' }), /&df=d$/);
    assert.match(buildUrl(DEFAULT_ENGINES.find((e) => e.id === 'brave'), 'x', { freshness: 'month' }), /&tf=pm$/);
    const hnUrl = buildUrl(DEFAULT_ENGINES.find((e) => e.id === 'hackernews'), 'x', { freshness: 'day', now: 1_700_000_000_000 });
    assert.ok(hnUrl.includes('numericFilters=created_at_i%3E'), `hn tazelik parametresi yok: ${hnUrl}`);

    const deep = buildSearchSteps({
      query: 'kuantum bilgisayar',
      engines: DEFAULT_ENGINES,
      engineIds: ['google', 'duckduckgo'],
      freshness: 'month',
      deep: true,
      now: 1_700_000_000_000,
    });
    assert.equal(deep.steps.length, 5, `derin plan 5 adım olmalı: ${deep.steps.map((s) => `${s.id}:${s.role}`).join(',')}`);
    assert.equal(deep.steps.filter((s) => s.role === 'birincil').length, 2);
    const phrase = deep.steps.find((s) => s.role === 'tam ifade');
    assert.ok(phrase && phrase.query === '"kuantum bilgisayar"' && phrase.id === 'google', 'tam ifade turu eklenmedi');
    assert.ok(deep.steps.some((s) => s.id === 'scholar' && s.role === 'akademik') && deep.steps.some((s) => s.id === 'arxiv' && s.role === 'akademik'), 'akademik tur eklenmedi');
    assert.ok(deep.steps.every((s) => s.url.startsWith('https://')), 'geçersiz adres');
    assert.equal(new Set(deep.steps.map((s) => s.url)).size, 5, 'adresler tekil değil');

    const shallow = buildSearchSteps({ query: 'kuantum bilgisayar', engines: DEFAULT_ENGINES, engineIds: ['google'] });
    assert.equal(shallow.steps.length, 1);
    const already = buildSearchSteps({ query: 'x y', engines: DEFAULT_ENGINES, engineIds: ['scholar', 'arxiv'], deep: true });
    assert.ok(!already.steps.some((s) => s.role === 'akademik'), 'seçili akademik motorlar yeniden eklenmemeli');
    assert.equal(new Set(already.steps.map((s) => s.url)).size, already.steps.length, 'akademik planda adres tekrarı var');
    const single = buildSearchSteps({ query: 'novus', engines: DEFAULT_ENGINES, engineIds: ['google'], deep: true });
    assert.ok(!single.steps.some((s) => s.role === 'tam ifade'), 'tek kelimede tam ifade turu eklenmemeli');
    const quoted = buildSearchSteps({ query: '"tek tik"', engines: DEFAULT_ENGINES, engineIds: ['google'], deep: true });
    assert.ok(!quoted.steps.some((s) => s.role === 'tam ifade'), 'alıntılı sorguda tam ifade turu tekrarlanmamalı');
  });

  await check('chromium argv: multi-url single launch', () => {
    const argv = buildArgv({ family: 'chromium' }, ['https://x/1', 'https://x/2'], 'normal');
    assert.deepEqual(argv, ['https://x/1', 'https://x/2']);
  });

  await check('chromium argv: --app single url', () => {
    assert.deepEqual(buildArgv({ family: 'chromium' }, ['https://x/1'], 'app'), ['--app=https://x/1']);
  });

  await check('chromium argv: incognito + new window', () => {
    assert.deepEqual(buildArgv({ family: 'chromium' }, ['https://x/1'], 'private'), ['--incognito', 'https://x/1']);
    assert.deepEqual(buildArgv({ family: 'chromium' }, ['https://x/1'], 'window'), ['--new-window', 'https://x/1']);
  });

  await check('gecko argv uses firefox switches', () => {
    assert.deepEqual(buildArgv({ family: 'gecko' }, ['https://x/1'], 'normal'), ['-new-tab', 'https://x/1']);
    assert.deepEqual(buildArgv({ family: 'gecko' }, ['https://x/1'], 'private'), ['-private-window', 'https://x/1']);
  });

  const detection = await detectBrowsers({ force: true });
  await check('at least one browser detected', () => {
    assert.ok(detection.browsers.length >= 1, 'no browsers found');
    for (const browser of detection.browsers) {
      assert.ok(require('node:fs').existsSync(browser.exePath), `${browser.id} exe missing`);
    }
  });
  await check('default browser resolvable or ProgId known', () => {
    assert.ok(
      detection.defaultBrowserId || !detection.defaultProgId,
      `ProgId ${detection.defaultProgId} did not map to a browser`,
    );
  });

  const streamInfo = await stream.detectNovusStream({ force: true });
  await check('novus stream record is well shaped', () => {
    assert.equal(streamInfo.label, 'Novus Stream');
    assert.equal(typeof streamInfo.installed, 'boolean');
    assert.equal(typeof streamInfo.running, 'boolean');
    assert.equal(typeof streamInfo.version, 'string');
    assert.ok(Array.isArray(streamInfo.evidence), 'evidence trail missing');
    assert.ok(Array.isArray(streamInfo.processes.rows), 'process rows missing');
    for (const url of Object.values(streamInfo.channels)) assert.match(url, /^https:\/\//);
    if (streamInfo.installed) {
      assert.ok(streamInfo.version || streamInfo.installDir || streamInfo.exePath, 'installed but nothing to show');
    }
  });

  await check('stream version compare drives the update hint', () => {
    assert.ok(stream.compareSemver('4.4.7', '4.4.6') > 0);
    assert.equal(stream.compareSemver('4.4', '4.4.0'), 0);
    assert.ok(stream.compareSemver('4.10', '4.9') > 0);
    assert.ok(stream.compareSemver('3.9.9', '4.0') < 0);
  });

  /* ------------------------------------------- junk cleaner (0.3.0)
     Deletion is the one thing this app must never get wrong. The guards come first,
     then the engine runs against a sandbox the test built itself — cleaner.js refuses
     every id that does not start with `selftest-` while `--selftest` is on the argv. */
  await check('cleaner containment is separator-aware', () => {
    const tmp = path.resolve(os.tmpdir());
    assert.ok(cleaner.inside(tmp, path.join(tmp, 'a', 'b')));
    assert.ok(!cleaner.inside(tmp, path.join(path.dirname(tmp), 'a')));
    // C:\Temp must not look like the parent of C:\Temporary.
    assert.ok(!cleaner.inside(tmp, `${tmp}orary`));
    assert.ok(!cleaner.inside(tmp, tmp));
  });

  await check('cleaner refuses drive roots, the profile and its own data', () => {
    assert.ok(cleaner.rootIsSane(path.parse(process.cwd()).root), 'sürücü kökü geçti');
    assert.ok(cleaner.rootIsSane(os.homedir()), 'kullanıcı profili geçti');
    assert.ok(cleaner.rootIsSane(app.getPath('userData')), 'Novus veri klasörü geçti');
    assert.equal(cleaner.rootIsSane(path.join(os.tmpdir(), 'novus-selftest-x')), null, 'meşru kök reddedildi');
  });

  await check('clean() needs confirmation, known ids and a valid mode', async () => {
    assert.match((await cleaner.clean({ ids: ['selftest-nope'] })).error, /Onay olmadan/);
    assert.match((await cleaner.clean({ ids: [], confirm: true })).error, /Seçili hedef yok/);
    assert.match((await cleaner.clean({ ids: ['user-temp'], confirm: true, mode: 'wipe' })).error, /Bilinmeyen temizlik biçimi/);
    assert.match((await cleaner.clean({ ids: ['C:\\Windows\\Temp'], confirm: true })).error, /Tanınmayan hedef/);
    // A headless run must not be able to reach a real user folder, even confirmed.
    assert.match((await cleaner.clean({ ids: ['user-temp'], confirm: true })).error, /selftest/);
  });

  await check('cleanElevated() needs confirmation and known admin ids', async () => {
    assert.match((await cleaner.cleanElevated({ ids: ['selftest-nope'] })).error, /Onay olmadan/);
    assert.match((await cleaner.cleanElevated({ ids: [], confirm: true })).error, /Seçili hedef yok/);
    assert.match((await cleaner.cleanElevated({ ids: ['C:\\Windows\\Temp'], confirm: true })).error, /Tanınmayan hedef/);
    // Real admin ids are dropped under --selftest, before any helper or UAC can start.
    assert.match((await cleaner.cleanElevated({ ids: ['win-temp'], confirm: true })).error, /selftest/);
  });

  await check('cleaner deletes a sandbox tree, keeps locks and junctions', async () => {
    const root = path.join(os.tmpdir(), 'novus-selftest-engine');
    const outside = path.join(os.tmpdir(), 'novus-selftest-outside');
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'sub', 'deep'), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'keep.bin'), 'k'.repeat(4096));
    fs.writeFileSync(path.join(root, 'a.bin'), 'x'.repeat(2048));
    fs.writeFileSync(path.join(root, 'sub', 'b.bin'), 'y'.repeat(4096));
    fs.writeFileSync(path.join(root, 'sub', 'deep', 'c.bin'), 'z'.repeat(1024));
    // Real Windows junctions (Application Data & co.) point back into the profile.
    fs.symlinkSync(outside, path.join(root, 'junction'), 'junction');

    /* A handle opened by *another* process without FILE_SHARE_DELETE is what "in use"
       means here; an in-process handle would not block anything. */
    const lockedPath = path.join(root, 'locked.bin');
    const marker = `${lockedPath}.held`;
    fs.writeFileSync(lockedPath, 'w'.repeat(512));
    fs.rmSync(marker, { force: true });
    const holder = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$f=[System.IO.File]::Open('${lockedPath}','Open','ReadWrite','None');`
        + `Set-Content -LiteralPath '${marker}' -Value held; Start-Sleep -Seconds 45; $f.Dispose()`,
    ], { windowsHide: true, stdio: 'ignore' });
    const holdDeadline = Date.now() + 20000;
    while (!fs.existsSync(marker) && Date.now() < holdDeadline) await new Promise((r) => setTimeout(r, 100));
    const held = fs.existsSync(marker);

    cleaner.registerTarget({ id: 'selftest-engine', label: 'Selftest motor kumu', roots: [root], risk: 'low' });
    const scan = await cleaner.scanJunk();
    const row = scan.targets.find((t) => t.id === 'selftest-engine');
    assert.ok(row, 'kum hedefi taramada yok');
    assert.ok(row.bytes >= 7168, `kum ölçülmedi: ${row.bytes}`);

    const steps = [];
    const res = await cleaner.clean({ ids: ['selftest-engine'], confirm: true, onProgress: (p) => steps.push(p.id) });
    holder.kill();
    assert.equal(res.error, undefined, res.error);
    assert.deepEqual(steps, ['selftest-engine'], 'ilerleme olayı gelmedi');
    assert.ok(!fs.existsSync(path.join(root, 'a.bin')), 'dosya silinmedi');
    assert.ok(!fs.existsSync(path.join(root, 'sub')), 'alt klasör silinmedi');
    assert.ok(fs.existsSync(root), 'kök klasör silinmiş — hedef klasör kendisi korunmalı');
    assert.ok(res.freed >= 7168, `boşalan yer raporlanmadı: ${res.freed}`);
    // Guard 3: the junction stays, and whatever it points at is untouched.
    assert.ok(fs.existsSync(path.join(outside, 'keep.bin')), 'junction dışına dokunulmuş');
    assert.ok(res.skipped >= 1, `junction atlandı olarak raporlanmadı (silinen ${res.deleted}, reddedilen ${res.denied})`);
    if (held) {
      assert.ok(fs.existsSync(lockedPath), 'kilitli dosya silindi');
    } else {
      console.log('        ↳ kilit simülasyonu kurulamadı, bu assert atlandı');
    }
    assert.ok(cleaner.history().some((entry) => entry.ids.includes('selftest-engine')), 'temizlik geçmişe yazılmadı');
    // The newest entry has to be this run — the profile survives between self tests.
    assert.ok(cleaner.history()[0]?.ids?.includes('selftest-engine'), 'geçmiş en üstte bu temizlik değil');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    fs.rmSync(marker, { force: true });
  });

  /* The admin step runs win/clean-elevated.ps1 with -SelfTest: no UAC prompt, and the
     script itself maps every `selftest-*` id to the sandbox below. */
  await check('elevated helper cleans its sandbox without UAC', async () => {
    const root = path.join(os.tmpdir(), 'novus-selftest', 'elevated');
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(root, 'a.bin'), 'e'.repeat(4096));
    fs.writeFileSync(path.join(root, 'sub', 'b.bin'), 'r'.repeat(2048));
    cleaner.registerTarget({ id: 'selftest-elevated', label: 'Yönetici adımı motor kumu', roots: [root], risk: 'low' });

    const steps = [];
    const res = await cleaner.cleanElevated({
      ids: ['selftest-elevated'],
      confirm: true,
      onProgress: (p) => steps.push(p.id),
    });
    assert.equal(res.error, undefined, res.error);
    assert.ok(res.elevated === true && res.mode === 'permanent', 'sonuç yönetici adımı olarak işaretlenmedi');
    assert.ok(!fs.existsSync(path.join(root, 'a.bin')) && !fs.existsSync(path.join(root, 'sub')), 'kum dosyaları silinmedi');
    assert.ok(fs.existsSync(root), 'kök klasör silinmiş — hedef klasör kendisi korunmalı');
    assert.ok(res.freed >= 6144, `boşalan yer raporlanmadı: ${res.freed}`);
    assert.ok(res.deleted >= 2, `silinen sayısı hatalı: ${res.deleted}`);
    assert.ok(steps.includes('selftest-elevated'), `ilerleme olayı gelmedi: ${JSON.stringify(steps)}`);
    const top = cleaner.history()[0];
    assert.ok(top?.elevated === true && top.ids?.includes('selftest-elevated'), 'yönetici adımı geçmişe yazılmadı');
    fs.rmSync(root, { recursive: true, force: true });
  });

  /* 0.5.0: startup manager — decode rules, guards, and a real HKCU sandbox value
     that is disabled, re-enabled and removed again (plus a .reg + JSON backup). */
  await check('startup approvals decode and toggle with a backup', async () => {
    assert.equal(startup.decodeApproval(null), true);
    assert.equal(startup.decodeApproval(Buffer.from([0x02, 0, 0, 0])), true);
    assert.equal(startup.decodeApproval(Buffer.from([0x03, 0, 0, 0])), false);
    assert.equal(startup.approvalHex(true), '020000000000000000000000');
    assert.equal(startup.approvalHex(false), '030000000000000000000000');

    assert.ok((await startup.setEnabled({ id: 'HKCU\\Run\\yok-boyle-bir-girdi', enabled: false })).error, 'bilinmeyen girdi kabul edildi');
    assert.ok((await startup.setEnabled({ id: 'x', enabled: 'hayir' })).error, 'boolean olmayan durum kabul edildi');

    const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    const approvedKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
    const name = `NovusSelftest${process.pid}`;
    await regExe(['add', runKey, '/v', name, '/t', 'REG_SZ', '/d', '"C:\\Windows\\System32\\cmd.exe" /c exit', '/f']);
    try {
      const before = await startup.list();
      const entry = before.entries.find((item) => item.name === name);
      assert.ok(entry, 'kum girdisi listede yok');
      assert.equal(entry.enabled, true, 'yeni Run girdisi açık sayılmalı');
      assert.equal(entry.toggleable, true);
      assert.equal(entry.needsAdmin, false);

      const off = await startup.setEnabled({ id: entry.id, enabled: false });
      assert.equal(off.error, undefined, off.error);
      assert.ok(off.ok && off.changed === true, 'kapatma değişiklik raporlamadı');
      assert.equal(off.entry.enabled, false);
      assert.ok(off.backup && fs.existsSync(off.backup), 'reg yedeği yazılmadı');
      assert.ok(off.record && fs.existsSync(off.record), 'json kaydı yazılmadı');
      const saved = JSON.parse(fs.readFileSync(off.record, 'utf8'));
      assert.equal(saved.name, name);
      assert.equal(saved.wasEnabled, true);

      const mid = await startup.list();
      assert.equal(mid.entries.find((item) => item.name === name)?.enabled, false, 'kapatma listeye yansımadı');
      assert.ok(mid.disabled >= 1);
      // The Run value itself must still be there: disabling never deletes.
      const runTree = await queryTree(runKey);
      assert.ok(runTree.get(runKey.toUpperCase())?.[name], 'Run değeri silinmiş olmamalı');
      assert.equal((await startup.setEnabled({ id: entry.id, enabled: false })).changed, false, 'ikinci kapatma değişiklik saydı');

      const on = await startup.setEnabled({ id: entry.id, enabled: true });
      assert.ok(on.ok && on.changed === true, 'yeniden açma başarısız');
      assert.equal(on.entry.enabled, true);
      assert.equal((await startup.list()).entries.find((item) => item.name === name)?.enabled, true);

      const after = await startup.list();
      const adminEntry = after.entries.find((item) => item.needsAdmin && item.toggleable && item.slot === 'Run');
      if (adminEntry) {
        const refused = await startup.setEnabled({ id: adminEntry.id, enabled: false });
        assert.match(refused.error ?? '', /yönetici/i, 'HKLM girdisi reddedilmedi');
      }
      const onceEntry = after.entries.find((item) => item.slot === 'RunOnce' && item.hive === 'HKCU');
      if (onceEntry) {
        const refused = await startup.setEnabled({ id: onceEntry.id, enabled: false });
        assert.match(refused.error ?? '', /RunOnce/, 'RunOnce girdisi reddedilmedi');
      }
    } finally {
      await regExe(['delete', runKey, '/v', name, '/f']);
      await regExe(['delete', approvedKey, '/v', name, '/f']);
    }
    assert.ok(!(await startup.list()).entries.some((item) => item.name === name), 'kum girdisi temizlenmedi');
  });

  /* 0.5.0: REG_EXPAND_SZ values arrive as hex(2) UTF-16LE — the startup card showed
     mojibake for SecurityHealth until the registry parser learned that. */
  await check('registry parser decodes REG_EXPAND_SZ as utf-16', () => {
    const tree = parseRegText([
      'Windows Registry Editor Version 5.00',
      '',
      '[HKEY_CURRENT_USER\\Software\\NovusTest]',
      '"Expand"=hex(2):25,00,77,00,69,00,6e,00,64,00,69,00,72,00,25,00,00,00',
      '"Plain"="merhaba"',
      '"Number"=dword:00000001',
    ].join('\r\n'));
    const values = tree.get('HKCU\\SOFTWARE\\NOVUSTEST');
    assert.equal(values.Expand, '%windir%');
    assert.equal(values.Plain, 'merhaba');
    assert.equal(values.Number, 1);
  });

  /* 0.5.0: process manager — a real child process gets a new priority, guards
     refuse unconfirmed/self/System kills, then the child is killed for real. */
  await check('process manager: priority, guarded kill and sandbox key', async () => {
    const dummy = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 120'], { windowsHide: true });
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      assert.ok(dummy.pid > 4, 'kum süreç başlamadı');

      assert.ok((await procs.setPriority({ pid: dummy.pid, level: 'turbo' })).error, 'geçersiz seviye kabul edildi');
      assert.ok((await procs.setPriority({ pid: process.pid, level: 'high' })).error, 'kendi önceliği değiştirilebildi');
      const pri = await procs.setPriority({ pid: dummy.pid, level: 'abovenormal' });
      assert.ok(pri.ok, `öncelik atanamadı: ${JSON.stringify(pri)}`);

      const listed = await procs.listProcesses();
      assert.ok(listed.processes.length > 0, 'süreç listesi boş');
      assert.ok(listed.processes.every((p) => typeof p.name === 'string' && p.name && p.pid > 0 && typeof p.mb === 'number' && typeof p.priorityLabel === 'string'));
      assert.equal(listed.ownPid, process.pid);

      assert.ok((await procs.killProcess({ pid: dummy.pid })).error, 'onaysız kapatma reddedilmedi');
      assert.ok((await procs.killProcess({ pid: process.pid, confirm: true })).error, 'kendi sürecini kapatma reddedilmedi');
      assert.ok((await procs.killProcess({ pid: 4, confirm: true })).error, 'PID 4 kapatma reddedilmedi');
      const killed = await procs.killProcess({ pid: dummy.pid, confirm: true });
      assert.ok(killed.ok, `kum süreç kapatılamadı: ${JSON.stringify(killed)}`);
      assert.match(killed.name.toLowerCase(), /powershell|pwsh/);

      assert.ok((await procs.setGameToggle({ key: 'gameMode', value: true })).error, 'onaysız oyun ayarı yazıldı');
      assert.ok((await procs.setGameToggle({ key: 'bogus', value: true, confirm: true })).error, 'bilinmeyen ayar kabul edildi');
      assert.ok((await procs.setGameToggle({ key: 'gameDvr', value: 'evet', confirm: true })).error, 'boolean olmayan değer kabul edildi');

      const key = 'HKCU\\Software\\NovusSelftestScratch';
      try {
        assert.ok((await procs._writeDword(key, 'flag', true)).ok, 'sandbox DWORD yazılamadı');
        assert.equal((await queryTree(key)).get(key.toUpperCase())?.flag, 1);
        assert.ok((await procs._writeDword(key, 'flag', false)).ok);
        assert.equal((await queryTree(key)).get(key.toUpperCase())?.flag, 0);
      } finally {
        await regExe(['delete', key, '/f']);
      }
    } finally {
      if (dummy.exitCode === null) {
        try { dummy.kill(); } catch { /* already gone */ }
      }
    }
  });

  /* 0.5.0: app launcher — pure VDF parsers first, then the real scan + id-only guard. */
  await check('app launcher: vdf parsers, scan and open guard', async () => {
    assert.deepEqual(
      apps.parseLibraryFolders('"libraryfolders"\n{\n "0"\n {\n  "path" "C:\\\\Steam"\n }\n "1"\n {\n  "path" "D:\\\\Oyunlar"\n }\n}'),
      ['C:\\Steam', 'D:\\Oyunlar'],
    );
    assert.deepEqual(
      apps.parseAppManifest('"AppState"\n{\n "appid" "730"\n "name" "Counter-Strike 2"\n "SizeOnDisk" "123456"\n}'),
      { appid: '730', name: 'Counter-Strike 2', size: 123456 },
    );
    assert.equal(apps.parseAppManifest('"AppState" { "name" "Kimliksiz" }'), null);
    assert.equal(apps.parseAppManifest('"AppState" { "appid" "abc" "name" "X" }'), null);

    const scan = await apps.scanApps({ force: true });
    assert.ok(Array.isArray(scan.apps) && scan.total === scan.apps.length, 'tarama şekli hatalı');
    assert.ok(scan.apps.length >= 1, 'Başlat menüsü taraması boş döndü');
    assert.equal(new Set(scan.apps.map((item) => item.id)).size, scan.apps.length, 'uygulama kimlikleri tekil değil');
    assert.ok(scan.apps.every((item) => item.name && ['startmenu', 'steam'].includes(item.source)), 'uygulama kaydı eksik');
    assert.ok(scan.apps.every((item) => !/[\\/]/.test(item.id)), 'id yol içermemeli');
    const again = await apps.scanApps();
    assert.equal(again.scanAt, scan.scanAt, 'önbellek kullanılmadı');
    assert.ok((await apps.openApp({})).error, 'boş id kabul edildi');
    assert.ok((await apps.openApp({ id: 'sm:00000000' })).error, 'taranmamış id açılabildi');
  });

  /* 0.6.0: engine CRUD validation — ids and !bangs share one namespace. */
  await check('engine validation: add, edit and clash rules', () => {
    const create = (input) => validateEngine(input, DEFAULT_ENGINES, { create: true });
    const added = create({ id: 'tardigrade', name: '  Tardigrade  ', template: 'https://tardigrade.in/search?q={q}', shortcut: '!TG', category: 'bilim', color: '#112233' });
    assert.ok(added.engine, added.error);
    assert.equal(added.engine.name, 'Tardigrade');
    assert.equal(added.engine.shortcut, 'tg', 'kısayol normalize edilmedi');
    assert.equal(added.engine.color, '#112233');
    assert.equal(added.engine.category, 'bilim');
    assert.equal(added.engine.enabled, true);
    assert.ok(create({ id: 'google', name: 'Kopya', template: 'https://x.test/?q={q}' }).error, 'var olan kimlikle ekleme kabul edildi');
    assert.ok(create({ id: 'x1', name: 'X', template: 'javascript:alert(1)' }).error, 'http olmayan şablon kabul edildi');
    assert.ok(create({ id: 'x2', name: 'X', template: 'https://x.test/?q={q}', shortcut: 'g' }).error, 'kısayol çakışması kabul edildi');
    assert.ok(create({ id: 'g', name: 'X', template: 'https://x.test/?q={q}' }).error, 'kimlik/kısayol çakışması kabul edildi');
    assert.ok(create({ id: 'x3', name: 'X', template: 'https://x.test/?q={q}', shortcut: 'kotu!' }).error, 'geçersiz kısayol kabul edildi');
    assert.ok(create({ id: 'x', name: 'X', template: 'https://x.test/?q={q}' }).error, 'tek karakterli kimlik kabul edildi');
    const original = DEFAULT_ENGINES.find((engine) => engine.id === 'google');
    const edited = validateEngine({ id: 'google', name: 'Google TR', template: 'https://www.google.com/search?q={q}', shortcut: 'gg', category: 'bilim' }, DEFAULT_ENGINES);
    assert.ok(edited.engine, edited.error);
    assert.equal(edited.engine.name, 'Google TR');
    assert.equal(edited.engine.color, original.color, 'düzenleme rengi sıfırladı');
    assert.equal(edited.engine.preset, original.preset, 'preset korunmadı');
  });

  /* 0.6.0: disk map — read-only folder measurement in a sandbox, junction skipped. */
  await check('disk map: drives, sandbox scan and junction skip', async () => {
    const root = path.join(os.tmpdir(), `novus-disk-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(root, 'beta', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(root, 'alpha', 'a.bin'), Buffer.alloc(100));
    fs.writeFileSync(path.join(root, 'alpha', 'b.bin'), Buffer.alloc(250));
    fs.writeFileSync(path.join(root, 'beta', 'nested', 'c.bin'), Buffer.alloc(700));
    fs.writeFileSync(path.join(root, 'beta', 'd.bin'), Buffer.alloc(50));
    fs.writeFileSync(path.join(root, 'root.txt'), Buffer.alloc(10));
    try {
      fs.symlinkSync(root, path.join(root, 'loop'), 'junction');
    } catch { /* junction creation can be blocked; the scan still must not crash */ }
    try {
      const drives = await disk.listDrives();
      assert.ok(Array.isArray(drives) && drives.length >= 1, 'sürücü listesi boş');
      assert.ok(drives.every((drive) => /^[A-Z]:$/.test(drive.letter) && drive.total > 0 && drive.free >= 0 && drive.percent >= 0 && drive.percent <= 100), 'sürücü kaydı hatalı');
      const scan = await disk.scanFolder({ path: root, budgetMs: 5000 });
      assert.ok(!scan.error, scan.error);
      const byName = Object.fromEntries(scan.children.map((item) => [item.name, item]));
      assert.ok(byName.alpha && byName.alpha.isDir && byName.alpha.size === 350, `alpha boyutu yanlış: ${byName.alpha?.size}`);
      assert.ok(byName.beta && byName.beta.size === 750, `beta boyutu yanlış: ${byName.beta?.size}`);
      assert.ok(byName['root.txt'] && !byName['root.txt'].isDir && byName['root.txt'].size === 10, 'kökteki dosya sayılmadı');
      assert.equal(byName.loop, undefined, 'junction takip edildi');
      assert.equal(scan.children[0].name, 'beta', 'çocuklar büyükten küçüğe sıralanmadı');
      assert.equal(scan.total, 1110, `toplam yanlış: ${scan.total}`);
      assert.equal(scan.files, 5, `dosya sayısı yanlış: ${scan.files}`);
      assert.equal(scan.truncated, false, 'küçük tarama kesildi olarak işaretlendi');
      assert.ok((await disk.scanFolder({ path: 'relative\\dir' })).error, 'göreli yol kabul edildi');
      assert.ok((await disk.scanFolder({ path: path.join(root, 'root.txt') })).error, 'dosya taranabildi');
      assert.ok((await disk.scanFolder({ path: path.join(root, 'yok') })).error, 'olmayan klasör kabul edildi');
      assert.ok((await disk.scanFolder({ path: '' })).error, 'boş yol kabul edildi');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  /* 0.6.0: GPU driver detection — pure parsers first, then a tolerant live probe. */
  await check('gpu drivers: vendor, version mapping and live detect', async () => {
    assert.equal(gpu.vendorOf('NVIDIA GeForce RTX 4070', 'PCI\\VEN_10DE&DEV_2786'), 'nvidia');
    assert.equal(gpu.vendorOf('AMD Radeon RX 7800 XT', 'PCI\\VEN_1002&DEV_747E'), 'amd');
    assert.equal(gpu.vendorOf('Intel(R) UHD Graphics 630', 'PCI\\VEN_8086&DEV_3E92'), 'intel');
    assert.equal(gpu.vendorOf('Microsoft Basic Display Adapter', ''), 'other');
    assert.equal(gpu.parseDriverVersion('nvidia', '31.0.15.5222'), '552.22');
    assert.equal(gpu.parseDriverVersion('nvidia', '32.0.15.6094'), '560.94');
    assert.equal(gpu.parseDriverVersion('intel', '31.0.101.4502'), '31.0.101.4502');
    assert.equal(gpu.parseDriverDate('/Date(1704067200000)/'), 1704067200000);
    assert.equal(gpu.statusFor(30).status, 'current');
    assert.equal(gpu.statusFor(240).status, 'check');
    assert.equal(gpu.statusFor(500).status, 'outdated');
    assert.equal(gpu.statusFor(null).status, 'unknown');
    const detected = await gpu.detectGpus();
    assert.ok(Array.isArray(detected.gpus) && detected.total === detected.gpus.length, 'GPU tarama şekli hatalı');
    for (const card of detected.gpus) {
      assert.ok(card.name && ['nvidia', 'amd', 'intel', 'other'].includes(card.vendor), 'GPU satırı eksik');
      assert.ok(['current', 'check', 'outdated', 'unknown'].includes(card.status), 'GPU durumu geçersiz');
      assert.ok(['success', 'info', 'warning', 'muted'].includes(card.tone), 'GPU tonu geçersiz');
    }
  });

  /* 0.6.0: game profiles — validation, watcher tick on a uniquely named helper process. */
  await check('game profiles: validation, watcher tick and priority apply', async () => {
    const psOut = (script) => new Promise((resolve) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
      let out = '';
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.on('error', () => resolve(''));
      child.on('close', () => resolve(out.trim()));
    });
    const root = path.join(os.tmpdir(), `novus-prof-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    // A private copy under a unique name: the watcher must never touch other processes.
    const fakeExe = path.join(root, 'novusselfgame.exe');
    fs.copyFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ping.exe'), fakeExe);
    const prevProfiles = store.get().profiles ?? [];
    const prevLog = store.get().profileLog ?? [];
    store.update((doc) => { doc.profiles = []; doc.profileLog = []; });
    let dummy = null;
    let profileId = null;
    try {
      const norm = profiles.normalizeProfile({ name: 'CS2', process: 'CS2.exe', level: 'high', boostDvr: false });
      assert.ok(norm.profile, norm.error);
      assert.equal(norm.profile.process, 'cs2', 'süreç adı normalize edilmedi');
      assert.ok(profiles.normalizeProfile({ name: 'A', process: 'cs2', level: 'realtime' }).error, 'geçersiz öncelik kabul edildi');
      assert.ok(profiles.normalizeProfile({ name: 'A', process: 'C:\\oyun\\cs2.exe', level: 'high' }).error, 'yol içeren süreç kabul edildi');
      assert.ok(profiles.normalizeProfile({ name: '', process: 'cs2', level: 'high' }).error, 'boş ad kabul edildi');
      assert.ok(profiles.normalizeProfile({ name: 'A', process: 'a;b', level: 'high' }).error, 'geçersiz karakter kabul edildi');

      const saved = profiles.saveProfile({ name: 'Selftest Oyunu', process: 'Novusselfgame.exe', level: 'abovenormal', boostDvr: false, enabled: true });
      assert.ok(saved.ok, saved.error);
      profileId = saved.profile.id;
      assert.equal(saved.profile.process, 'novusselfgame');
      assert.ok((await profiles.applyNow({ id: profileId, confirm: true })).error, 'çalışmayan sürece uygulandı');
      assert.ok((await profiles.applyNow({ id: profileId })).error, 'onaysız uygulama kabul edildi');

      dummy = spawn(fakeExe, ['-n', '25', '127.0.0.1'], { windowsHide: true, stdio: 'ignore' });
      let visible = false;
      for (let i = 0; i < 40 && !visible; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        visible = (await psOut('@(Get-Process -Name novusselfgame -ErrorAction SilentlyContinue).Count')) !== '0';
      }
      assert.ok(visible && dummy.pid, 'yardımcı süreç başlamadı');

      const state = await profiles.tick();
      assert.ok(state.active.some((row) => row.profileId === profileId && row.pids.includes(dummy.pid)), `profil etkinleşmedi: ${JSON.stringify(state.active)}`);
      assert.equal(state.dvrChanged, false, 'boostDvr kapalı profilde DVR değişti');
      const priority = await psOut(`(Get-Process -Id ${dummy.pid}).PriorityClass.ToString()`);
      assert.equal(priority, 'AboveNormal', `öncelik uygulanmadı: ${priority}`);
      const log = store.get().profileLog ?? [];
      assert.equal(log[0]?.type, 'activate', 'etkinleştirme günlüğü yok');
      assert.equal(log[0]?.levelLabel, 'Normal üstü');
      const logCount = log.length;
      await profiles.tick();
      assert.equal((store.get().profileLog ?? []).length, logCount, 'aynı PID için ikinci kez uygulandı');

      const killed = await procs.killProcess({ pid: dummy.pid, confirm: true });
      assert.ok(killed.ok, killed.error);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const after = await profiles.tick();
      assert.equal(after.active.length, 0, 'çıkış sonrası etkin profil kalmadı');
      assert.equal((store.get().profileLog ?? [])[0]?.type, 'exit', 'çıkış günlüğü yok');
      assert.ok((await profiles.applyNow({ id: profileId, confirm: true })).error, 'kapanmış sürece elle uygulandı');

      const removed = profiles.removeProfile(profileId);
      assert.ok(removed.ok && !removed.profiles.some((item) => item.id === profileId), 'profil kaldırılmadı');
      profileId = null;
    } finally {
      if (dummy && dummy.exitCode === null) { try { dummy.kill(); } catch { /* already gone */ } }
      if (profileId) profiles.removeProfile(profileId);
      store.update((doc) => { doc.profiles = prevProfiles; doc.profileLog = prevLog; });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  /* 0.6.0: scheduled clean — XML round trip, sandbox-only run, .reg backups. */
  await check('scheduled clean: task xml, sandbox run and .reg backups', async () => {
    assert.ok(schedule.validateSchedule({ day: 7, hour: 3 }).error, 'gün 7 kabul edildi');
    assert.ok(schedule.validateSchedule({ day: 0, hour: 24 }).error, 'saat 24 kabul edildi');
    assert.ok(schedule.validateSchedule({ day: 0, hour: 3, minute: 60 }).error, 'dakika 60 kabul edildi');
    const now = new Date(2026, 11, 20, 10, 0, 0); // Sunday
    assert.equal(schedule.startBoundaryFor(0, 3, 0, now), '2026-12-21T03:00:00');
    assert.equal(schedule.nextRunFor(6, 9, 0, now).getDate(), 27, 'Pazar 09:00 bir sonraki haftaya taşmadı');
    const built = schedule.buildTaskXml({ day: 2, hour: 4, minute: 30, command: 'C:\\A&B\\Novus.exe', args: '"C:\\x y" --scheduled-clean', now });
    assert.ok(built.xml && built.xml.includes('<Wednesday />') && built.xml.includes('<StartBoundary>2026-12-23T04:30:00</StartBoundary>'), 'görev XML üretilemedi');
    assert.ok(built.xml.includes('C:\\A&amp;B\\Novus.exe'), 'komut XML kaçışı yok');
    const parsed = schedule.parseTaskXml(built.xml, now);
    assert.equal(parsed.installed, true);
    assert.equal(parsed.day, 2);
    assert.equal(parsed.hour, 4);
    assert.equal(parsed.minute, 30);
    assert.equal(parsed.enabled, true);
    assert.equal(parsed.command, 'C:\\A&B\\Novus.exe');
    assert.equal(parsed.args, '"C:\\x y" --scheduled-clean');
    assert.equal(parsed.nextRun, schedule.nextRunFor(2, 4, 30, now).getTime());
    assert.ok(schedule.buildTaskXml({ day: 9, hour: 3, command: 'x' }).error, 'geçersiz günle XML üretildi');
    assert.ok((await schedule.installTask({ day: 0, hour: 3 })).error, 'selftest Windows görevi oluşturdu');
    assert.ok((await schedule.removeTask()).error, 'selftest Windows görevi kaldırdı');
    assert.equal(typeof (await schedule.queryTask()).installed, 'boolean');

    const safe = schedule.safeTargets({
      targets: [
        { id: 'a', risk: 'low', needsAdmin: false },
        { id: 'b', risk: 'low', needsAdmin: true },
        { id: 'c', risk: 'medium' },
        { id: 'd', risk: 'low', special: 'recycle' },
        { id: 'selftest-s', risk: 'low' },
      ],
    });
    assert.deepEqual(safe, ['selftest-s'], 'selftest güvenli hedef süzgeci yanlış');

    const root = path.join(os.tmpdir(), `novus-sched-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'alt'), { recursive: true });
    fs.writeFileSync(path.join(root, 'a.tmp'), Buffer.alloc(300));
    fs.writeFileSync(path.join(root, 'alt', 'b.tmp'), Buffer.alloc(200));
    /* Regression (0.7.0): folders that are not ours must never be counted as "old sets".
       `imported-…` names sort after the numeric YYYYMMDD-HHMMSS stamps, so pruning used to
       delete the snapshot that had just been written. */
    const schedRoot = schedule.backupRoot();
    const foreign = ['imported-2026-12-20T10-00-00', 'imported-2026-12-20T11-00-00', 'imported-2026-12-20T12-00-00']
      .map((name) => path.join(schedRoot, name));
    for (const dir of foreign) fs.mkdirSync(dir, { recursive: true });
    /* 0.8.0: seed more reports than the retention allows — with deliberately ancient dates,
       so the fresh one always sorts last and pruning has to reach only for these. */
    const reportRoot = report.reportRoot();
    fs.mkdirSync(reportRoot, { recursive: true });
    const seeded = Array.from({ length: report.REPORT_KEEP + 2 }, (_unused, index) =>
      path.join(reportRoot, `novus-rapor-1999010${(index % 9) + 1}-06${String(index).padStart(2, '0')}.md`));
    for (const file of seeded) fs.writeFileSync(file, '# eski\n');
    cleaner.registerTarget({ id: 'selftest-sched', label: 'Sandbox zamanlanmış', roots: [root], risk: 'low' });
    try {
      const run = await schedule.runScheduled({ source: 'manual' });
      assert.ok(run.ok, `zamanlanmış çalışma başarısız: ${run.error}`);
      assert.ok(run.ids.includes('selftest-sched') && run.ids.every((id) => id.startsWith('selftest-')), `gerçek hedefe dokunuldu: ${run.ids.join(',')}`);
      assert.ok(run.freed >= 500, `serbest kalan az: ${run.freed}`);
      assert.ok(run.deleted >= 2, `silinen dosya az: ${run.deleted}`);
      assert.ok(!fs.existsSync(path.join(root, 'a.tmp')) && !fs.existsSync(path.join(root, 'alt', 'b.tmp')), 'sandbox dosyaları silinmedi');
      assert.ok(run.backupCount >= 1, '.reg yedeği oluşmadı');
      assert.ok(run.backupDir.startsWith(app.getPath('userData')), '.reg yedeği userData dışında');
      assert.ok(run.backupFiles.includes('hkcu-run.reg'), 'HKCU Run yedeği listede yok');
      const regFile = path.join(run.backupDir, 'hkcu-run.reg');
      assert.ok(fs.existsSync(regFile), 'taze .reg yedeği budama tarafından silinmedi');
      assert.ok(!run.backupFiles.some((name) => !/\.reg$/i.test(name)), 'yedek listesi yabancı klasör içeriyor');
      const raw = fs.readFileSync(regFile);
      assert.ok(raw.length > 0 && /HKEY_CURRENT_USER/i.test(`${raw.toString('utf16le')} ${raw.toString('utf8')}`), '.reg dosyası boş ya da yanlış');
      const log = store.get().scheduleLog ?? [];
      assert.equal(log[0]?.source, 'manual');
      assert.equal(log[0]?.at, run.at);
      assert.equal(log[0]?.backupCount, run.backupCount);
      assert.ok(foreign.every((dir) => fs.existsSync(dir)), 'budama yabancı klasörü sildi');

      /* ---- 0.8.0: the same run also exports the weekly system report ---- */
      assert.ok(run.reportFile && !run.reportError, `haftalık rapor yazılmadı: ${run.reportError}`);
      assert.ok(run.reportFile.startsWith(reportRoot), 'rapor reports/ dışında yazıldı');
      assert.ok(report.REPORT_RE.test(path.basename(run.reportFile)), `rapor adı biçimsiz: ${path.basename(run.reportFile)}`);
      assert.ok(fs.existsSync(run.reportFile), 'rapor dosyası diskte yok');
      assert.ok(fs.readFileSync(run.reportFile, 'utf8').includes('# Novus sistem raporu'), 'rapor içeriği boş/yanlış');
      assert.equal(log[0]?.reportFile, run.reportFile, 'rapor günlük satırına işlenmedi');
      const kept = fs.readdirSync(reportRoot).filter((name) => report.REPORT_RE.test(name));
      assert.equal(kept.length, report.REPORT_KEEP, `rapor sürgüsü ${kept.length} dosya bıraktı`);
      assert.ok(kept.includes(path.basename(run.reportFile)), 'taze rapor sürgü tarafından silindi');
      assert.ok(!seeded.slice(0, 3).some((file) => fs.existsSync(file)), 'en eski raporlar duruyor');

      /* The switch really gates it, and the report is only a bonus for `ok`. */
      const prevWeekly = store.get().settings.weeklyReport;
      try {
        store.setSettings({ weeklyReport: false });
        assert.equal((await schedule.exportWeeklyReport()).skipped, true, 'kapalı haftalık rapor yine de yazdı');
        store.setSettings({ weeklyReport: true });
        const again = await schedule.exportWeeklyReport();
        assert.ok(again.file && !again.error, `açık haftalık rapor yazmadı: ${again.error}`);
        const st = await schedule.status();
        assert.equal(st.weeklyReport, true, 'schedule:status haftalık raporu bildirmiyor');
        assert.equal(st.reportDir, reportRoot, 'schedule:status rapor klasörünü bildirmiyor');
      } finally {
        store.setSettings({ weeklyReport: prevWeekly !== false });
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      for (const dir of foreign) fs.rmSync(dir, { recursive: true, force: true });
      for (const file of seeded) fs.rmSync(file, { force: true });
      /* The run's own report is test residue in a temp profile; drop the whole folder. */
      fs.rmSync(reportRoot, { recursive: true, force: true });
      /* Earlier builds left restored sets here; sweep them so the temp root stays clean. */
      try {
        for (const stale of fs.readdirSync(schedRoot).filter((n) => n.startsWith('imported-'))) {
          fs.rmSync(path.join(schedRoot, stale), { recursive: true, force: true });
        }
      } catch { /* best effort */ }
    }
  });

  /* 0.7.0: network diagnostics — host sanitising + localized output parsing. */
  await check('netdiag: host sanitising and ping/trace parsing', () => {
    assert.equal(netdiag.sanitizeHost('https://www.google.com/search?q=x'), 'www.google.com');
    assert.equal(netdiag.sanitizeHost('8.8.8.8'), '8.8.8.8');
    assert.equal(netdiag.sanitizeHost('80'), null, 'bare number accepted');
    assert.equal(netdiag.sanitizeHost('a b'), null, 'space accepted');
    assert.equal(netdiag.sanitizeHost('evil;calc'), null, 'semicolon accepted');
    assert.equal(netdiag.sanitizeHost(''), null, 'empty accepted');
    assert.equal(netdiag.sanitizeHost('1.2.3.4 && calc.exe'), null, 'shell metachars accepted');

    const tr = netdiag.parsePing([
      '127.0.0.1 yanıt: zaman=12,4ms TTL=128',
      '127.0.0.1 yanıt: zaman=13,6ms TTL=128',
      '127.0.0.1 ping istatistikleri:',
      '    Gönderilen = 2, Alınan = 2, Kayıp = 0 (%0 kayb),',
      '    En az = 12,4ms, En çok = 13,6ms, Ortalama = 13,0ms',
    ].join('\n'));
    assert.equal(tr.loss, 0, 'kayıp yüzdesi okunamadı');
    assert.ok(tr.replied >= 1 && Number.isFinite(tr.avg), 'ortalama hesaplanmadı');
    assert.ok(tr.min <= tr.avg && tr.avg <= tr.max, 'min/avg/max sıralaması bozuk');
    assert.equal(netdiag.parsePing(null).avg, null, 'boş girdide ortalama var');
    assert.equal(netdiag.parsePing('').replied, 0, 'boş girdide yanıt var');

    // Real Windows output is usually sub-millisecond on loopback: "time<1ms" with an
    // integer summary line. Neither carries the "=12,4ms" shape the first parser wanted.
    const en = netdiag.parsePing([
      'Pinging 127.0.0.1 with 32 bytes of data:',
      'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128',
      'Reply from 127.0.0.1: bytes=32 time=2ms TTL=128',
      'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128',
      'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128',
      'Ping statistics for 127.0.0.1:',
      '    Packets: Sent = 4, Received = 4, Lost = 0 (0% loss),',
      'Approximate round trip times in milli-seconds:',
      '    Minimum = 0ms, Maximum = 2ms, Average = 0ms',
    ].join('\n'));
    assert.equal(en.sent, 4, 'gönderilen sayısı okunamadı');
    assert.equal(en.replied, 4, 'yanıt sayısı okunamadı');
    assert.equal(en.loss, 0, 'ingilizce kayıp okunamadı');
    assert.equal(en.avg, 0, 'özet ortalaması kullanılmadı');
    assert.equal(en.max, 2, 'özet en yüksek değeri kullanılmadı');

    const trSub = netdiag.parsePing([
      '127.0.0.1 yanıt veriyor: zaman<1ms TTL=128',
      '127.0.0.1 yanıt veriyor: zaman<1ms TTL=128',
      '127.0.0.1 ping istatistikleri:',
      '    Gönderilen = 2, Alınan = 2, Kayıp = 0 (%0 kayb),',
      '    En az = 0ms, En çok = 1ms, Ortalama = 0ms',
    ].join('\n'));
    assert.equal(trSub.replied, 2, 'türkçe "yanıt veriyor" sayılmadı');
    assert.equal(trSub.min, 0, 'türkçe özet en az değeri okunamadı');

    const dead = netdiag.parsePing([
      'İstek zaman aşımına uğradı.',
      '10.255.255.1 ping istatistikleri:',
      '    Gönderilen = 4, Alınan = 0, Kayıp = 4 (%100 kayb),',
    ].join('\n'));
    assert.equal(dead.loss, 100, 'tam kayıp okunamadı');
    assert.equal(dead.replied, 0, 'yanıtsız ölçümde yanıt var');
    assert.equal(dead.avg, null, 'yanıtsız ölçümde ortalama üretildi');

    const rows = netdiag.parseTrace([
      '  1     1 ms     1 ms    <1 ms  192.168.1.1',
      '  2    10 ms     9 ms    11 ms  10.0.0.1',
      '  3     *        *        *     Zaman aşımı.',
      '  4    20 ms    21 ms    20 ms  server.example.com [93.184.216.34]',
    ].join('\n'));
    assert.equal(rows.length, 4, 'hop sayısı yanlış');
    assert.equal(rows[0].host, '192.168.1.1');
    assert.equal(rows[0].ms, 1);
    assert.equal(rows[2].host, '*', 'zaman aşımı satırı işlenmedi');
    assert.equal(rows[3].host, 'server.example.com');
    assert.equal(rows[3].ms, 20);
  });

  /* 0.7.0: GPU online helpers — pure version compare + landing-page parse. */
  await check('gpu online: version compare and latest-version parser', () => {
    assert.equal(gpu.compareVersions('572.16', '560.94'), 1);
    assert.equal(gpu.compareVersions('552.22', '552.22'), 0);
    assert.equal(gpu.compareVersions('550.1', '550.10'), -1);
    assert.equal(gpu.compareVersions('552.22', null), 1, 'null sürüm daha büyük sayıldı');
    assert.equal(gpu.parseNvidiaLatest('\n   566.36   \n'), '566.36', 'çıplak satır okunamadı');
    assert.equal(gpu.parseNvidiaLatest('Get your <a>driver version 572.44</a> now'), '572.44', 'html kalıbı okunamadı');
    assert.equal(gpu.parseNvidiaLatest('no versions here'), null, 'sürüm olmayan metinde değer üretildi');
  });

  /* 0.7.0: game auto-detection classifier (pure). */
  await check('profiles: game candidate classifier', () => {
    const rows = [
      { name: 'cs2', windowTitle: 'Counter-Strike 2', description: 'Counter-Strike 2' },
      { name: 'explorer', windowTitle: 'File Explorer', description: 'Windows Explorer' },
      { name: 'novushelper', windowTitle: 'Novus', description: 'Novus helper' },
      { name: 'somegame', windowTitle: 'Some Game', description: 'Some Game (2024)' },
      { name: 'headlessexe', windowTitle: '   ', description: 'Cool Game (2023)' },
    ];
    const out = profiles.classifyGameCandidates(rows, []);
    const byProc = Object.fromEntries(out.map((c) => [c.process, c]));
    assert.ok(byProc.cs2 && byProc.cs2.confidence === 100, 'bilinen oyun 100 güvenle işaretlenmedi');
    assert.ok(byProc.somegame && byProc.somegame.confidence === 80, 'yıl sezgisi çalışmadı');
    assert.ok(!byProc.explorer, 'sistem süreci oyun sayıldı');
    assert.ok(!byProc.novushelper, 'kendi uygulaması oyun sayıldı');
    assert.ok(!byProc.headlessexe, 'penceresiz süreç aday oldu');
    assert.equal(out[0].process, 'cs2', 'adaylar güvene göre sıralanmadı');
    const filtered = profiles.classifyGameCandidates(rows, [{ process: 'cs2' }]);
    assert.ok(!filtered.some((c) => c.process === 'cs2'), 'mevcut profil yeniden önerildi');
  });

  /* 0.7.0: games library filter (pure over scanned app rows). */
  await check('apps: gamesOf narrows a scan to games', () => {
    const games = apps.gamesOf([
      { name: 'Steam', source: 'steam', kind: 'app' },
      { name: 'Notepad', group: 'accessories', kind: 'app' },
      { name: 'Grand Theft Auto V', group: 'games', kind: 'app' },
      { name: 'Docs', kind: 'url' },
    ]);
    const names = games.map((g) => g.name);
    assert.equal(games.length, 2, `beklenmeyen oyun listesi: ${names.join(', ')}`);
    assert.ok(names.includes('Steam') && names.includes('Grand Theft Auto V'));
  });

  /* 0.7.0: battery + disk health mappers (pure over canned CIM rows). */
  await check('health: battery wear and disk/TRIM report mapping', () => {
    const none = health.batteryReport({ batteries: [], chemistry: [] });
    assert.equal(none.hasBattery, false);
    const good = health.batteryReport({
      batteries: [{ estimatedCharge: 80, batteryStatus: 2 }],
      chemistry: [{ designCapacity: 50000, fullChargeCapacity: 42500 }],
    });
    assert.equal(good.hasBattery, true);
    assert.equal(good.wear, 15, 'yıpranma yüzdesi yanlış');
    assert.equal(good.grade, 'iyi');
    assert.equal(good.percent, 80);
    assert.equal(good.charging, true);
    const bad = health.batteryReport({
      batteries: [{ estimatedCharge: 40, batteryStatus: 1 }],
      chemistry: [{ designCapacity: 50000, fullChargeCapacity: 30000 }],
    });
    assert.equal(bad.wear, 40);
    assert.equal(bad.grade, 'kritik');
    const disks = health.diskHealthReport({
      drives: [{ model: 'Samsung SSD 980', size: 500 * 1024 ** 3, mediaType: 'SSD Fixed', status: 'OK' }],
      trim: 0,
    });
    assert.equal(disks.trim, true, 'TRIM 0 açık sayılmadı');
    assert.equal(disks.disks[0].media, 'SSD');
    assert.equal(disks.disks[0].tone, 'success');
    assert.equal(health.diskHealthReport({ drives: [], trim: 1 }).trim, false, 'TRIM 1 kapalı sayılmadı');
    assert.equal(health.diskHealthReport({ drives: [{ model: 'X', status: 'Unknown' }], trim: null }).disks[0].tone, 'muted');

    // Win32_DiskDrive.MediaType says "Fixed hard local media" for SSDs too — it must never
    // be read as HDD; the SSD/HDD answer comes from Get-PhysicalDisk matched on model name.
    const ambiguous = health.diskHealthReport({
      drives: [{ model: 'HI-LEVEL ELITE SERI 256GB', size: 256 * 1024 ** 3, mediaType: 'Fixed hard local media', status: 'OK' }],
      trim: 0,
    });
    assert.equal(ambiguous.disks[0].media, 'Disk', 'MediaType tek başına SSD/HDD sayıldı');
    const paired = health.diskHealthReport({
      drives: [
        { model: 'HI-LEVEL ELITE SERI 256GB', mediaType: 'Fixed hard local media', status: 'OK' },
        { model: 'WDC WD5000AADS-00S9B1', mediaType: 'Fixed hard local media', status: 'OK' },
      ],
      physical: [
        { model: 'HI-LEVEL ELITE SERI 256GB ATA Device', media: 'SSD', health: 'Healthy', size: 256 * 1024 ** 3 },
        { model: 'WDC WD5000AADS-00S9B1', media: 'HDD', health: 'Warning', size: 500 * 1024 ** 3 },
      ],
      trim: 0,
    });
    assert.equal(paired.disks[0].media, 'SSD', 'fiziksel disk eşleşmesiyle SSD bulunamadı');
    assert.equal(paired.disks[1].media, 'HDD', 'fiziksel disk eşleşmesiyle HDD bulunamadı');
    assert.equal(paired.disks[0].size, 256 * 1024 ** 3, 'boyut fiziksel satırdan alınmadı');
    assert.equal(health.diskHealthReport({ drives: [{ model: 'Samsung 980' }], physical: [{ model: 'Samsung 980', media: 'SSD', health: 'Healthy' }], trim: null }).disks[0].tone, 'success', 'Healthy durumu başarı sayılmadı');
    assert.equal(health.diskHealthReport({ drives: [{ model: 'Samsung 980' }], physical: [{ model: 'Samsung 980', media: 'SSD', health: 'Warning' }], trim: null }).disks[0].tone, 'warning', 'Warning durumu uyarı sayılmadı');
  });

  /* 0.7.0: backup validate → export → import round trip against the live store. */
  await check('backup: validate, export and import round trip', () => {
    assert.ok(backup.validateBackup({}).error, 'boş nesne kabul edildi');
    assert.ok(backup.validateBackup({ format: 'other', data: {} }).error, 'yanlış format kabul edildi');
    assert.ok(backup.validateBackup({ format: backup.FORMAT, data: { links: 'nope' } }).error, 'liste olmayan bağlantılar kabul edildi');
    assert.equal(backup.validateBackup({ format: backup.FORMAT, data: { settings: {}, links: [] } }).ok, true);
    assert.ok(backup.validateBackup({ format: backup.FORMAT, data: {}, reg: 'x' }).error, 'bozuk reg kabul edildi');
    assert.ok(backup.exportBackup('relative/path.json').error, 'göreceli yol kabul edildi');

    const before = JSON.parse(JSON.stringify(store.get()));
    const root = path.join(os.tmpdir(), `novus-backup-${process.pid}`);
    const file = path.join(root, 'novus-yedek.json');
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(backup.importRoot(), { recursive: true, force: true });
    const scheduledBefore = (() => { try { return fs.readdirSync(backup.backupRoot()).sort(); } catch { return []; } })();
    const made = [];
    try {
      const exp = backup.exportBackup(file);
      assert.ok(!exp.error && fs.existsSync(exp.file), `dışa aktarma başarısız: ${exp.error}`);
      assert.ok(exp.bytes > 0 && Number.isInteger(exp.regCount), 'dışa aktarma alanları eksik');
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(parsed.format, backup.FORMAT);
      assert.equal(backup.validateBackup(parsed).ok, true, 'üretilen dosya doğrulanamadı');

      const imp = backup.importBackup(file);
      assert.ok(imp.ok, `içe aktarma başarısız: ${imp.error}`);
      assert.ok(imp.safety && imp.counts && typeof imp.regRestored === 'number');

      /* Regression (0.7.0): restored sets belong to backups/imported. Dropping them into
         backups/scheduled made schedule.js count them as newer snapshots and prune the
         real one it had just written. Four imports must also respect IMPORT_KEEP. */
      for (let i = 0; i < 4; i += 1) {
        const docFile = path.join(root, `sentetik-${i}.json`);
        fs.writeFileSync(docFile, JSON.stringify({
          format: backup.FORMAT,
          version: 1,
          exportedAt: 1767225600000 + i * 60000, // 2026-01-01T00:00, 00:01, 00:02, 00:03
          data: { settings: {}, links: [] },
          reg: [{ dir: '20260101-000000', name: 'hkcu-run.reg', data: Buffer.from('HKEY_CURRENT_USER\\test', 'utf16le').toString('base64') }],
        }), 'utf8');
        const one = backup.importBackup(docFile);
        assert.ok(one.ok && one.regRestored === 1, `sentetik içe aktarma ${i}: ${one.error}`);
        assert.ok(one.regDir.startsWith(backup.importRoot()) && fs.existsSync(path.join(one.regDir, 'hkcu-run.reg')), 'geri yüklenen .reg backups/imported altına yazılmadı');
      }
      const kept = fs.readdirSync(backup.importRoot()).sort();
      assert.equal(kept.length, backup.IMPORT_KEEP, `aktarılan set sayısı budanmadı: ${kept.join(',')}`);
      assert.ok(!kept.some((name) => name.endsWith('00-00-00')), 'en eski set silinmedi');
      assert.deepEqual((() => { try { return fs.readdirSync(backup.backupRoot()).sort(); } catch { return []; } })(), scheduledBefore, 'içe aktarma zamanlanmış yedek klasörüne dokundu');

      /* Regression: older builds left restored sets inside backups/scheduled. Their names
         sort after every numeric stamp, so collection must still prefer the real snapshots. */
      const legacy = path.join(backup.backupRoot(), 'imported-2030-01-01T00-00-00');
      const stamps = ['20200101-000000', '20200102-000000', '20200103-000000', '20200104-000000'];
      made.push(legacy, ...stamps.map((name) => path.join(backup.backupRoot(), name)));
      for (const dir of made) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'hkcu-run.reg'), Buffer.from('HKEY_CURRENT_USER\\x', 'utf16le'));
      }
      const collected = backup.collectRegBackups();
      assert.ok(collected.length >= 3, `gerçek setler derlenemedi: ${collected.length}`);
      assert.ok(collected.every((entry) => /^\d{8}-\d{6}$/.test(entry.dir)), `yabancı klasör derlendi: ${[...new Set(collected.map((entry) => entry.dir))].join(',')}`);
      assert.ok(!collected.some((entry) => entry.dir === 'imported-2030-01-01T00-00-00'), 'eski aktarım klasörü tercih edildi');
    } finally {
      store.update((doc) => { for (const key of Object.keys(doc)) delete doc[key]; Object.assign(doc, before); });
      fs.rmSync(root, { recursive: true, force: true });
      for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(backup.importRoot(), { recursive: true, force: true });
      try {
        for (const leftover of fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('novus-data.pre-import-'))) {
          fs.rmSync(path.join(path.dirname(store.file), leftover), { force: true });
        }
      } catch { /* best effort */ }
    }
  });

  /* 0.7.0: system report Markdown builder + filename + path guard.
     1.0.0: the headings are dictionary keys, so one machine answers in two languages — proved
     by rendering the same fixture twice and requiring the foreign headings to be absent. */
  await check('report: markdown build, filename and path guard', async () => {
    assert.match(report.suggestedFileName(new Date(2026, 11, 20, 9, 5)), /^novus-rapor-20261220-0905\.md$/);
    const fixture = {
      info: { version: '0.7.0', electron: '38', chrome: '140', node: '22', platform: 'win32', release: '10.0.19045', arch: 'x64' },
      stats: { cpu: { model: 'Test CPU', cores: 8 }, memory: { used: 1, total: 4, percent: 25 }, uptimeSeconds: 3700, powerPlan: 'Yüksek' },
      gpus: { gpus: [{ name: 'RTX 4070', vendorName: 'NVIDIA', driverLabel: '572.16', driverDate: Date.now(), statusLabel: 'Güncel' }] },
      drives: [{ label: 'C', letter: 'C:', used: 100, total: 500, percent: 20 }],
      healthDoc: { hasBattery: false, trim: true, disks: [] },
      scheduleDoc: { installed: false },
      profileDoc: { log: [] },
    };
    const previousLang = store.get().settings.lang;
    try {
      for (const [code, other] of [['tr', 'en'], ['en', 'tr']]) {
        store.setSettings({ lang: code });
        const dict = require(`../shared/locales/${code}.json`);
        const foreign = require(`../shared/locales/${other}.json`);
        const md = report.buildMarkdown(fixture);
        for (const key of ['rpt.title', 'rpt.section.hardware', 'rpt.section.gpus', 'rpt.section.disks', 'rpt.section.records']) {
          assert.ok(md.includes(dict[key]), `rapor başlığı ${code} dilinde değil: ${key}`);
        }
        assert.ok(md.includes('RTX 4070') && md.includes('TRIM'), 'içerik eksik');
        assert.ok(!md.includes(foreign['rpt.section.gpus']), `başlık öteki dilde de kalıyor: ${other}`);
      }
    } finally {
      store.setSettings({ lang: previousLang });
    }
    const bad = await report.writeReport('relative.md');
    assert.ok(bad.error, 'göreceli yola rapor yazıldı');
  });

  /*
    0.8.0: system tray. The menu is a plain template and the close decision a pure predicate,
    so the two things that used to be invisible to a test are now proven: a tray action can
    never crash main, and an intentional quit is not swallowed by close-to-tray.
  */
  await check('tray: menu template, close predicate and status', () => {
    const rows = tray.menuTemplate({});
    assert.deepEqual(rows.map((row) => row.id).filter(Boolean), ['open', 'boost', 'tab', 'report', 'keep', 'quit'], 'menü satırları eksik');
    assert.equal(rows.find((row) => row.id === 'keep')?.type, 'checkbox', 'bekleme anahtarı onay kutusu değil');

    const fired = [];
    const menu = tray.buildMenu({
      keepEnabled: true,
      onOpen: () => fired.push('open'),
      onBoost: () => fired.push('boost'),
      onNewTab: () => fired.push('tab'),
      onReport: () => fired.push('report'),
      onToggleKeep: () => fired.push('keep'),
      onQuit: () => fired.push('quit'),
    });
    const byLabel = new Map(menu.items.filter((item) => item.label).map((item) => [item.label, item]));
    /* 1.0.0: the tray is main-process UI, so its words come from the dictionary too — reading
       them back out of the locale file is the only way to notice a hardcoded label. */
    const hereCode = lang.currentLang();
    const otherCode = hereCode === 'en' ? 'tr' : 'en';
    const trayDict = require(`../shared/locales/${hereCode}.json`);
    const otherDict = require(`../shared/locales/${otherCode}.json`);
    const expected = {
      open: trayDict['tray.open'],
      boost: trayDict['tray.boost'],
      tab: trayDict['tray.newTab'],
      report: trayDict['tray.report'],
      keep: trayDict['tray.keep'],
      quit: trayDict['tray.quit'],
    };
    /* Read the checkbox state before the loop: clicking a MenuItem flips it, which is
       exactly why `applyMenu` rebuilds the whole menu after the setting changes. */
    assert.equal(byLabel.get(expected.keep).checked, true, 'onay kutusu durumu taşınmıyor');
    for (const [action, label] of Object.entries(expected)) {
      const item = byLabel.get(label);
      assert.ok(item, `menü satırı yok: ${label}`);
      item.click();
      assert.equal(fired[fired.length - 1], action, `yanlış eylem: ${label} → ${fired[fired.length - 1]}`);
    }
    assert.equal(fired.length, 6, 'tepsi eylemlerinden biri kayboldu');

    const trap = tray.buildMenu({ onQuit: () => { throw new Error('tuzak'); } });
    const quitItem = trap.items.find((item) => item.label === expected.quit);
    assert.ok(quitItem, 'çıkış satırı kurulmadı');
    assert.doesNotThrow(() => quitItem.click(), 'tepsi eylemi ana süreci çökertti');

    assert.equal(tray.shouldHideOnClose({}), false, 'ayar yokken pencere saklanıyor');
    assert.equal(tray.shouldHideOnClose({ setting: true, trayReady: true }), true, 'tepsi yakalamıyor');
    assert.equal(tray.shouldHideOnClose({ setting: true, trayReady: true, quitting: true }), false, 'çıkış tepsiye takıldı');
    assert.equal(tray.shouldHideOnClose({ setting: true, trayReady: false }), false, 'tepsi olmadan pencere saklandı');

    /* `--selftest` never raises a tray, so nothing may pretend one exists. */
    assert.equal(tray.trayReady(), false, 'selftest tepsi oluşturdu');
    assert.equal(tray.isQuitting(), false, 'kapanış çıkış sayılıyor');
    assert.equal(tray.refreshTrayMenu(), false, 'tepsi yokken menü yenilendi');
    assert.equal(tray.hideToTray(null)?.error, trayDict['tray.noTray'], 'tepsi yokken pencere gizlenebiliyor');

    const status = tray.status();
    assert.equal(status.ready, false, 'tepsi durumu yalan söylüyor');
    assert.equal(typeof status.closeToTray, 'boolean');
    assert.equal(status.reportsDir, report.reportRoot(), 'Ayarlar rapor klasörünü yanlış bildiriyor');
    assert.equal(status.reportKeep, report.REPORT_KEEP, 'rapor saklama sayısı bildirilmiyor');
    assert.equal(status.hintCooldownDays, 7, 'ipucu bekleme süresi 7 gün değil');

    const icon = tray.trayIcon();
    assert.ok(!icon.isEmpty(), 'tepsi simgesi boş');
    assert.equal(icon.getSize().width, 16, 'tepsi simgesi 16px değil');

    /* Ayarlar and the tray checkbox must read the very same switch. */
    const prevClose = store.get().settings.closeToTray;
    try {
      store.setSettings({ closeToTray: false });
      assert.equal(tray.closeToTrayEnabled(), false, 'kapalı ayar okunmadı');
      assert.equal(tray.shouldHideOnClose({ setting: tray.closeToTrayEnabled(), trayReady: true }), false, 'kapalıyken pencere saklandı');
      store.setSettings({ closeToTray: true });
      assert.equal(tray.closeToTrayEnabled(), true, 'açık ayar okunmadı');
    } finally {
      store.setSettings({ closeToTray: prevClose !== false });
    }

    /* A rebuilt menu follows the new language. The balloons are built from the same table, so
       every notification key has to exist in both — a missing one would fall back to Turkish. */
    const prevLang = store.get().settings.lang;
    try {
      store.setSettings({ lang: otherCode });
      const labels = new Set(tray.buildMenu({}).items.filter((item) => item.label).map((item) => item.label));
      assert.ok(labels.has(otherDict['tray.quit']), 'tepsi menüsü dili takip etmiyor');
      assert.ok(!labels.has(trayDict['tray.quit']), 'tepsi menüsü eski dilde kaldı');
      for (const key of Object.keys(otherDict)) {
        if (!key.startsWith('tray.')) continue;
        assert.ok(typeof otherDict[key] === 'string' && otherDict[key].length, `tepşi anahtarı boş: ${key}`);
        assert.notEqual(otherDict[key], trayDict[key], `tepşi anahtarı çevrilmemiş: ${key}`);
      }
    } finally {
      store.setSettings({ lang: prevLang });
    }
  });

  await check('renderer bundle is built', () => {
    const index = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');
    assert.ok(fs.existsSync(index), `eksik: ${index} → npm run build:renderer`);
    const html = fs.readFileSync(index, 'utf8');
    assert.ok(html.includes('assets/novus.js'), 'bundle referenced with the wrong name');
    assert.ok(!/\.\/js\//.test(html), 'legacy vanilla scripts are still referenced');
  });

  await check('renderer shell mounted (React via app://)', () => {
    assert.ok(mounted, '[data-page] bulunamadı — arayüz ayağa kalkmadı');
  });

  /* ---------------------------------------------------------------- i18n (0.9.0)
   * Two dictionaries and one rule: they must never drift. A missing English key would fall
   * back to Turkish and look fine until someone notices half the menu is still Turkish, and a
   * drifted `{placeholder}` would silently print the raw brace instead of a name. */
  await check('i18n: tr/en key sets and placeholders are identical', () => {
    const tr = require('../shared/locales/tr.json');
    const en = require('../shared/locales/en.json');
    const trKeys = Object.keys(tr).sort();
    const enKeys = Object.keys(en).sort();
    const onlyTr = trKeys.filter((key) => !enKeys.includes(key));
    const onlyEn = enKeys.filter((key) => !trKeys.includes(key));
    assert.deepEqual([onlyTr, onlyEn], [[], []], 'anahtarlar aynı değil');
    const holes = trKeys.filter((key) => !String(tr[key]).trim() || !String(en[key]).trim());
    assert.deepEqual(holes, [], 'boş çeviri var');
    const shapes = (text) => (String(text).match(/\{\w+\}/g) ?? []).sort().join(',');
    const drift = trKeys.filter((key) => shapes(en[key]) !== shapes(tr[key]));
    assert.deepEqual(drift, [], 'yer tutucular uyuşmuyor');
    assert.ok(trKeys.length >= 260, `sözlük küçülmüş: ${trKeys.length}`);
    // Endonyms are the one thing that must read identically in both files.
    for (const code of ['tr', 'en']) {
      assert.equal(en[`lang.name.${code}`], tr[`lang.name.${code}`], `${code} endonimi çevrilmiş`);
    }
    assert.equal(tr['lang.name.tr'], 'Türkçe');
    assert.equal(tr['lang.name.en'], 'English');
  });

  /* Every string the code asks the dictionary for has to exist. A typo here is invisible on
     screen — the callers all have a fallback — which is exactly why it is checked statically. */
  await check('i18n: every dictionary key used in the source exists', () => {
    const keys = Object.keys(require('../shared/locales/tr.json'));
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'locales' ? [] : walk(full);
      return /\.(js|jsx)$/.test(entry.name) && entry.name !== 'selftest.js' ? [full] : [];
    });
    const missing = [];
    const orphans = [];
    for (const file of walk(path.join(__dirname, '..'))) {
      const text = fs.readFileSync(file, 'utf8');
      const at = (whole, key) => `${key} ← ${path.basename(file)}`;
      for (const match of text.matchAll(/\b(?:lang\.)?t(?:Now)?\(\s*(['"])([a-z][\w-]*(?:\.[\w-]+)*)\1/g)) {
        if (!keys.includes(match[2])) missing.push(at(match[0], match[2]));
      }
      for (const match of text.matchAll(/\b(?:lang\.)?t(?:Now)?\(\s*`([a-z][\w-]*(?:\.[\w-]+)*)\.\$\{/g)) {
        const prefix = `${match[1]}.`;
        if (!keys.some((key) => key.startsWith(prefix))) orphans.push(at(match[0], prefix));
      }
    }
    assert.deepEqual(missing, [], 'sözlükte olmayan anahtar kullanılıyor');
    assert.deepEqual(orphans, [], 'çözümlenen anahtar ailesi boş');
  });

  /*
    1.0.0 (çeviriyi derinleştir): the interface has no words of its own any more. Everything visible
    in src/renderer and src/preload is looked up in the dictionaries, which is what makes the tray
    balloons and the report headings switch together with the pages.

    Comments stay Turkish on purpose — they explain the product to the people building it. The four
    files below are the whole exception list, each for a reason that is not copy:
      · lib/nav.js    last-resort route titles, used only if a dictionary entry is ever missing
      · lib/i18n.js   endonyms: "Türkçe" is what Turkish calls itself, in Turkish
      · lib/fuzzy.js  the Turkish→ASCII folding table, which is search data
      · main.jsx      boot diagnostics logged before the language store exists
    `components/icons/novus-set.js` is the 500-row icon catalogue: its labels and keywords are
    searchable data and belong to the documented `rd.mainTexts` follow-up.
  */
  await check('i18n: the interface carries no hardcoded copy', () => {
    const TR = /[ğüşöçıĞÜŞÖÇİ]/;
    const SKIP = ['lib/nav.js', 'lib/i18n.js', 'lib/fuzzy.js', 'main.jsx'];
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
    const offenders = [];
    for (const area of ['renderer', 'preload']) {
      const base = path.join(__dirname, '..', area);
      for (const file of walk(base)) {
        if (!/\.(js|jsx)$/.test(file)) continue;
        const rel = path.relative(base, file).split(path.sep).join('/');
        if (SKIP.includes(rel) || rel === 'components/icons/novus-set.js') continue;
        /* Blank block comments in place — dropping them would shift every reported line number. */
        const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '));
        text.split(/\r?\n/).forEach((line, index) => {
          const code = line.replace(/^\s*\/\/.*$/, '');
          if (!TR.test(code)) return;
          offenders.push(`${rel}:${index + 1}: ${code.trim().slice(0, 70)}`);
        });
      }
    }
    assert.deepEqual(offenders, [], 'sözlük dışında kalmış arayüz metni');
  });

  /*
    1.0.0 (paketleme): packaging is a product surface, not a build accident. One installer exe,
    a named shortcut the user can find, and a signing setup that only waits for a certificate.
    Deliberately no certificate here: `npm run dist` reads CSC_LINK / CSC_KEY_PASSWORD from the
    environment, so nothing secret is ever committed. What IS pinned is the timestamp server —
    without it a signed build stops verifying the day the certificate expires.
  */
  await check('packaging: installer, shortcut and signing contract', () => {
    const root = path.join(__dirname, '..', '..');
    const pkg = require(path.join(root, 'package.json'));

    /*
      Run from a packaged build there is no repository on disk — `root` is the archive itself and
      the manifest inside it no longer carries a `build` block. What can still be proved is the
      shipped shape, which is the part that used to break: a half-written asar entry has the right
      length and the wrong bytes, so the main process dies on line 1 before any window appears.
    */
    if (app.isPackaged) {
      const base = app.getAppPath();
      assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `paketlenmiş sürüm semver değil: ${pkg.version}`);
      assert.equal(pkg.main, 'src/main/index.js', 'paketlenmiş giriş noktası farklı');
      assert.equal(pkg.productName, 'Novus', 'paketlenmiş ürün adı farklı');
      assert.ok(base.includes('app.asar'), `uygulama asar içinde değil: ${base}`);
      assert.equal(app.getVersion(), pkg.version, 'app.getVersion paketlenmiş manifesti söylemiyor');
      for (const rel of ['src/main/index.js', 'src/main/ipc.js', 'src/main/store.js', 'src/main/tabs.js',
        'src/main/update.js', 'src/main/lang.js', 'src/main/tray.js', 'src/preload/index.js']) {
        const text = fs.readFileSync(path.join(base, rel), 'utf8');
        // eslint-disable-next-line no-new
        new vm.Script(text, { filename: rel });
      }
      for (const rel of ['src/shared/locales/tr.json', 'src/shared/locales/en.json']) {
        const doc = JSON.parse(fs.readFileSync(path.join(base, rel), 'utf8'));
        assert.ok(Object.keys(doc).length > 1000, `paketlenmiş sözlük eksik: ${rel}`);
      }
      /* Minimum sizes, not exact ones: a truncated write keeps the entry and loses the tail, and
         `index.html` is legitimately tiny while the bundle is a megabyte. */
      const served = {
        'dist/renderer/index.html': 400,
        'dist/renderer/assets/novus.js': 200000,
        'dist/renderer/assets/novus.css': 20000,
        'dist/renderer/brand/novus-stream.png': 10000,
      };
      for (const [rel, min] of Object.entries(served)) {
        const size = fs.statSync(path.join(base, rel)).size;
        assert.ok(size > min, `paketlenmiş arayüz dosyası yarım: ${rel} (${size}B)`);
      }
      assert.ok(fs.readFileSync(path.join(base, 'dist/renderer/index.html'), 'utf8').includes('novus.js'),
        'paketlenmiş index.html bundle’ı bağlamıyor');
      /* PowerShell cannot read through an asar, so the elevated helper must live in the twin. */
      const helper = path.join(base.replace('app.asar', 'app.asar.unpacked'), 'src', 'main', 'win', 'clean-elevated.ps1');
      assert.ok(fs.existsSync(helper), `yükseltilmiş betik asar dışında değil: ${helper}`);
      assert.ok(fs.existsSync(path.join(path.dirname(process.execPath), 'resources', 'app.asar')), 'paketlenmiş arşiv yok');
      return;
    }

    const build = pkg.build ?? {};
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `sürüm semver değil: ${pkg.version}`);
    assert.equal(pkg.main, 'src/main/index.js', 'giriş noktası paketlenmiş yola uymuyor');
    assert.equal(build.appId, 'com.novus.control');
    assert.equal(build.productName, pkg.productName, 'builder adı ile paket adı ayrıştı');
    assert.equal(build.asar, true, 'dağıtım asarsız');
    assert.ok(build.asarUnpack.includes('src/main/win/**'), 'yükseltilmiş PowerShell betiği asar dışında değil');
    assert.ok(build.files.includes('!node_modules/**'), 'bağımlılıklar paketin içine giriyor');
    assert.ok(build.files.includes('dist/renderer/**/*'), 'derlenmiş arayüz pakete girmiyor');
    assert.ok(fs.existsSync(path.join(root, 'src/main/win/clean-elevated.ps1')), 'clean-elevated.ps1 yok');

    // Artefacts stay out of the repository, and the archive is read from the folder these scripts write.
    assert.equal(build.directories.output, 'release', 'çıktı klasörü beklenenden farklı');
    const ignored = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    for (const entry of ['dist/', 'release/', '.tmp/']) {
      assert.ok(ignored.includes(entry), `.gitignore ${entry} satırını içermiyor`);
    }
    assert.ok(fs.existsSync(path.join(root, 'scripts/check-dist.cjs')), 'paket doğrulama betiği yok');
    for (const [name, flag] of [['dist', '--win nsis'], ['dist:portable', '--win portable'], ['dist:dir', '--dir']]) {
      const script = String(pkg.scripts[name] ?? '');
      assert.ok(script.includes(flag), `${name} doğru hedefi üretmiyor: ${script}`);
      /* An installer that was never rebuilt or never opened is the exact bug this script exists for. */
      assert.ok(script.includes('build:renderer'), `${name} arayüzü derlemeden paketleniyor`);
      assert.ok(script.includes('check:dist'), `${name} paketi açmadan geçiyor`);
      /* Building a package is not publishing it: a local run must never upload, and it still has
         to be told which feed it belongs to, because that is what makes electron-builder write
         `latest.yml` next to the installer at all. */
      assert.ok(script.includes('--publish never'), `${name} paketi kendiliğinden yayınlıyor: ${script}`);
    }
    assert.ok(String(pkg.scripts['dist:publish'] ?? '').includes('--publish always'), 'dist:publish yayınlamıyor');

    assert.equal(build.nsis.oneClick, false, 'tek tıklama kurulumu klasör seçtirmiyor');
    assert.equal(build.nsis.allowToChangeInstallationDirectory, true, 'kurulum klasörü seçilemiyor');
    assert.equal(build.nsis.perMachine, false, 'kurulum makineye yazılmaya çalışıyor');
    assert.equal(build.nsis.createDesktopShortcut, true, 'masaüstü kısayolu yok');
    assert.equal(build.nsis.createStartMenuShortcut, true, 'başlat menüsü kısayolu yok');
    assert.equal(build.nsis.shortcutName, 'Novus', 'kısayol adı ürün adından farklı');
    assert.equal(build.nsis.uninstallDisplayName, 'Novus', 'kaldırma listesi adı farklı');
    assert.equal(build.nsis.artifactName, 'Novus-Setup-${version}.${ext}');
    assert.equal(build.portable.artifactName, 'Novus-Portable-${version}.${ext}');
    const publish = Array.isArray(build.publish) ? build.publish[0] : build.publish;
    assert.equal(publish?.provider, 'github', 'güncelleme akışı bir depoya bağlanmamış');
    assert.equal(publish?.releaseType, 'release', 'yayın taslak (draft) olarak bırakılmış');
    const feed = `${publish.owner}/${publish.repo}`;
    assert.match(feed, /^[\w.-]+\/[\w.-]+$/, `yayın adresi owner/repo değil: ${feed}`);
    const declared = String(pkg.repository?.url ?? '').match(/github\.com[:/]([^/]+\/[^/.]+)/)?.[1] ?? '';
    assert.equal(feed, declared, `publish adresi ${feed} ile repository ${declared} ayrıştı`);
    assert.equal(feed, store.defaultSettings().updateRepo, 'paket yayını ile kartın varsayılan deposu farklı');

    const signtool = build.win.signtoolOptions ?? {};
    assert.match(String(signtool.timeStampServer), /^http/, 'imza zaman damgası ayarlanmamış');
    assert.match(String(signtool.rfc3161TimeStampServer), /^http/, 'RFC3161 zaman damgası ayarlanmamış');
    assert.ok(!/certificate(File|Password|Sha1)/i.test(JSON.stringify(build.win)), 'sertifika ayarlara gömülmüş');

    for (const icon of [build.win.icon, 'build/icon.png', 'build/icon-16.png', 'build/icon-32.png']) {
      assert.ok(fs.existsSync(path.join(root, icon)), `builder simgesi eksik: ${icon}`);
    }
  });

  /* main reads the same dictionary for the native menu; `lang.t` must follow the stored
     preference without a rebuild, or the menu would stay Turkish behind an English UI. */
  await check('i18n: main follows the stored language and normalises junk', () => {
    const previous = store.get().settings.lang;
    try {
      assert.equal(lang.normalizeLang('en'), 'en');
      assert.equal(lang.normalizeLang('de'), 'tr', 'bilinmeyen dil varsayılana düşmüyor');
      assert.equal(lang.normalizeLang(undefined), 'tr');
      store.setSettings({ lang: 'en' });
      assert.equal(lang.currentLang(), 'en');
      assert.equal(lang.t('menu.palette'), 'Command palette');
      store.setSettings({ lang: 'tr' });
      assert.equal(lang.t('menu.palette'), 'Komut paleti');
      assert.equal(lang.t('lang.applied', { name: 'English' }), 'Arayüz dili: English');
      assert.equal(lang.t('lang.applied'), 'Arayüz dili: {name}', 'yer tutucu yokken siliniyor');
      assert.equal(lang.t('definitely.not.a.key'), null, 'bilinmeyen anahtar sessizce geçti');
    } finally {
      store.setSettings({ lang: previous });
    }
  });

  /* ------------------------------------------------------- update flow (0.9.0)
   * Parsing is checked against both manifest dialects in the wild, and every install gate is
   * walked in order. Only the last one actually launches something, and it launches a file
   * this test wrote by hand, so no real installer is ever started. */
  await check('update: manifests, source order, digests and install gates', async () => {
    const previous = { ...store.get().settings };
    const root = path.join(os.tmpdir(), `novus-feed-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    try {
      const yml = update.parseManifestText([
        'version: 9.9.9',
        'files:',
        '  - url: Novus Setup 9.9.9.exe',
        '    sha512: zz',
        '    size: 12',
        'notes: |',
        '  ilk satır',
        '  ikinci satır',
      ].join('\n'));
      assert.equal(yml.version, '9.9.9');
      assert.equal(yml.files.length, 1, 'files listesi okunmadı');
      assert.equal(yml.files[0].url, 'Novus Setup 9.9.9.exe');
      assert.equal(yml.files[0].sha512, 'zz');
      assert.equal(yml.files[0].size, 12);
      assert.match(yml.notes, /ilk satır[\s\S]*ikinci satır/, 'notes bloğu okunmadı');

      const json = update.parseManifestText(JSON.stringify({ version: 'v10.0.0', path: 'x.zip', sha512: 'q', size: '5' }), { json: true });
      assert.equal(json.version, '10.0.0', 'v öneki temizlenmedi');
      assert.equal(json.files[0].url, 'x.zip');
      assert.equal(json.files[0].size, 5);

      assert.equal(update.compareVersions('0.9.0', '0.8.9'), 1);
      assert.equal(update.compareVersions('0.8.0', '0.8.0'), 0);
      assert.ok(update.compareVersions('0.8.1', '0.9.0') < 0);

      assert.equal(update.pickArtifact([{ url: 'a.zip' }, { url: 'b.exe' }]).url, 'b.exe', 'kurulum paketi tercih edilmedi');
      assert.equal(update.pickArtifact([{ url: 'notes.txt' }, { url: 'latest.yml' }]), null, 'arşiv olmayan şey seçildi');

      const gh = update.fromGitHubRelease({
        tag_name: 'v1.2.3', body: 'not', prerelease: false, published_at: 'x',
        assets: [{ name: 'Novus-1.2.3.exe', browser_download_url: 'https://d/1.exe', size: 3, digest: `sha512-${'AA'}` }],
      });
      assert.equal(gh.version, '1.2.3');
      assert.equal(gh.files[0].sha512, 'AA', 'digest algoritma öneki silinmedi');
      assert.equal(gh.files[0].algo, 'sha512', 'etiketsiz özet yanlış algoritmaya düştü');
      assert.equal(gh.files[0].hex, true);
      assert.equal(update.fromGitHubRelease({ tag_name: 'v2.0.0-beta.1', prerelease: true }), null, 'ön sürüm kararlı kanala girdi');
      assert.ok(update.fromGitHubRelease({ tag_name: 'v2.0.0-beta.1', prerelease: true }, { channel: 'early' }), 'ön sürüm erken kanalda yok');

      /* The shape the release feed actually answers with, copied from the published v1.0.0 asset:
         GitHub names the algorithm with a colon and gives sha256, while electron-builder writes a
         bare sha512. Read `sha256:...` as if it were sha512 and a perfectly good installer fails
         the checksum gate — which is the only gate standing between the feed and `spawn`. */
      const bytes = Buffer.from('kurulum paketi');
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      const labelled = update.fromGitHubRelease({
        tag_name: 'v1.0.0',
        assets: [
          { name: 'latest.yml', browser_download_url: 'https://d/latest.yml', size: 339, digest: 'sha256:c190' },
          { name: 'Novus-Setup-1.0.0.exe', browser_download_url: 'https://d/Novus-Setup-1.0.0.exe', size: bytes.length, digest: `sha256:${sha256}` },
        ],
      });
      assert.equal(labelled.files[1].algo, 'sha256', 'GitHub özeti algoritmasız okundu');
      assert.equal(labelled.files[1].sha512, sha256, 'algoritma etiketi özete karıştı');
      assert.equal(update.pickArtifact(labelled.files).name, 'Novus-Setup-1.0.0.exe', 'manifest paketi seçildi');
      assert.equal(update.digestMatches(labelled.files[1].sha512, crypto.createHash('sha256').update(bytes).digest()), true, 'sha256 özeti doğrulanamadı');
      assert.equal(update.digestMatches(labelled.files[1].sha512, crypto.createHash('sha512').update(bytes).digest()), false, 'sha256 özeti sha512 ile doğrulandı');

      // An algorithm this build cannot hash fails closed; it never turns into "no digest".
      const unknown = update.fromGitHubRelease({
        tag_name: 'v3.0.0',
        assets: [{ name: 'a.exe', browser_download_url: 'https://d/a.exe', digest: 'md5:000102030405060708090a0b0c0d0e0f' }],
      });
      assert.equal(unknown.files[0].algo, 'md5');
      assert.equal(update.hashAlgo(unknown.files[0].algo), 'sha512', 'bilinmeyen algoritma seçildi');
      assert.equal(update.digestMatches(unknown.files[0].sha512, crypto.createHash('sha512').update(bytes).digest()), false, 'doğrulanamayan özet geçti');
      assert.equal(update.hashAlgo(undefined), 'sha512', 'manifest kaynağı algoritmasız kaldı');
      assert.equal(update.hashAlgo('SHA384'), 'sha384', 'büyük/küçük harf algoritmayı bozdu');

      assert.equal(update.pickSource({ url: 'u', repo: 'r', dir: 'd' }).kind, 'url', 'sıra: url önce gelmeli');
      assert.equal(update.pickSource({ url: '  ', repo: 'r', dir: 'd' }).kind, 'repo');
      assert.equal(update.pickSource({ dir: 'd' }).kind, 'dir');
      assert.equal(update.pickSource({ url: '', repo: '', dir: '' }), null);

      const digest = crypto.createHash('sha512').update('novus').digest();
      assert.equal(update.digestMatches(digest.toString('base64'), digest), true, 'base64 doğrulanamadı');
      assert.equal(update.digestMatches(digest.toString('base64').replace(/=+$/, ''), digest), true, 'doldurmasız base64 doğrulanamadı');
      assert.equal(update.digestMatches(digest.toString('hex'), digest), true, 'hex doğrulanamadı');
      assert.equal(update.digestMatches('', digest), true, 'digest yokken red verildi');
      assert.equal(update.digestMatches('AAAA', digest), false, 'yanlış digest geçti');

      // A folder source needs no network: version, artifact, verification, then the gates.
      const zip = Buffer.from('not really a zip');
      fs.writeFileSync(path.join(root, 'novus-9.9.9.zip'), zip);
      fs.writeFileSync(path.join(root, 'latest.yml'), `version: 9.9.9\nfiles:\n  - url: novus-9.9.9.zip\n    sha512: ${crypto.createHash('sha512').update(zip).digest('base64')}\n`);
      store.setSettings({ updateUrl: '', updateRepo: '', updateDir: root, updateChannel: 'stable', updateArmed: false });

      // The card reads status() before it has ever denetlenmiş; the chosen source must already
      // be named there, otherwise the shell shows "ayarlanmadı" over a saved manifest.
      const pre = update.status();
      assert.equal(pre.source, 'dir', `status kaynağı söylemiyor: ${JSON.stringify(pre)}`);
      assert.equal(pre.sourceValue, root, 'status kaynak değerini söylemiyor');
      assert.ok(pre.settings && typeof pre.current === 'string', 'status ayar/sürüm taşımıyor');

      const found = await update.check();
      assert.equal(found.ok, true, `yerel klasör denetimi: ${JSON.stringify(found)}`);
      assert.equal(found.available, true);
      assert.equal(found.source, 'dir');
      assert.equal(found.version, '9.9.9');
      assert.equal(found.artifact.localPath, path.join(root, 'novus-9.9.9.zip'));

      assert.equal((await update.install()).reason, 'unconfirmed', 'onaysız kurulum geçti');
      assert.equal((await update.install({ confirm: 'yes' })).reason, 'unconfirmed', 'onay gevşek doğrulanıyor');
      assert.equal((await update.install({ confirm: true })).reason, 'not-downloaded', 'indirilmeden kurulum geçti');

      const pulled = await update.download();
      assert.equal(pulled.ok, true, `yerel doğrulama: ${JSON.stringify(pulled)}`);
      assert.equal(pulled.verified, true);
      assert.equal((await update.install({ confirm: true })).reason, 'not-executable', 'arşiv kurulum sayıldı');

      // A declared digest that does not match must stop the flow before anything is installable.
      fs.writeFileSync(path.join(root, 'latest.yml'), 'version: 9.9.9\nfiles:\n  - url: novus-9.9.9.zip\n    sha512: AAAA\n');
      assert.equal((await update.check()).available, true);
      const mismatch = await update.download();
      assert.equal(mismatch.ok, false, 'yanlış digest kabul edildi');
      assert.equal(mismatch.reason, 'checksum', `sağlama hatası bildirilmedi: ${JSON.stringify(mismatch)}`);
      assert.equal((await update.install({ confirm: true })).reason, 'not-downloaded', 'doğrulanmamış paket indirilmiş sayıldı');

      /* A manifest is allowed to name its algorithm the way a release feed does. Hashed with
         sha512 anyway, a sha256 declaration is a checksum failure — the label has to reach the
         hasher, not only the parser. */
      fs.writeFileSync(path.join(root, 'latest.yml'), `version: 9.9.9\nfiles:\n  - url: novus-9.9.9.zip\n    sha512: sha256:${crypto.createHash('sha256').update(zip).digest('hex')}\n`);
      const labelledDir = await update.check();
      assert.equal(labelledDir.available, true, `etiketli besleme: ${JSON.stringify(labelledDir)}`);
      assert.equal(labelledDir.artifact.algo, 'sha256', 'manifest algoritma etiketini yitirdi');
      const labelledPull = await update.download();
      assert.equal(labelledPull.ok, true, `etiketli sha256 doğrulaması: ${JSON.stringify(labelledPull)}`);
      assert.equal(labelledPull.verified, true, 'etiketli sha256 doğrulanmadı');

      // Now a real .exe name — but the bytes are text, so the launch must fail, not crash.
      fs.writeFileSync(path.join(root, 'latest.yml'), 'version: 9.9.9\nfiles:\n  - url: Novus Setup 9.9.9.exe\n');
      fs.writeFileSync(path.join(root, 'Novus Setup 9.9.9.exe'), Buffer.from('MZ not an image'));
      assert.equal((await update.check()).artifact.name, 'Novus Setup 9.9.9.exe');
      assert.equal((await update.download()).ok, true);
      const launched = await update.install({ confirm: true });
      assert.equal(launched.ok, false, 'bozuk yürütülebilir dosya kuruldu sayıldı');
      assert.equal(launched.reason, 'spawn', `kurulum hatası bildirilmedi: ${JSON.stringify(launched)}`);

      /*
        1.0.0 (kurulumu kapanışta başlat): the verified package waits for Novus to close instead
        of replacing files under a running app. The promise lives in the store, because the whole
        point is that leaving the app — or losing it — does not lose the user's explicit “kapatınca
        kur”. The quit path is walked with `launch: false`, so no program is ever started here.
      */
      assert.equal((await update.queue()).reason, 'unconfirmed', 'onaysız kurulum kuyruğa alındı');
      assert.equal((await update.queue({ confirm: 'yes' })).reason, 'unconfirmed', 'kuyruk onayı gevşek doğruluyor');
      const queued = await update.queue({ confirm: true });
      assert.equal(queued.ok, true, `kurulum kuyruğa alınmadı: ${JSON.stringify(queued)}`);
      assert.equal(queued.queued, true);
      assert.equal(store.get().pendingInstall?.file, queued.file, 'kuyruk diske yazılmadı');
      assert.equal(update.pendingInstall().name, path.basename(queued.file), 'kuyruk dosya adını söylemiyor');
      assert.equal(update.pendingInstall().missing, false, 'kuyruktaki paket kayıp sayıldı');
      assert.equal(update.status().pending?.queued, true, 'kart bekleyen kurulumu görmüyor');
      /* The queue is worthless if nothing consumes it: index.js has to drain it while the process
         is still whole, which is what the `before-quit` listener is for. */
      assert.ok(app.listeners('before-quit').some((fn) => /runPending/.test(String(fn))),
        'kapanış bekleyen kurulumu yürütmüyor');

      const dry = await update.runPending({ launch: false });
      assert.equal(dry.ok, true, `kapanış yürütmesi reddetti: ${JSON.stringify(dry)}`);
      assert.equal(dry.dryRun, true, 'kuru yürütme gerçekten yürütüyor');
      assert.equal(dry.file, queued.file, 'kuru yürütme başka paketi seçti');
      assert.equal(update.pendingInstall().queued, true, 'kuru yürütme kuyruğu sildi');

      /* A real run clears the record *before* spawning, so a crash cannot install twice; the
         failed spawn then puts it back, because nothing actually ran. */
      const consumed = await update.runPending();
      assert.equal(consumed.ok, false, 'bozuk paket kapanışta kuruldu sayıldı');
      assert.equal(consumed.reason, 'spawn', `kapanış kurulumu hata bildirmedi: ${JSON.stringify(consumed)}`);

      update.cancelQueue();
      assert.equal(update.pendingInstall().queued, false, 'kuyruk iptal edilmedi');
      assert.equal((await update.runPending({ launch: false })).reason, 'none', 'iptal edilen kuyruk yürütüldü');

      // A queue whose file was deleted meanwhile is reported and dropped, never attempted.
      store.update((data) => { data.pendingInstall = { file: path.join(root, 'buzdolabi.exe'), version: '9.9.9', at: Date.now() }; });
      assert.equal(update.pendingInstall().missing, true, 'silinmiş paket bildirilmedi');
      const stale = await update.runPending({ launch: false });
      assert.equal(stale.reason, 'missing', 'silinmiş paketi yürütmeye çalıştı');
      assert.equal(update.pendingInstall().queued, false, 'bozuk kuyruk temizlenmedi');

      // A dead source degrades to a reason, never to a thrown promise or a blank card.
      store.setSettings({ updateUrl: 'http://127.0.0.1:1/latest.yml', updateDir: '' });
      const dead = await update.check();
      assert.equal(dead.ok, false);
      assert.equal(dead.reason, 'network', `ağ hatası_reason_ değil: ${JSON.stringify(dead)}`);
      assert.ok(dead.error && dead.error !== 'network', 'hata metni üretilmedi');

      store.setSettings({ updateUrl: '', updateRepo: '' });
      const none = await update.check();
      assert.equal(none.reason, 'not-configured');
      assert.equal(update.status().reason, 'not-configured', 'kart son durumu okumuyor');
      assert.equal(update.status().source, 'none', 'boş kaynak statusta görünmeye devam ediyor');
    } finally {
      update.cancelQueue();
      store.setSettings({
        updateUrl: previous.updateUrl ?? '',
        updateRepo: previous.updateRepo ?? '',
        updateDir: previous.updateDir ?? '',
        updateChannel: previous.updateChannel ?? 'stable',
        updateArmed: false,
      });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  if (probe) {
    await check('every route renders its page', async () => {
      const result = await probe(`(async () => {
        const pages = ['hub', 'browser', 'search', 'stream', 'boost', 'disk', 'launcher', 'icons', 'settings'];
        const view = () => document.querySelector('[data-view]')?.getAttribute('data-view') ?? null;
        for (const p of pages) {
          location.hash = '#/' + p;
          // 0.9.0 made the pages heavier (update/language cards), and the last route in the list
          // was starting to miss a 3 s budget on a cold renderer. The assertion is unchanged.
          const deadline = Date.now() + 8000;
          while (view() !== p && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 120));
          }
          if (view() !== p) return { ok: false, at: p, got: view() };
        }
        location.hash = '#/hub';
        return { ok: true, count: pages.length };
      })()`);
      assert.ok(result?.ok, `rota kontrolü${result?.at ? ` ${result.at} sayfasında` : ''} başarısız (got: ${result?.got ?? 'yok'})`);
    });

    await check('sidebar and command strip are rendered', async () => {
      const result = await probe(`({
        nav: document.querySelectorAll('[data-nav]').length,
        omni: Boolean(document.querySelector('[data-omni]')),
      })`);
      assert.equal(result?.nav, 9, 'sidebar rotaları eksik');
      assert.ok(result?.omni, 'arama çubuğu yok');
    });

    /* 0.7.0 + 0.8.0: the feature cards must actually mount on their pages. */
    await check('feature cards render on their pages', async () => {
      const result = await probe(`(async () => {
        const need = {
          boost: ['[data-net-card]', '[data-profile-detect]', '[data-gpu-card]', '[data-weekly-card]'],
          disk: ['[data-health-card]'],
          launcher: ['[data-games-card]'],
          settings: ['[data-backup-card]', '[data-report-export]', '[data-tray-card]'],
          browser: ['[data-tab-fullscreen]'],
        };
        const view = () => document.querySelector('[data-view]')?.getAttribute('data-view');
        for (const [p, sels] of Object.entries(need)) {
          location.hash = '#/' + p;
          const deadline = Date.now() + 3500;
          while (view() !== p && Date.now() < deadline) await new Promise((r) => setTimeout(r, 120));
          await new Promise((r) => setTimeout(r, 500));
          for (const sel of sels) if (!document.querySelector(sel)) return { ok: false, at: p, sel };
        }
        location.hash = '#/hub';
        return { ok: true };
      })()`);
      assert.ok(result?.ok, `işlev kartı görünmedi${result?.at ? ` (${result.at}: ${result.sel})` : ''}`);
    });

    /*
      Browser fullscreen end to end. The window really goes native-fullscreen here and is
      restored at the end of the probe. This is the check that catches the state never
      reaching the shell: Electron flips isFullScreen() without emitting enter-fullscreen on
      this build, so a button that only moves the window would otherwise pass unnoticed.
    */
    await check('browser fullscreen hides the shell and keeps the tab strip', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 4000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); }
          return false;
        };
        const shell = () => document.querySelector('[data-page]');
        const fs = () => shell()?.dataset.fullscreen === '1';
        const toggle = () => document.querySelector('[data-tab-fullscreen]');
        location.hash = '#/browser';
        if (!await wait(() => toggle())) return { ok: false, reason: 'tam ekran düğmesi yok' };
        if (fs()) return { ok: false, reason: 'açılışta zaten tam ekranda' };
        const navBefore = document.querySelectorAll('[data-nav]').length;
        // Attachment can only be observed on a real page; keep the sandbox tab ours.
        let madeTab = null;
        try {
          if (!(await window.novus.tabs.list())?.tabs?.length) {
            madeTab = (await window.novus.tabs.create('about:blank'))?.id ?? null;
            if (!await wait(async () => (await window.novus.tabs.list())?.attached === true, 2500)) {
              return { ok: false, reason: 'gömülü sekme bağlanmadı' };
            }
          }
          toggle().click();
          if (!await wait(fs)) return { ok: false, reason: 'tam ekran kabuğa ulaşmadı' };
          if (document.querySelectorAll('[data-nav]').length !== 0) return { ok: false, reason: 'kenar çubuğu gizlenmedi' };
          if (!document.querySelector('[data-sidebar-peek]')) return { ok: false, reason: 'kenar çubuğu gizleme düğmesi yok' };
          // The tab toolbar (structure select + address row) must survive the fullscreen.
          if (!document.querySelector('[data-tab-layout]')) return { ok: false, reason: 'sekme şeridi tam ekran dışında kaldı' };
          document.querySelector('[data-sidebar-peek]').click();
          if (!await wait(() => document.querySelector('[data-fullscreen-peek]'))) return { ok: false, reason: 'gizli kenar çubuğu açılmıyor' };
          if (document.querySelectorAll('[data-nav]').length !== navBefore) return { ok: false, reason: 'gizli kenar çubuğunda rotalar eksik' };
          // The rail is DOM: unless the native page is detached it composites on top of it.
          if (!await wait(async () => (await window.novus.tabs.list())?.attached === false, 1500)) {
            return { ok: false, reason: 'gizli kenar çubuğu gömülü sayfanın altında kaldı' };
          }
          document.querySelector('[data-fullscreen-peek-backdrop]').click();
          if (!await wait(() => !document.querySelector('[data-fullscreen-peek]'))) return { ok: false, reason: 'gizli kenar çubuğu kapanmıyor' };
          if (!await wait(async () => (await window.novus.tabs.list())?.attached === true, 1500)) {
            return { ok: false, reason: 'gömülü sayfa geri bağlanmadı' };
          }
        } finally {
          if (fs()) { toggle()?.click(); await wait(() => !fs(), 3000); }
          if (madeTab) await window.novus.tabs.close(madeTab);
        }
        if (fs()) return { ok: false, reason: 'tam ekrandan çıkılmadı' };
        if (!await wait(() => document.querySelectorAll('[data-nav]').length === navBefore)) return { ok: false, reason: 'kenar çubuğu geri gelmedi' };
        return { ok: true, navBefore };
      })()`);
      assert.ok(result?.ok, `tam ekran doğrulanamadı: ${JSON.stringify(result)}`);
      assert.equal(result?.navBefore, 9, 'tam ekran öncesi rotalar eksik');
    });

    /* The bug the user reported: the palette fell out of the centre into the page
       flow, because Radix merged the centring classes onto the animated panel.
       This measures the real box instead of trusting the class list. */
    await check('command palette opens centred, filters and highlights', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 3500) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        // A dialog left open would hide the shell from every later check.
        const close = () => document.querySelector('[data-palette-input]')?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        location.hash = '#/hub';
        if (!await wait(() => document.querySelector('[data-view="hub"]'))) return { ok: false, reason: 'hub çizilmedi' };
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
        if (!await wait(() => document.querySelector('[data-palette-input]'))) return { ok: false, reason: 'palet açılmadı' };
        let verdict;
        try {
          const input = document.querySelector('[data-palette-input]');
          const panel = input.closest('[role="dialog"]');
          if (!panel) {
            verdict = { ok: false, reason: 'dialog rolü yok' };
          } else {
            const box = panel.getBoundingClientRect();
            const offX = Math.abs(box.left + box.width / 2 - innerWidth / 2);
            const offY = Math.abs(box.top + box.height / 2 - innerHeight / 2);
            if (offX > innerWidth * 0.12) verdict = { ok: false, reason: 'yatay merkezden ' + Math.round(offX) + 'px sapıyor' };
            else if (offY > innerHeight * 0.12) verdict = { ok: false, reason: 'dikey merkezden ' + Math.round(offY) + 'px sapıyor' };
            else if (box.width < 320 || box.height < 200) verdict = { ok: false, reason: 'panel çok küçük' };
            else {
              const all = document.querySelectorAll('[data-palette-item]').length;
              // A real React controlled input only reacts to the native value setter.
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
              setter.call(input, 'tema');
              input.dispatchEvent(new Event('input', { bubbles: true }));
              if (!await wait(() => document.querySelectorAll('[data-palette-item]').length < all)) {
                verdict = { ok: false, reason: 'sorgu listeyi daraltmadı (' + all + '→' + document.querySelectorAll('[data-palette-item]').length + ')' };
              } else {
                const rows = [...document.querySelectorAll('[data-palette-item]')];
                const last = rows[rows.length - 1];
                verdict = {
                  ok: all > 5 && Boolean(last) && last.getBoundingClientRect().bottom <= box.bottom + 1,
                  all,
                  rows: rows.length,
                  marked: rows.some((row) => row.querySelector('mark')),
                  reason: last ? null : 'satır çizilmedi',
                };
              }
            }
          }
        } finally {
          close();
          await wait(() => !document.querySelector('[data-palette-input]'), 1500);
          location.hash = '#/hub';
          await wait(() => document.querySelector('[data-view="hub"]'), 1500);
        }
        return verdict;
      })()`);
      assert.ok(result?.ok, `komut paleti doğrulanamadı: ${JSON.stringify(result)}`);
      assert.ok(result?.marked, 'eşleşen harfler vurgulanmıyor');
    });

    await check('all five tab structures render and persist', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 3500) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const ids = ['pills', 'chrome', 'compact', 'vertical', 'switcher'];
        const seen = [];
        for (const id of ids) {
          location.hash = '#/settings';
          if (!await wait(() => document.querySelector('[data-tablayout="' + id + '"]'))) return { ok: false, at: id, reason: 'ayar kartı çizilmedi' };
          document.querySelector('[data-tablayout="' + id + '"]').click();
          location.hash = '#/browser';
          if (!await wait(() => document.querySelector('[data-view="browser"] [data-tab-layout="' + id + '"]'))) {
            return { ok: false, at: id, reason: 'şerit çizilmedi: ' + (document.querySelector('[data-tab-layout]')?.getAttribute('data-tab-layout') ?? 'yok') };
          }
          seen.push(document.querySelector('[data-tab-layout]').getAttribute('data-tab-layout'));
        }
        // Leave the user's store on the shipped default again.
        location.hash = '#/settings';
        await wait(() => document.querySelector('[data-tablayout="pills"]'));
        document.querySelector('[data-tablayout="pills"]')?.click();
        location.hash = '#/hub';
        return { ok: seen.join(',') === ids.join(','), seen };
      })()`);
      assert.ok(result?.ok, `sekme yapıları doğrulanamadı: ${JSON.stringify(result)}`);
    });

    await check('sidebar collapse, hub view and shortcut list are wired', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        location.hash = '#/hub';
        if (!await wait(() => document.querySelector('[data-sidebar]'))) return { ok: false, reason: 'kenar çubuğu yok' };
        const wide = Math.round(document.querySelector('[data-sidebar]').getBoundingClientRect().width);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', altKey: true, bubbles: true }));
        if (!await wait(() => document.querySelector('[data-sidebar="collapsed"]'))) return { ok: false, reason: 'Alt+B daraltmadı' };
        // The pixel width is animated, so assert on the DOM the collapse switches:
        // the expand affordance appears and every route is still reachable.
        // The button is read through its marker — its aria-label is copy.
        if (!document.querySelector('[data-sidebar-expand]')) return { ok: false, reason: 'genişletme düğmesi yok' };
        if (document.querySelectorAll('[data-nav]').length !== 9) return { ok: false, reason: 'daraltınca rotalar kayboldu' };
        if (document.querySelectorAll('[role="tooltip"]').length > 0) return { ok: false, reason: 'tooltip erken açıldı' };
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', altKey: true, bubbles: true }));
        if (!await wait(() => document.querySelector('[data-sidebar="expanded"]'))) return { ok: false, reason: 'Alt+B geri açmadı' };
        // The route swap is animated, so wait for the hub page itself before reading
        // its state — otherwise "before" is undefined and the assertion inverts.
        if (!await wait(() => document.querySelector('[data-hub-view]'))) return { ok: false, reason: 'hub görünüm işareti yok' };
        const before = document.querySelector('[data-hub-view]').getAttribute('data-hub-view');
        const other = before === 'grid' ? 'list' : 'grid';
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true }));
        if (!await wait(() => document.querySelector('[data-hub-view="' + other + '"]'))) {
          return { ok: false, reason: 'V görünümü değiştirmedi', before, now: document.querySelector('[data-hub-view]')?.getAttribute('data-hub-view') };
        }
        // The segmented control has to drive the same setting back. Read through the
        // stable mode marker — the button's label is copy and changes with the language.
        // Clicking the *inactive* half is the point: the active one is a no-op by design.
        document.querySelector('[data-hub-mode="' + before + '"]')?.click();
        if (!await wait(() => document.querySelector('[data-hub-view="' + before + '"]'))) {
          return { ok: false, reason: 'görünüm düğmesi geri almadı' };
        }
        location.hash = '#/settings';
        if (!await wait(() => document.querySelectorAll('[data-shortcut]').length >= 10)) return { ok: false, reason: 'kısayol listesi eksik' };
        location.hash = '#/hub';
        return { ok: true, wide };
      })()`);
      assert.ok(result?.ok, `kullanım kolaylığı kontrolleri başarısız: ${JSON.stringify(result)}`);
    });
  }

  if (tabs) {
    await check('embedded tabs lifecycle', async () => {
      const first = tabs.createTab('about:blank');
      const second = tabs.createTab('about:blank');
      assert.ok(first?.id && second?.id, 'tab creation failed');
      assert.equal(tabs.snapshot().tabs.length, 2);

      tabs.setBounds({ x: 20, y: 120, width: 800, height: 500 });
      tabs.activate(first.id);
      assert.equal(tabs.snapshot().activeId, first.id);

      tabs.navigate('about:blank#x', first.id);
      let navigated = '';
      for (let i = 0; i < 20 && navigated !== 'about:blank#x'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        navigated = tabs.activeUrl();
      }
      assert.equal(navigated, 'about:blank#x');

      tabs.close(first.id);
      const snap = tabs.snapshot();
      assert.equal(snap.tabs.length, 1);
      assert.equal(snap.activeId, second.id, 'closing the active tab should focus the neighbour');
      tabs.detach();
      tabs.reattach();
      tabs.disposeAll();
      assert.equal(tabs.snapshot().tabs.length, 0);
    });

    /*
      1.0.0 tab session. Three separate promises are proven here: a harness run can never touch the
      operator's real session (`isQuiet`), the store file really carries the strip *in its new order*
      plus the window rectangle, and the boot path rebuilds that strip without fetching anything.
      The urls use `.invalid` and every tab is created deferred, so no network request is made and no
      late `page-title-updated` can rewrite the strip while it is being measured.
    */
    await check('tab session: strip and window geometry survive a restart', () => {
      const argv = process.argv;
      const savedPrefs = store.get().settings.restoreSession;
      const savedSession = JSON.parse(JSON.stringify(store.get().session ?? {}));
      /* Run something with the harness flag hidden, which is the only way to reach the write path.
         argv is put back even when the callback throws. */
      const loud = (run) => {
        process.argv = argv.filter((arg) => arg !== '--selftest');
        try { return run(); } finally { process.argv = argv; }
      };
      const order = (list) => list.map((tab) => tab.url);
      try {
        tabs.disposeAll();
        /* Sanity on the switch itself: with the flag hidden the same call does reach the write path,
           so every null below means "blocked", not "the harness never got there". */
        assert.ok(loud(() => tabs.saveSessionNow({ x: 10, y: 10, width: 1200, height: 800 })),
          'sessizlik anahtarı yazma yolunu açmıyor');
        assert.equal(tabs.saveSessionNow({ x: 10, y: 10, width: 1200, height: 800 }), null,
          'selftest çalışırken oturuma yazılabiliyor');

        const first = tabs.createTab('about:blank', { defer: true, title: 'İlk' });
        const second = tabs.createTab('https://novus.invalid/ikinci', { defer: true, title: 'İkinci' });
        const third = tabs.createTab('https://novus.invalid/ucuncu', { defer: true, title: 'Üçüncü' });
        assert.ok(first?.id && second?.id && third?.id, 'oturum için sekme açılamadı');
        /* Drag the newest (still active) tab into the middle: the saved index has to describe the
           strip as it looks now, not as it looked when the tab was opened. */
        tabs.reorder([first.id, third.id, second.id]);
        const area = screen.getPrimaryDisplay().workArea;
        const box = { x: area.x + 40, y: area.y + 30, width: 1200, height: 800, maximized: false };
        const written = loud(() => tabs.saveSessionNow(box));
        assert.ok(written?.tabs?.length === 3, 'oturum yazılmadı');
        assert.deepEqual(order(written.tabs), ['about:blank', 'https://novus.invalid/ucuncu', 'https://novus.invalid/ikinci'], 'sıra oturuma geçmedi');
        assert.equal(written.active, 1, 'etkin sekme indeksi yeni sırayı takip etmedi');
        assert.deepEqual(written.tabs.map((tab) => tab.title), ['İlk', 'Üçüncü', 'İkinci'], 'başlıklar oturuma yazılmadı');

        // store.update is synchronous, so the file on disk is the contract the next boot reads.
        const onDisk = JSON.parse(fs.readFileSync(store.file, 'utf8'));
        assert.deepEqual(order(onDisk.session.tabs), order(written.tabs), 'oturum diske olduğu gibi yazılmadı');
        assert.equal(onDisk.session.active, 1, 'etkin sekme diske yanlış yazıldı');
        assert.equal(onDisk.session.window.x, box.x, 'pencere konumu diske yazılmadı');
        assert.equal(onDisk.session.window.width, 1200, 'pencere boyutu diske yazılmadı');
        // Closing with the X has to flush the strip too, not only a click inside the browser page.
        assert.ok(app.listeners('before-quit').some((fn) => /saveSessionNow/.test(String(fn))),
          'kapanışta sekme oturumu yazılmıyor');

        tabs.disposeAll();
        const back = tabs.restoreSession();
        assert.equal(back.ok, true, `geri yükleme başarısız: ${back.reason}`);
        assert.equal(back.restored, 3, 'sekme sayısı geri yüklenmedi');
        const strip = tabs.snapshot();
        assert.deepEqual(order(strip.tabs), order(written.tabs), 'geri yüklenen sıra bozuk');
        assert.equal(strip.activeId, strip.tabs[1].id, 'etkin sekme yanlış konumda açıldı');
        assert.equal(strip.tabs[1].title, 'Üçüncü', 'geri yüklenen sekme başlıksız');
        // The address is readable straight away, but nothing is fetched until the tab is looked at.
        const idle = tabs.viewOf(strip.tabs[1].id)?.webContents;
        assert.ok(idle && idle.getURL() !== 'https://novus.invalid/ucuncu', 'geri yükleme tüm sayfaları çekiyor');

        /* Geometry is only useful if a bad rectangle is refused. Off-screen is dropped outright,
           an undersized window is clamped to the smallest layout Novus can still render. */
        const bounds = savedWindowBounds();
        assert.ok(bounds, 'ekran üstündeki konum kabul edilmedi');
        assert.equal(bounds.x, box.x);
        assert.equal(bounds.width, 1200);
        store.update((data) => { data.session.window = { x: 99999, y: 99999, width: 1200, height: 800 }; });
        assert.equal(savedWindowBounds(), null, 'ekran dışındaki konum kabul edildi');
        store.update((data) => { data.session.window = { x: box.x, y: box.y, width: 500, height: 300 }; });
        const clamped = savedWindowBounds();
        assert.equal(clamped.width, 1000, 'küçük genişlik sınırlandırılmadı');
        assert.equal(clamped.height, 640, 'küçük yükseklik sınırlandırılmadı');

        // Preference off: the write path closes and the saved strip is dropped for good.
        store.setSettings({ restoreSession: false });
        assert.equal(loud(() => tabs.saveSessionNow(box)), null, 'kapalıyken oturuma yazılıyor');
        tabs.clearSession();
        assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).session.tabs.length, 0, 'oturum temizlenmedi');
        assert.equal(tabs.restoreSession().reason, 'empty', 'temizlenen oturum geri geliyor');
      } finally {
        process.argv = argv;
        store.setSettings({ restoreSession: savedPrefs });
        store.update((data) => { data.session = savedSession; });
        tabs.disposeAll();
      }
    });

    await check('tab limit guard', () => {
      for (let i = 0; i < 12; i += 1) tabs.createTab('about:blank');
      const overflow = tabs.createTab('about:blank');
      assert.ok(overflow?.error, 'limit not enforced');
      tabs.disposeAll();
    });

    /*
      0.8.0 tear-off. Electron 38 gives no way to ask a View which window owns it, so the
      proof is indirect but strict: the view object survives (no reload), exactly one extra
      window appears and disappears, the view is sized to that window's content box, and
      pulling it back re-applies the main window rectangle.
    */
    await check('tab detaches into its own window and back', async () => {
      tabs.disposeAll();
      const mainWin = (typeof getWindow === 'function' ? getWindow() : null) ?? tabs.getWindow();
      assert.ok(mainWin && !mainWin.isDestroyed(), 'Novus penceresi bulunamadı');
      const live = () => BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed()).length;
      const settle = async (target, ms = 4000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline && live() !== target) await new Promise((resolve) => setTimeout(resolve, 100));
        return live();
      };
      const first = tabs.createTab('about:blank');
      const torn = tabs.createTab('about:blank');
      assert.ok(first?.id && torn?.id, 'ayırma için sekme oluşturulamadı');
      const before = live();
      const view = tabs.viewOf(torn.id);
      assert.ok(view, 'viewOf sekme görünümünü bulamadı');

      const res = tabs.detachToWindow(torn.id);
      assert.ok(res.ok, `sekme ayrılmadı: ${res.error}`);
      assert.equal(live(), before + 1, 'ayrı pencere açılmadı');
      assert.equal(tabs.viewOf(torn.id), view, 'ayırma sekmenin sayfasını yeniden yükledi');
      assert.equal(tabs.snapshot().tabs.find((item) => item.id === torn.id)?.detached, true, 'snapshot ayrılmayı bildirmiyor');
      assert.equal(tabs.snapshot().activeId, first.id, 'odak komşuya geçmedi');
      assert.match(tabs.detachToWindow(torn.id)?.error ?? '', /zaten/, 'ikinci ayırma engellenmedi');

      const child = BrowserWindow.getAllWindows().find((win) => win.id === res.windowId && !win.isDestroyed());
      assert.ok(child, 'ayrı pencere bulunamadı');
      assert.notEqual(child.id, mainWin.id, 'ayırma Novus penceresinin kendisinde oldu');
      const inChild = view.getBounds();
      const box = child.getContentBounds();
      assert.ok(Math.abs(inChild.width - box.width) <= 1 && Math.abs(inChild.height - box.height) <= 1,
        `görünüm ayrı pencereye göre boyutlanmadı: ${inChild.width}x${inChild.height} ≠ ${box.width}x${box.height}`);

      if (probe) {
        const badge = await probe(`(async () => {
          location.hash = '#/browser';
          const deadline = Date.now() + 4000;
          while (Date.now() < deadline) {
            if (document.querySelectorAll('[data-view="browser"] [data-tab-detached="1"]').length >= 1) return true;
            await new Promise((r) => setTimeout(r, 100));
          }
          return false;
        })()`);
        assert.ok(badge, 'ayrılma rozeti şeritte görünmedi');
      }

      const back = tabs.reattachToMain(torn.id);
      assert.ok(back.ok, `sekme geri alınamadı: ${back.error}`);
      assert.equal(tabs.snapshot().activeId, torn.id, 'geri alınan sekme odaklanmadı');
      assert.equal(tabs.viewOf(torn.id), view, 'geri alma sayfayı yeniden yükledi');
      assert.equal(tabs.snapshot().tabs.find((item) => item.id === torn.id)?.detached, false, 'snapshot hâlâ ayrı diyor');
      assert.ok(tabs.bounds.width > 0, 'Novus penceresi sayfa alanını hiç bildirmedi');
      assert.equal(view.getBounds().width, tabs.bounds.width, 'görünüm Novus penceresine dönerken boyutlanmadı');
      assert.equal(await settle(before), before, 'geri alma ayrı pencereyi kapatmadı');

      /* Closing a torn-off tab from the strip has to take its window with it. */
      const spare = tabs.createTab('about:blank');
      assert.ok(spare?.id && tabs.detachToWindow(spare.id).ok, 'yedek sekme ayrılmadı');
      assert.equal(live(), before + 1, 'yedek sekme penceresi açılmadı');
      tabs.close(spare.id);
      assert.ok(!tabs.snapshot().tabs.some((item) => item.id === spare.id), 'ayrı sekme kapatılmadı');
      assert.equal(await settle(before), before, 'sekme kapanınca ayrı pencere açık kaldı');

      tabs.disposeAll();
      assert.equal(tabs.snapshot().tabs.length, 0, 'ayırma testi sekme bıraktı');
      assert.equal(live(), before, 'test sonrası pencere sayısı düzelmedi');
    });
  }

  if (process.argv.includes('--launch')) {
    const { openUrls } = require('./opener');
    await check('real launch in default browser', async () => {
      const res = await openUrls({ urls: ['https://example.com'], mode: 'normal' });
      assert.ok(res.ok, res.error || 'launch failed');
      console.log(`        ↳ ${res.command}`);
    });
    await check('real launch in every detected browser', async () => {
      for (const browser of detection.browsers.filter((b) => !b.legacy)) {
        const res = await openUrls({ urls: ['https://example.com'], browserId: browser.id, mode: 'normal' });
        assert.ok(res.ok, `${browser.id}: ${res.error}`);
        console.log(`        ↳ ${browser.id}: ${res.command}`);
      }
    });
  }

  if (tabs && probe) {
    /* The five structures used to be reviewed with zero open tabs, which hid a crash
       in the tab label helper — so paint real tabs and count what came out. */
    await check('every tab structure paints real tabs', async () => {
      tabs.disposeAll();
      tabs.createTab('about:blank');
      tabs.createTab('about:blank');
      tabs.createTab('about:blank');
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 4000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const expected = { pills: 3, chrome: 3, compact: 3, vertical: 3, switcher: 1 };
        const seen = {};
        for (const id of Object.keys(expected)) {
          location.hash = '#/settings';
          if (!await wait(() => document.querySelector('[data-tablayout="' + id + '"]'))) return { ok: false, at: id, reason: 'seçici çizilmedi' };
          document.querySelector('[data-tablayout="' + id + '"]').click();
          location.hash = '#/browser';
          if (!await wait(() => document.querySelectorAll('[data-view="browser"] [data-tab-layout="' + id + '"] [data-tab-id]').length >= expected[id])) {
            return { ok: false, at: id, reason: 'sekme çizilmedi: ' + document.querySelectorAll('[data-view="browser"] [data-tab-id]').length + '/' + expected[id] };
          }
          seen[id] = document.querySelectorAll('[data-view="browser"] [data-tab-id]').length;
        }
        location.hash = '#/settings';
        await wait(() => document.querySelector('[data-tablayout="pills"]'), 1500);
        document.querySelector('[data-tablayout="pills"]')?.click();
        location.hash = '#/hub';
        return { ok: Object.keys(seen).length === 5, seen };
      })()`);
      tabs.disposeAll();
      assert.ok(result?.ok, `gerçek sekme çizimi doğrulanamadı: ${JSON.stringify(result)}`);
    });

    /* 0.5.0: tabs reorder by drag & drop and close on middle click. */
    await check('tabs reorder via drag and close on middle click', async () => {
      tabs.disposeAll();
      const a = tabs.createTab('about:blank').id;
      const b = tabs.createTab('about:blank').id;
      const c = tabs.createTab('about:blank').id;
      const main = tabs.reorder([c, a, b, 9999]);
      assert.deepEqual(main.tabs.map((tab) => tab.id), [c, a, b], 'ana süreç sıralaması hatalı');
      assert.equal(tabs.activeId, c);

      const result = await probe(`(async () => {
        const wait = async (fn, ms = 4000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const order = () => [...document.querySelectorAll('[data-view="browser"] [data-tab-id]')].map((el) => el.getAttribute('data-tab-id'));
        location.hash = '#/browser';
        if (!await wait(() => order().length === 3)) return { ok: false, step: 'render', order: order() };
        const before = order();
        const first = document.querySelector('[data-tab-id="' + before[0] + '"]');
        const last = document.querySelector('[data-tab-id="' + before[2] + '"]');
        const make = (type) => {
          let dt = null;
          try { dt = new DataTransfer(); } catch { /* synthetic event without payload */ }
          return dt
            ? new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })
            : new Event(type, { bubbles: true, cancelable: true });
        };
        first.dispatchEvent(make('dragstart'));
        await new Promise((r) => setTimeout(r, 90));
        last.dispatchEvent(make('dragover'));
        await new Promise((r) => setTimeout(r, 90));
        last.dispatchEvent(make('drop'));
        first.dispatchEvent(make('dragend'));
        const expectOrder = [before[1], before[2], before[0]];
        if (!await wait(() => { const cur = order(); return cur.length === 3 && cur.every((id, i) => id === expectOrder[i]); }, 3000)) {
          return { ok: false, step: 'reorder', before, order: order(), expectOrder };
        }
        const victim = document.querySelector('[data-tab-id="' + expectOrder[0] + '"]');
        victim.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
        if (!await wait(() => order().length === 2, 3000)) return { ok: false, step: 'auxclose', order: order() };
        return { ok: true, before, after: order() };
      })()`);
      assert.ok(result?.ok, `sekme etkileşimi başarısız: ${JSON.stringify(result)}`);
      assert.deepEqual(result.after, [String(b), String(c)], 'orta tıkla kapatma yanlış sekmeyi kapattı');
      assert.deepEqual(tabs.snapshot().tabs.map((tab) => tab.id), [b, c], 'kapatma/sıralama ana sürece yansımadı');
      tabs.disposeAll();
      await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 500)); return true; })()`);
    });

    /* A WebContentsView is a child window: it composites above the app's own DOM, so a
       popup that reaches into the tab rectangle used to be swallowed by the page. The
       shell now hides the view while any overlay is mounted — assert exactly that. */
    await check('popups step aside in front of the embedded page', async () => {
      tabs.createTab('about:blank');
      /* Baseline: the shell has to show the view before anything hides it, otherwise the
         asserts below could pass because a leftover overlay from an earlier check is
         still registered — that is exactly the leak this page had. */
      const baseline = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        location.hash = '#/browser';
        await wait(() => document.querySelector('[data-tab-host]'));
        await new Promise((r) => setTimeout(r, 250));
        return {
          page: document.querySelector('[data-page]')?.getAttribute('data-page') ?? 'yok',
          overlays: document.documentElement.dataset.overlays ?? 'yok',
          suggest: Boolean(document.querySelector('[data-omni-suggest]')),
          select: document.querySelectorAll('[data-select-content]').length,
          dialog: document.querySelectorAll('[role="dialog"]').length,
        };
      })()`);
      assert.ok(tabs.attached, `menü açılmadan gömülü sekme görünmüyordu: ${JSON.stringify(baseline)}`);
      const opened = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        location.hash = '#/browser';
        if (!await wait(() => document.querySelector('[data-select="layout"]'))) return { ok: false, reason: 'tetikleyici yok' };
        const trigger = document.querySelector('[data-select="layout"]');
        trigger.focus();
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        if (!await wait(() => document.querySelector('[data-select-content]'))) return { ok: false, reason: 'liste açılmadı' };
        const panel = document.querySelector('[data-select-content]');
        return {
          ok: true,
          rows: panel.querySelectorAll('[role="option"]').length,
          // The list has to fit above the fold, otherwise it is truncated by the window.
          inside: panel.getBoundingClientRect().bottom <= window.innerHeight,
          width: Math.round(panel.getBoundingClientRect().width),
          // The user complaint this whole pass fixes: hint text cut off inside the panel.
          clipped: [...panel.querySelectorAll('[data-select-hint]')]
            .filter((hint) => hint.scrollWidth > hint.clientWidth + 1)
            .map((hint) => hint.textContent.trim()),
          // …and the mirror case: a row wider than the panel would be eaten by its
          // own overflow-hidden instead of being read.
          spills: panel.scrollWidth > panel.clientWidth + 1,
        };
      })()`);
      assert.ok(opened?.ok, `açılır liste açılamadı: ${JSON.stringify(opened)}`);
      assert.equal(opened.rows, 5, 'sekme yapısı listesi eksik');
      assert.ok(opened.inside, 'liste pencereden taşıyor');
      assert.ok(opened.width >= 280, `liste çok dar: ${opened.width}px`);
      assert.deepEqual(opened.clipped, [], `açıklama satırı kesiliyor: ${JSON.stringify(opened.clipped)}`);
      assert.ok(!opened.spills, 'satırlar panelin dışına taşıyor');
      assert.equal(tabs.attached, null, 'gömülü sayfa açılır listenin üstünde kaldı');
      const closed = await probe(`(async () => {
        const wait = async (fn, ms = 2000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const stateBefore = document.querySelector('[data-select-content]')?.getAttribute('data-state') ?? 'yok';
        const focused = (document.activeElement?.tagName ?? 'yok') + ':' + (document.activeElement?.getAttribute?.('role') ?? '-');
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        const still = await wait(() => !document.querySelector('[data-select-content]'), 1200);
        return { still, stateBefore, focused, stateAfter: document.querySelector('[data-select-content]')?.getAttribute('data-state') ?? 'gitti' };
      })()`);
      assert.ok(closed?.still, `menü Escape ile kapanmadı: ${JSON.stringify(closed)}`);
      let back = null;
      for (let i = 0; i < 40 && !back; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        back = tabs.attached;
      }
      assert.ok(back, `menü kapanınca gömülü sekme geri gelmedi (aktif: ${tabs.activeId}, sekmeler: ${tabs.snapshot().tabs.length})`);
      /* The same panel has to behave inside a settings column, where the trigger is
         full width and sits close to the right edge of the window. */
      const settingsMenu = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-select="openmode"]'))) return { ok: false, reason: 'ayar seçicisi yok' };
        const trigger = document.querySelector('[data-select="openmode"]');
        trigger.focus();
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        if (!await wait(() => document.querySelector('[data-select-content]'))) return { ok: false, reason: 'ayar listesi açılmadı' };
        const box = document.querySelector('[data-select-content]').getBoundingClientRect();
        const verdict = {
          ok: true,
          rows: document.querySelectorAll('[data-select-content] [role="option"]').length,
          insideX: box.left >= 8 && box.right <= window.innerWidth - 8,
          insideY: box.top >= 0 && box.bottom <= window.innerHeight,
          width: Math.round(box.width),
        };
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await wait(() => !document.querySelector('[data-select-content]'), 1500);
        location.hash = '#/browser';
        return verdict;
      })()`);
      assert.ok(settingsMenu?.ok, `ayar sayfası açılır listesi doğrulanamadı: ${JSON.stringify(settingsMenu)}`);
      assert.equal(settingsMenu.rows, 4, 'açılış biçimi listesi eksik');
      assert.ok(settingsMenu.insideX, `liste pencereden sağa taşıyor: ${settingsMenu.width}px`);
      assert.ok(settingsMenu.insideY, 'liste pencereden aşağı taşıyor');
      // Radix keeps closed select content mounted on purpose, so a mount-based
      // registration would leak one overlay per select and hide the page forever.
      const tally = await probe(`(document.documentElement.dataset.overlays ?? 'yok').trim()`);
      assert.ok(String(tally).startsWith('0'), `açılır liste kaydı bırakıldı: ${tally}`);
      tabs.disposeAll();
    });

    /* The confirm → delete → history chain, walked through the real UI. Only the sandbox
       target can be cleaned here (see the `selftest-` id rule), so this exercises the
       destructive path for real without reaching for a user folder. */
    await check('junk cleaner flow: select → confirm → clean → history', async () => {
      const root = path.join(os.tmpdir(), 'novus-selftest-ui');
      fs.rmSync(root, { recursive: true, force: true });
      fs.mkdirSync(path.join(root, 'k'), { recursive: true });
      const sand = path.join(root, 'k', 'junk.bin');
      fs.writeFileSync(sand, 'q'.repeat(3072));
      cleaner.registerTarget({ id: 'selftest-ui', label: 'Selftest arayüz kumu', roots: [root], risk: 'low' });
      const before = cleaner.history().length;

      const flow = await probe(`(async () => {
        const wait = async (fn, ms = 15000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const pickedRows = () => [...document.querySelectorAll('[data-junk-row]')]
          .filter((row) => row.querySelector('[data-slot="checkbox"]')?.getAttribute('data-state') === 'checked')
          .map((row) => row.getAttribute('data-junk-row'));
        location.hash = '#/boost';
        if (!await wait(() => document.querySelector('[data-junk-rows]'))) return { ok: false, reason: 'çöp kartı çizilmedi' };
        if (!await wait(() => document.querySelector('[data-junk-row="selftest-ui"]'))) return { ok: false, reason: 'kum hedefi listede yok' };
        /* Leave the sandbox as the only selection: whatever the scan pre-selected is
           unticked, so a passing test can never have deleted a real folder. */
        for (const row of [...document.querySelectorAll('[data-junk-row]')]) {
          const id = row.getAttribute('data-junk-row');
          const on = pickedRows().includes(id);
          if (id === 'selftest-ui' ? !on : on) row.click();
          await new Promise((r) => setTimeout(r, 40));
        }
        if (!await wait(() => pickedRows().length === 1 && pickedRows()[0] === 'selftest-ui')) {
          return { ok: false, reason: 'yalnızca kum seçilemedi: ' + JSON.stringify(pickedRows()) };
        }
        if (!await wait(() => document.querySelector('[data-junk-clean]') && !document.querySelector('[data-junk-clean]').disabled)) {
          return { ok: false, reason: 'temizle düğmesi pasif' };
        }
        /* Cancel first: Escape has to close the dialog and leave every file alone. */
        document.querySelector('[data-junk-clean]').click();
        if (!await wait(() => document.querySelector('[data-junk-dialog]'))) return { ok: false, reason: 'onay diyaloğu açılmadı' };
        const gated = document.querySelector('[data-junk-run]')?.disabled === true;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        if (!await wait(() => !document.querySelector('[data-junk-dialog]'), 2500)) return { ok: false, reason: 'Escape diyaloğu kapatmadı' };
        if (!gated) return { ok: false, reason: 'onay kutusu işlenmeden düğme aktif' };

        const seen = [];
        const off = window.novus.cleaner.onProgress((p) => seen.push(p.id));
        document.querySelector('[data-junk-clean]').click();
        if (!await wait(() => document.querySelector('[data-junk-dialog]'))) return { ok: false, reason: 'diyaloğu yeniden açılamadı' };
        document.querySelector('[data-junk-ack]').click();
        if (!await wait(() => document.querySelector('[data-junk-run]') && !document.querySelector('[data-junk-run]').disabled)) {
          off(); return { ok: false, reason: 'onay sonrası düğme pasif kaldı' };
        }
        document.querySelector('[data-junk-run]').click();
        if (!await wait(() => document.querySelector('[data-junk-result]'), 12000)) {
          off();
          return {
            ok: false,
            reason: 'sonuç paneli gelmedi',
            seen,
            progress: document.querySelector('[data-junk-progress]')?.innerText.replace(/\s+/g, ' ').slice(0, 70) ?? 'yok',
            dialog: Boolean(document.querySelector('[data-junk-dialog]')),
            toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\s+/g, ' ')).join(' | ') || 'yok',
          };
        }
        await new Promise((r) => setTimeout(r, 150));
        off();
        const out = {
          ok: true,
          gated,
          seen,
          result: document.querySelector('[data-junk-result]').innerText.replace(/\\s+/g, ' ').slice(0, 160),
          historyRows: document.querySelectorAll('[data-junk-history-row]').length,
        };
        /* RouteView uses AnimatePresence mode="wait": the old page stays mounted until its
           exit finishes. Wait for the swap so the next check gets a fresh BoostPage
           instead of clicking around in this exiting one. */
        location.hash = '#/hub';
        await wait(() => document.querySelector('[data-view="hub"]') && !document.querySelector('[data-view="boost"]'), 5000);
        return out;
      })()`);

      assert.ok(flow?.ok, `çöp temizliği akışı doğrulanamadı: ${JSON.stringify(flow)}`);
      assert.ok(flow.gated, 'onay kutusu silme düğmesini kilitlemiyor');
      assert.ok(flow.seen.includes('selftest-ui'), `ilerleme olayı renderer'a ulaşmadı: ${JSON.stringify(flow.seen)}`);
      assert.ok(!fs.existsSync(sand), 'onaylı temizlik kum dosyasını silmedi');
      assert.ok(fs.existsSync(root), 'temizlik hedef klasörü kendisini sildi');
      /* The log is capped at 8 entries and the temp profile survives between runs, so the
         promise to check is "this clean landed on top", not "the list grew". */
      const after = cleaner.history();
      assert.ok(after[0]?.ids?.includes('selftest-ui'), `en üst kayıt kum temizliği değil: ${JSON.stringify(after[0]?.ids)}`);
      assert.equal(after.length, Math.min(8, before + 1), `geçmiş boyutu beklenmedi: ${before} → ${after.length}`);
      assert.ok(after[0].deleted >= 1 && after[0].mode === 'permanent', 'kayıt içeriği hatalı');
      assert.ok(flow.historyRows >= 1, 'geçmiş arayüzde görünmüyor');
      assert.match(flow.result, /yer açıldı/);
      fs.rmSync(root, { recursive: true, force: true });
    });

    /* Yönetici adımı (0.4.0): the blocked admin targets get their own UAC dialog.
       Headless, the helper runs with -SelfTest (no prompt) and cleaner.cleanElevated()
       drops the real admin ids, so only the sandbox below is ever reached. */
    await check('admin step flow: dialog → UAC path → result → history', async () => {
      if (await cleaner.isAdmin()) {
        console.log('        ↳ süreç zaten yönetici, yönetici adımı arayüzü atlandı');
        return;
      }
      const root = path.join(os.tmpdir(), 'novus-selftest', 'elevated');
      fs.rmSync(root, { recursive: true, force: true });
      fs.mkdirSync(path.join(root, 'k'), { recursive: true });
      const sand = path.join(root, 'k', 'elev.bin');
      fs.writeFileSync(sand, 'u'.repeat(5120));
      cleaner.registerTarget({ id: 'selftest-elevated-ui', label: 'Yönetici adımı arayüz kumu', roots: [root], risk: 'low', needsAdmin: true });
      const before = cleaner.history().length;

      const flow = await probe(`(async () => {
        const wait = async (fn, ms = 30000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const trace = [];
        const text = (sel) => { const el = document.querySelector(sel); return el ? el.innerText.replace(/\\s+/g, ' ') : ''; };
        try {
        location.hash = '#/boost';
        // A fresh card: the previous flow left a result panel behind, and this check
        // needs the newly mounted BoostPage (rows present, no result yet).
        if (!await wait(() => document.querySelector('[data-view="boost"] [data-junk-rows]') && !document.querySelector('[data-junk-result]'))) return { ok: false, reason: 'çöp kartı çizilmedi', trace };
        if (!await wait(() => document.querySelector('[data-junk-admin-panel] [data-junk-admin]'))) return { ok: false, reason: 'yönetici adımı düğmesi yok', trace };
        trace.push('admin');
        document.querySelector('[data-junk-admin]').click();
        if (!await wait(() => document.querySelector('[data-junk-dialog]'))) return { ok: false, reason: 'yönetici diyaloğu açılmadı', trace };
        trace.push('dialog');
        const dialogText = text('[data-junk-dialog]').slice(0, 200);
        const flowName = document.querySelector('[data-junk-dialog]')?.getAttribute('data-junk-flow');
        const gated = document.querySelector('[data-junk-run]')?.disabled === true;
        if (!dialogText || !flowName) return { ok: false, reason: 'diyalog okunamadı', trace, flowName, dialogText, dialogOpen: Boolean(document.querySelector('[data-junk-dialog]')) };
        const seen = [];
        const off = window.novus.cleaner.onProgress((p) => seen.push(p.id));
        document.querySelector('[data-junk-ack]')?.click();
        if (!await wait(() => document.querySelector('[data-junk-run]') && !document.querySelector('[data-junk-run]').disabled)) {
          off(); return { ok: false, reason: 'onay sonrası düğme pasif kaldı', trace };
        }
        trace.push('armed');
        document.querySelector('[data-junk-run]').click();
        if (!await wait(() => document.querySelector('[data-junk-result]'), 30000)) {
          off();
          return {
            ok: false,
            reason: 'yönetici adımı sonucu gelmedi',
            trace,
            seen,
            progress: text('[data-junk-progress]').slice(0, 90) || 'yok',
            dialog: Boolean(document.querySelector('[data-junk-dialog]')),
            toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ') || 'yok',
          };
        }
        trace.push('result');
        await new Promise((r) => setTimeout(r, 150));
        off();
        const out = {
          ok: true,
          gated,
          flowName,
          dialogText,
          seen,
          trace,
          result: text('[data-junk-result]').slice(0, 160),
          historyRows: document.querySelectorAll('[data-junk-history-row]').length,
        };
        location.hash = '#/hub';
        return out;
        } catch (err) {
          return { ok: false, reason: 'probe hata: ' + String(err && err.message || err), trace };
        }
      })()`);

      assert.ok(flow?.ok, `yönetici adımı akışı doğrulanamadı: ${JSON.stringify(flow)}`);
      assert.equal(flow.flowName, 'admin', 'diyalog yönetici akışında değil');
      assert.ok(flow.gated, 'onay kutusu yönetici düğmesini kilitlemiyor');
      assert.match(flow.dialogText, /UAC/);
      assert.ok(flow.seen.includes('selftest-elevated-ui'), `yönetici ilerleme olayı gelmedi: ${JSON.stringify(flow.seen)}`);
      assert.ok(!fs.existsSync(sand), 'yönetici adımı kum dosyasını silmedi');
      assert.ok(fs.existsSync(root), 'yönetici adımı hedef klasörü kendisini sildi');
      const after = cleaner.history();
      assert.ok(after[0]?.elevated === true && after[0]?.ids?.includes('selftest-elevated-ui'), `en üst kayıt yönetici adımı değil: ${JSON.stringify(after[0]?.ids)}`);
      assert.equal(after.length, Math.min(8, before + 1), `geçmiş boyutu beklenmedi: ${before} → ${after.length}`);
      assert.ok(after[0].deleted >= 1 && after[0].freed >= 5120, 'yönetici kaydı içeriği hatalı');
      assert.match(flow.result, /yer açıldı/);
      assert.match(flow.result, /yönetici adımı/);
      assert.ok(flow.historyRows >= 1, 'yönetici geçmişi arayüzde görünmüyor');
      fs.rmSync(root, { recursive: true, force: true });
    });

    /* 0.5.0: the search lab's deep additions, walked through the real UI. */
    await check('deep search UI: operators, freshness, deep plan, local hits', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 6000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const setInput = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const opTypes = () => [...document.querySelectorAll('[data-search-op]')].map((el) => el.getAttribute('data-search-op')).sort();
        const rows = () => [...document.querySelectorAll('[data-preview-row]')];
        location.hash = '#/search';
        if (!await wait(() => document.querySelector('[data-lab-query]') && document.querySelector('[data-search-fresh="week"]') && document.querySelector('[data-search-deep]'))) {
          return { ok: false, step: 'render' };
        }
        const input = document.querySelector('[data-lab-query]');
        const freshCount = document.querySelectorAll('[data-search-fresh]').length;

        setInput(input, 'site:github.com "tek tik" -eski');
        if (!await wait(() => opTypes().join(',') === 'exclude,phrase,site')) {
          return { ok: false, step: 'ops', ops: opTypes() };
        }
        const ops = opTypes();

        setInput(input, 'site:github.com kuantum bilgisayar -eski');
        if (!await wait(() => opTypes().join(',') === 'exclude,site')) return { ok: false, step: 'ops2', ops: opTypes() };
        document.querySelector('[data-search-fresh="week"]').click();
        if (!await wait(() => rows().some((row) => row.innerText.includes('tbs=qdr:w')))) {
          return { ok: false, step: 'fresh', rows: rows().map((row) => row.innerText) };
        }
        document.querySelector('[data-search-deep]').click();
        if (!await wait(() => document.querySelectorAll('[data-preview-role="akademik"]').length >= 2 && document.querySelectorAll('[data-preview-role="tam ifade"]').length >= 1)) {
          return { ok: false, step: 'deep', roles: rows().map((row) => row.getAttribute('data-preview-role')) };
        }
        const deepRoles = rows().map((row) => row.getAttribute('data-preview-role'));
        const deepRows = rows().length;

        setInput(input, 'github');
        if (!await wait(() => document.querySelector('[data-search-local]'))) return { ok: false, step: 'local' };
        const localCount = document.querySelectorAll('[data-search-local]').length;
        const localText = document.querySelector('[data-search-local]').innerText;
        return { ok: true, freshCount, ops, deepRoles, deepRows, localCount, localText };
      })()`);
      assert.ok(result?.ok, `derin arama arayüzü başarısız: ${JSON.stringify(result)}`);
      assert.ok(result.freshCount >= 5, `tazelik çipleri eksik: ${result.freshCount}`);
      assert.deepEqual(result.ops, ['exclude', 'phrase', 'site']);
      assert.ok(result.deepRows >= 11, `derin plan satırı eksik: ${result.deepRows}`);
      assert.equal(result.deepRoles.filter((role) => role === 'akademik').length, 2, 'akademik satırlar eksik');
      assert.equal(result.deepRoles.filter((role) => role === 'tam ifade').length, 1, 'tam ifade satırı eksik');
      assert.ok(result.localCount >= 1 && /github/i.test(result.localText), 'yerel bağlantı eşleşmesi yok');
      await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 500)); return true; })()`);
    });

    /* 0.5.0: the three new boost cards and the launcher grid mount and hydrate. */
    await check('boost cards and app launcher render with live data', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 20000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const setInput = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        location.hash = '#/boost';
        if (!await wait(() => document.querySelector('[data-startup-card]') && document.querySelector('[data-game-boost]') && document.querySelector('[data-proc-list]'), 6000)) {
          return { ok: false, step: 'boost-render' };
        }
        if (!await wait(() => document.querySelector('[data-startup-count]'), 20000)) return { ok: false, step: 'startup-count' };
        if (!await wait(() => document.querySelector('[data-game-toggle="gameMode"]'), 12000)) return { ok: false, step: 'game-toggle' };
        const startupCount = document.querySelector('[data-startup-count]').innerText;
        const gameRows = document.querySelectorAll('[data-game-row]').length;
        const readonly = document.querySelectorAll('[data-game-readonly]').length;
        if (!await wait(() => document.querySelectorAll('[data-proc-row]').length >= 1, 25000)) return { ok: false, step: 'proc-rows' };
        const procTotal = document.querySelectorAll('[data-proc-row]').length;
        const firstName = document.querySelector('[data-proc-row]')?.getAttribute('data-proc-name') ?? '';
        /* Rows live in CSS grids: a long command used to push the switch out of the card. */
        const overflow = ['[data-startup-card]', '[data-game-boost]', '[data-proc-list]'].map((sel) => {
          const el = document.querySelector(sel);
          return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth } : { sel, missing: true };
        });
        const switchInside = [...document.querySelectorAll('[data-startup-card] [role="switch"]')].every((sw) => {
          const card = document.querySelector('[data-startup-card]')?.getBoundingClientRect();
          const rect = sw.getBoundingClientRect();
          return !card || (rect.width > 0 && rect.right <= card.right + 1);
        });
        const search = document.querySelector('[data-proc-search]');
        setInput(search, firstName);
        let filterOk = false;
        if (await wait(() => {
          const list = [...document.querySelectorAll('[data-proc-row]')];
          return list.length >= 1 && list.length <= procTotal && list.every((row) => (row.getAttribute('data-proc-name') || '').toLocaleLowerCase('tr').includes(firstName.toLocaleLowerCase('tr')));
        }, 3000)) filterOk = true;

        location.hash = '#/launcher';
        if (!await wait(() => document.querySelector('[data-app-launcher]'), 6000)) return { ok: false, step: 'launcher-render' };
        if (!await wait(() => document.querySelector('[data-app-count]') && document.querySelectorAll('[data-app-id]').length >= 1, 30000)) {
          return { ok: false, step: 'app-scan', text: (document.querySelector('[data-app-launcher]')?.innerText ?? '').slice(0, 160) };
        }
        const appCount = document.querySelector('[data-app-count]').innerText;
        const tiles = document.querySelectorAll('[data-app-id]').length;
        const launcherEl = document.querySelector('[data-app-launcher]');
        const launcherOverflow = launcherEl ? { sw: launcherEl.scrollWidth, cw: launcherEl.clientWidth } : null;
        let favToggled = false;
        const favBtn = document.querySelector('[data-app-fav]');
        if (favBtn) {
          const favId = favBtn.getAttribute('data-app-fav');
          favBtn.click();
          if (!await wait(() => document.querySelector('[data-app-fav="' + favId + '"]')?.getAttribute('aria-pressed') === 'true', 3000)) return { ok: false, step: 'fav-on' };
          document.querySelector('[data-app-fav="' + favId + '"]').click();
          if (!await wait(() => document.querySelector('[data-app-fav="' + favId + '"]')?.getAttribute('aria-pressed') === 'false', 3000)) return { ok: false, step: 'fav-off' };
          favToggled = true;
        }
        const appSearch = document.querySelector('[data-app-search]');
        setInput(appSearch, firstName.slice(0, 2) || 'a');
        await new Promise((r) => setTimeout(r, 120));
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, startupCount, gameRows, readonly, procTotal, filterOk, appCount, tiles, favToggled, overflow, switchInside, launcherOverflow };
      })()`);
      assert.ok(result?.ok, `0.5.0 kartları doğrulanamadı: ${JSON.stringify(result)}`);
      assert.match(result.startupCount, /\d+ girdi/);
      assert.equal(result.gameRows, 4, 'oyun ayarı satırları eksik');
      assert.equal(result.readonly, 1, 'salt okunur GPU satırı eksik');
      assert.ok(result.procTotal >= 1, 'süreç satırı yok');
      assert.ok(result.filterOk, 'süreç araması süzmedi');
      assert.match(result.appCount, /\d+ uygulama/);
      assert.ok(result.tiles >= 1, 'uygulama kartı yok');
      assert.ok(result.favToggled, 'favori düğmesi yok');
      assert.ok(result.switchInside, 'başlangıç anahtarı kartın dışına taşmış');
      for (const card of result.overflow) {
        assert.ok(!card.missing && card.sw <= card.cw + 1, `kart yatay taşıyor: ${JSON.stringify(card)}`);
      }
      assert.ok(result.launcherOverflow && result.launcherOverflow.sw <= result.launcherOverflow.cw + 1, `başlatıcı yatay taşıyor: ${JSON.stringify(result.launcherOverflow)}`);
      assert.deepEqual(store.get().settings.launchFavorites ?? [], [], 'favori testi ayarlarda iz bıraktı');
    });

    /* 0.6.0: engine management through the settings UI — add, preview, edit, toggle, remove. */
    await check('engine settings: add, edit, toggle and remove through the UI', async () => {
      // The selftest profile persists between runs: clear any leftover from an aborted run.
      store.update((doc) => {
        doc.engines = (doc.engines ?? []).filter((engine) => engine.id !== 'selftesteng');
      });
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 6000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const setInput = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-engine-card]'), 8000)) return { ok: false, step: 'mount' };
        document.querySelector('[data-engine-add]').click();
        if (!await wait(() => document.querySelector('[data-engine-add-id]'), 4000)) return { ok: false, step: 'dialog' };
        setInput(document.querySelector('[data-engine-add-id]'), 'selftesteng');
        setInput(document.querySelector('[data-engine-add-name]'), 'Selftest Motor');
        setInput(document.querySelector('[data-engine-add-template]'), 'https://example.com/search?q={q}');
        setInput(document.querySelector('[data-engine-add-shortcut]'), 'ste');
        if (!await wait(() => (document.querySelector('[data-engine-add-preview]')?.innerText ?? '').includes('novus%20test'), 2500)) return { ok: false, step: 'preview' };
        const preview = document.querySelector('[data-engine-add-preview]').innerText;
        document.querySelector('[data-engine-add-submit]').click();
        if (!await wait(() => !document.querySelector('[data-engine-add-id]'), 5000)) return { ok: false, step: 'submit' };
        setInput(document.querySelector('[data-engine-search]'), 'selftesteng');
        if (!await wait(() => document.querySelector('[data-engine-row="selftesteng"]'), 4000)) return { ok: false, step: 'row' };
        const nameSel = '[data-engine-row="selftesteng"] [data-engine-field="name"]';
        setInput(document.querySelector(nameSel), 'Selftest Motor 2');
        await new Promise((r) => setTimeout(r, 80));
        const saveBtn = document.querySelector('[data-engine-save="selftesteng"]');
        if (!saveBtn || saveBtn.disabled) return { ok: false, step: 'save-disabled' };
        saveBtn.click();
        if (!await wait(() => document.querySelector('[data-engine-row="selftesteng"]')?.getAttribute('data-engine-dirty') === '0' && document.querySelector(nameSel)?.value === 'Selftest Motor 2', 5000)) return { ok: false, step: 'save' };
        document.querySelector('[data-engine-enabled="selftesteng"]').click();
        if (!await wait(() => document.querySelector('[data-engine-enabled="selftesteng"]')?.getAttribute('aria-checked') === 'false', 5000)) return { ok: false, step: 'toggle' };
        const overflow = (() => { const el = document.querySelector('[data-engine-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })();
        document.querySelector('[data-engine-remove="selftesteng"]').click();
        if (!await wait(() => !document.querySelector('[data-engine-row="selftesteng"]'), 5000)) return { ok: false, step: 'remove' };
        setInput(document.querySelector('[data-engine-search]'), '');
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, preview, overflow };
      })()`);
      assert.ok(result?.ok, `motor arayüzü başarısız: ${JSON.stringify(result)}`);
      assert.match(result.preview, /example\.com\/search\?q=novus%20test/);
      assert.ok(result.overflow && result.overflow.sw <= result.overflow.cw + 1, `motor kartı yatay taşıyor: ${JSON.stringify(result.overflow)}`);
      assert.equal(store.get().engines.find((engine) => engine.id === 'selftesteng'), undefined, 'motor kaldırılmadı');
      assert.ok(!store.get().engines.some((engine) => (engine.shortcut ?? '').toLowerCase() === 'ste'), 'kısayol izi kaldı');
    });

    /* 0.6.0: GPU driver card, scheduled-clean card (sandbox run) and game profiles CRUD. */
    await check('GPU, scheduled clean and profiles cards render and act', async () => {
      const schedRoot = path.join(os.tmpdir(), `novus-sched-ui-${process.pid}`);
      fs.rmSync(schedRoot, { recursive: true, force: true });
      fs.mkdirSync(schedRoot, { recursive: true });
      fs.writeFileSync(path.join(schedRoot, 'ui.tmp'), Buffer.alloc(128));
      cleaner.registerTarget({ id: 'selftest-sched-ui', label: 'Sandbox UI zamanlanmış', roots: [schedRoot], risk: 'low' });
      try {
        const result = await probe(`(async () => {
          const wait = async (fn, ms = 8000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const setInput = (el, value) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(el, value);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          location.hash = '#/boost';
          if (!await wait(() => document.querySelector('[data-gpu-card]') && document.querySelector('[data-sched-card]') && document.querySelector('[data-profiles-card]'), 7000)) return { ok: false, step: 'cards' };
          if (!await wait(() => document.querySelector('[data-sched-install]'), 25000)) return { ok: false, step: 'sched-status' };
          if (!await wait(() => document.querySelector('[data-gpu-card]')?.innerText.length > 40, 20000)) return { ok: false, step: 'gpu-load' };
          const schedStatus = document.querySelector('[data-sched-status]')?.getAttribute('data-sched-status');
          const gpuRows = document.querySelectorAll('[data-gpu-row]').length;
          const gpuStatuses = [...document.querySelectorAll('[data-gpu-row]')].map((row) => row.getAttribute('data-gpu-status'));
          const overflow0 = ['[data-gpu-card]', '[data-sched-card]', '[data-profiles-card]'].map((sel) => { const el = document.querySelector(sel); return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth } : { sel, missing: true }; });
          const atBefore = document.querySelector('[data-sched-log-row]')?.getAttribute('data-sched-at') ?? '';
          document.querySelector('[data-sched-run]').click();
          if (!await wait(() => {
            const first = document.querySelector('[data-sched-log-row]')?.getAttribute('data-sched-at') ?? '';
            return first !== '' && first !== atBefore;
          }, 45000)) return { ok: false, step: 'sched-run', atBefore };
          const schedLogRows = document.querySelectorAll('[data-sched-log-row]').length;
          const schedLogText = document.querySelector('[data-sched-log-row]')?.innerText ?? '';
          document.querySelector('[data-profile-add]').click();
          if (!await wait(() => document.querySelector('[data-prof-name]'), 4000)) return { ok: false, step: 'prof-dialog' };
          setInput(document.querySelector('[data-prof-name]'), 'Selftest Profil');
          setInput(document.querySelector('[data-prof-process]'), 'novus-selftest-nope');
          await new Promise((r) => setTimeout(r, 80));
          document.querySelector('[data-prof-save]').click();
          if (!await wait(() => !document.querySelector('[data-prof-name]') && document.querySelector('[data-profile-row]'), 5000)) return { ok: false, step: 'prof-save' };
          const rowText = document.querySelector('[data-profile-row]')?.innerText ?? '';
          const profCountAfterAdd = document.querySelectorAll('[data-profile-row]').length;
          const profOverflow = (() => { const el = document.querySelector('[data-profiles-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })();
          document.querySelector('[data-profile-edit]').click();
          if (!await wait(() => document.querySelector('[data-prof-name]'), 4000)) return { ok: false, step: 'prof-edit-open' };
          setInput(document.querySelector('[data-prof-name]'), 'Selftest Profil 2');
          await new Promise((r) => setTimeout(r, 80));
          document.querySelector('[data-prof-save]').click();
          if (!await wait(() => !document.querySelector('[data-prof-name]') && (document.querySelector('[data-profile-row]')?.innerText ?? '').includes('Selftest Profil 2'), 5000)) return { ok: false, step: 'prof-edit-save' };
          document.querySelector('[data-profile-apply]').click();
          await new Promise((r) => setTimeout(r, 900));
          const activeAttr = document.querySelector('[data-profile-row]')?.getAttribute('data-profile-active');
          document.querySelector('[data-profile-remove]').click();
          if (!await wait(() => !document.querySelector('[data-profile-row]'), 5000)) return { ok: false, step: 'prof-remove' };
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 400));
          return { ok: true, schedStatus, gpuRows, gpuStatuses, overflow0, profOverflow, schedLogRows, schedLogText, rowText, profCountAfterAdd, activeAttr };
        })()`);
        assert.ok(result?.ok, `0.6.0 kartları doğrulanamadı: ${JSON.stringify(result)}`);
        assert.ok(['none', 'installed'].includes(result.schedStatus), 'zamanlanmış durum rozeti yok');
        assert.ok(result.gpuRows >= 0 && result.gpuStatuses.every((status) => ['current', 'check', 'outdated', 'unknown'].includes(status)), 'GPU durumu geçersiz');
        assert.ok(result.schedLogRows >= 1 && /128 B/.test(result.schedLogText), `zamanlanmış çalışma günlüğe yazılmadı: ${result.schedLogText}`);
        assert.match(result.rowText, /novus-selftest-nope/);
        assert.ok(result.profCountAfterAdd >= 1, 'profil satırı yok');
        assert.equal(result.activeAttr, '0', 'olmayan süreç aktif göründü');
        for (const card of [...result.overflow0, result.profOverflow].filter(Boolean)) {
          assert.ok(!card.missing && card.sw <= card.cw + 1, `0.6.0 kartı yatay taşıyor: ${JSON.stringify(card)}`);
        }
        assert.ok(!fs.existsSync(path.join(schedRoot, 'ui.tmp')), 'UI zamanlanmış çalışması sandbox dosyasını silmedi');
        assert.deepEqual(store.get().profiles ?? [], [], 'profil testi kalıcı iz bıraktı');
      } finally {
        fs.rmSync(schedRoot, { recursive: true, force: true });
      }
    });

    /* 0.6.0: disk map page — drives, a real scan of the first drive, treemap bounds. */
    await check('disk map page: drives, scan, treemap and bounds', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 25000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 120)); }
          return false;
        };
        location.hash = '#/disk';
        // The harness window is never shown, so a route swap can take a beat longer than on
        // screen — and by now the suite has already run a real scheduled clean plus its report.
        if (!await wait(() => document.querySelector('[data-disk-page]'), 15000)) return { ok: false, step: 'mount' };
        if (!await wait(() => document.querySelectorAll('[data-disk-drive]').length >= 1, 15000)) return { ok: false, step: 'drives' };
        const driveCount = document.querySelectorAll('[data-disk-drive]').length;
        const page = document.querySelector('[data-disk-page]');
        const pageOverflow = { sw: page.scrollWidth, cw: page.clientWidth };
        document.querySelector('[data-disk-drive]').click();
        if (!await wait(() => document.querySelector('[data-disk-result]') && document.querySelector('[data-disk-map]') && (document.querySelector('[data-disk-tile]') || document.querySelector('[data-disk-row]')), 30000)) {
          return { ok: false, step: 'scan', text: (document.querySelector('[data-disk-page]')?.innerText ?? '').slice(0, 160) };
        }
        await new Promise((r) => setTimeout(r, 500));
        const map = document.querySelector('[data-disk-map]');
        const mapRect = map.getBoundingClientRect();
        const tiles = [...document.querySelectorAll('[data-disk-tile]')].map((el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, rr: r.right, b: r.bottom, w: r.width, h: r.height, name: el.getAttribute('data-disk-tile') }; });
        let worstOver = 0;
        let worstTile = null;
        for (const t of tiles) {
          const over = Math.max(mapRect.left - t.l, mapRect.top - t.t, t.rr - mapRect.right, t.b - mapRect.bottom, 0);
          if (over > worstOver) { worstOver = over; worstTile = t; }
        }
        const inside = tiles.length > 0 && tiles.every((t) => t.w > 0 && t.h > 0) && worstOver <= 1.5;
        const bounds = { over: Number(worstOver.toFixed(2)), worstTile, mapW: Number(mapRect.width.toFixed(1)), mapH: Number(mapRect.height.toFixed(1)), tileCount: tiles.length };
        const rows = document.querySelectorAll('[data-disk-row]').length;
        const total = document.querySelector('[data-disk-total]')?.innerText ?? '';
        const crumbs = document.querySelectorAll('[data-disk-crumb]').length;
        const partial = Boolean(document.querySelector('[data-disk-partial]'));
        const resultEl = document.querySelector('[data-disk-result]');
        const resultOverflow = resultEl ? { sw: resultEl.scrollWidth, cw: resultEl.clientWidth } : null;
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, driveCount, tileCount: tiles.length, inside, bounds, rows, total, crumbs, partial, pageOverflow, resultOverflow };
      })()`);
      assert.ok(result?.ok, `disk haritası arayüzü başarısız: ${JSON.stringify(result)}`);
      assert.ok(result.driveCount >= 1, 'sürücü düğmesi yok');
      assert.ok(result.tileCount >= 1, 'harita karosu çizilmedi');
      assert.ok(result.inside, `harita karoları kapsayıcının dışına taşmış: ${JSON.stringify(result.bounds)}`);
      assert.ok(result.rows >= 1, 'en büyük kalemler listesi boş');
      assert.ok(result.total && result.total !== '0 B', `toplam boyut okunamadı: ${result.total}`);
      assert.ok(result.crumbs >= 1, 'klasör yolu kırıntısı yok');
      assert.ok(result.pageOverflow.sw <= result.pageOverflow.cw + 1, `disk sayfası yatay taşıyor: ${JSON.stringify(result.pageOverflow)}`);
      assert.ok(result.resultOverflow && result.resultOverflow.sw <= result.resultOverflow.cw + 1, `disk sonuç kartı taşıyor: ${JSON.stringify(result.resultOverflow)}`);
    });
  }

  /* The three 0.9.0 checks below drive the renderer as well, so they need the same guard. */
  if (probe) {
    /* 0.9.0: the tear-off keyboard path. Both entry points — the shell's own listener and the
       native menu channel — have to land on the same main-side decision. */
    await check('Ctrl+Shift+D detaches the active tab and the second press brings it back', async () => {
      const until = async (fn, ms = 9000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) { if (fn()) return true; await new Promise((resolve) => setTimeout(resolve, 100)); }
        return false;
      };
      const isDetached = (id) => Boolean(tabs?.snapshot()?.tabs?.find((tab) => tab.id === id)?.detached);
      // An earlier tear-off left behind would make the first press an undo instead of a detach.
      for (const tab of (tabs?.snapshot()?.tabs ?? []).filter((item) => item.detached)) tabs.reattachToMain(tab.id);
      await until(() => (tabs?.snapshot()?.tabs ?? []).every((tab) => !tab.detached));

      const opened = tabs?.createTab('https://example.com/detach-key', { activate: true });
      assert.ok(opened?.id, `sekme açılamadı: ${JSON.stringify(opened)}`);
      const id = opened.id;
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      try {
        await until(() => tabs?.snapshot()?.activeId === id);
        await probe(`(async () => {
          (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', {
            key: 'd', code: 'KeyD', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
          }));
          return true;
        })()`);
        assert.ok(await until(() => isDetached(id)), 'Ctrl+Shift+D sekmeyi ayırmadı');
        const toastText = async () => String(await probe(`(() => [...document.querySelectorAll('[data-sonner-toast]')].map((n) => n.innerText).join(' | '))()`) ?? '');
        // Sonner keeps the previous toast on screen for a moment, so the expected line is waited
        // for instead of read once — an empty first hit is normal, not a failure.
        let detachedToast = '';
        const toastDeadline = Date.now() + 6000;
        do {
          detachedToast = await toastText();
          if (detachedToast.includes(dict['detach.done'])) break;
          await new Promise((resolve) => setTimeout(resolve, 200));
        } while (Date.now() < toastDeadline);
        assert.ok(detachedToast.includes(dict['detach.done']), `ayırma bildirimi yok: ${JSON.stringify(detachedToast)}`);

        // The native menu accelerator rides 'menu:invoke'; same action, different door.
        getWindow?.()?.webContents?.send('menu:invoke', { channel: 'menu:toggleDetach' });
        assert.ok(await until(() => !isDetached(id)), 'menü kısayolu sekmeyi geri almadı');
        let revertedToast = '';
        const revertDeadline = Date.now() + 6000;
        do {
          revertedToast = await toastText();
          if (revertedToast.includes(dict['detach.reverted'])) break;
          await new Promise((resolve) => setTimeout(resolve, 200));
        } while (Date.now() < revertDeadline);
        assert.ok(revertedToast.includes(dict['detach.reverted']), `geri alma bildirimi yok: ${JSON.stringify(revertedToast)}`);
        assert.ok(tabs?.snapshot()?.tabs?.some((tab) => tab.id === id), 'geri alınan sekme kayboldu');
        // The tab is back in the window, so its view must belong to the shell again.
        assert.equal(tabs?.detachedWindow(id), null, 'ayrı pencere kapanmadı');
      } finally {
        tabs?.close?.(id);
        await probe(`(location.hash = '#/hub', true)`);
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    });

    /* 0.9.0: switching the language has to redraw the React shell *and* rebuild the native menu,
       without a reload. Reading the real application menu back is what proves main followed
       along instead of only the page changing. */
    await check('language card switches the shell and the native menu, then switches back', async () => {
      const tr = require('../shared/locales/tr.json');
      const en = require('../shared/locales/en.json');
      const previousLang = store.get().settings.lang ?? 'tr';
      const paletteLabel = () => {
        const menu = Menu.getApplicationMenu();
        const items = menu?.items?.flatMap((item) => item.submenu?.items ?? []) ?? [];
        return items.find((item) => item.accelerator === 'CmdOrCtrl+K')?.label ?? '';
      };
      /**
       * Pick one language in the Ayarlar card. The omni placeholder and the card body are read
       * instead of the rail labels, because a collapsed sidebar legitimately renders no text at
       * all — those two are dictionary-driven on every screen size.
       */
      const switchTo = (code) => probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-lang-card]') && document.querySelector('[data-omni]'))) return { ok: false, step: 'mount' };
        const before = { lang: document.documentElement.lang, omni: document.querySelector('[data-omni]')?.placeholder ?? '' };
        const button = document.querySelector('[data-lang-card] [data-lang-choice="${code}"]');
        if (!button) return { ok: false, step: 'choice' };
        button.click();
        if (!await wait(() => document.documentElement.lang === '${code}')) return { ok: false, step: 'apply' };
        if (!await wait(() => document.querySelector('[data-omni]')?.placeholder !== before.omni)) return { ok: false, step: 'omni' };
        await new Promise((r) => setTimeout(r, 400));
        return {
          ok: true,
          before,
          omni: document.querySelector('[data-omni]')?.placeholder ?? '',
          aria: document.querySelector('[data-omni]')?.getAttribute('aria-label') ?? '',
          boost: document.querySelector('[data-nav="boost"]')?.innerText.trim() ?? '',
          card: document.querySelector('[data-lang-card]')?.innerText ?? '',
          toast: [...document.querySelectorAll('[data-sonner-toast]')].map((n) => n.innerText).join(' | '),
          state: document.querySelector('[data-lang-state]')?.innerText ?? '',
          overflow: (() => { const el = document.querySelector('[data-lang-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })(),
        };
      })()`);
      try {
        const english = await switchTo('en');
        assert.ok(english?.ok, `ingilizceye geçilemedi: ${JSON.stringify(english)}`);
        assert.equal(english.omni, en['topbar.placeholder'], 'omni kutusu çevrilmedi');
        assert.equal(english.aria, en['topbar.omniAria'], 'omni erişilebilir adı çevrilmedi');
        assert.ok(english.card.includes(en['lang.cardTitle']), 'dil kartı başlığı çevrilmedi');
        assert.ok(english.card.includes(en['lang.cardDesc']), 'dil kartı açıklaması çevrilmedi');
        assert.ok(english.state.startsWith(en['lang.systemDetected'].split('{')[0].trim()), `sistem rozeti çevrilmedi: ${english.state}`);
        assert.ok(english.toast.includes(en['lang.applied'].replace('{name}', 'English')), `bildirim çevrilmedi: ${english.toast}`);
        // Rail labels only exist while the sidebar is expanded; then they must follow too. The
        // strip also paints the Alt+n index after the label, so the prefix is what is compared.
        if (english.boost) assert.ok(english.boost.startsWith(en['nav.boost.title']), `kenar çubuğu çevrilmedi: ${english.boost}`);
        assert.equal(store.get().settings.lang, 'en', 'tercih yazılmadı');
        assert.equal(store.get().settings.langAsked, true, 'ilk soru cevaplanmış sayılmadı');
        assert.equal(paletteLabel(), en['menu.palette'], `yerel menü yenilenmedi: ${paletteLabel()}`);
        assert.ok(english.overflow && english.overflow.sw <= english.overflow.cw + 1, `dil kartı yatay taşıyor: ${JSON.stringify(english.overflow)}`);

        const turkish = await switchTo('tr');
        assert.ok(turkish?.ok, `türkçeye dönülemedi: ${JSON.stringify(turkish)}`);
        assert.equal(turkish.omni, tr['topbar.placeholder'], 'geri dönüşte omni Türkçe değil');
        assert.ok(turkish.card.includes(tr['lang.cardTitle']), 'geri dönüşte kart Türkçe değil');
        if (turkish.boost) assert.ok(turkish.boost.startsWith(tr['nav.boost.title']), `geri dönüşte kenar çubuğu Türkçe değil: ${turkish.boost}`);
        assert.equal(paletteLabel(), tr['menu.palette'], 'yerel menü Türkçeye dönmedi');
      } finally {
        // Leave the interface in the language the run started in, for every check that follows.
        if ((await probe(`document.documentElement.lang`)) !== previousLang) {
          await probe(`(async () => {
            location.hash = '#/settings';
            const deadline = Date.now() + 6000;
            while (Date.now() < deadline) {
              const btn = document.querySelector('[data-lang-card] [data-lang-choice="${previousLang}"]');
              if (btn) { btn.click(); await new Promise((r) => setTimeout(r, 350)); return true; }
              await new Promise((r) => setTimeout(r, 120));
            }
            return false;
          })()`);
        }
        store.setSettings({ lang: previousLang });
      }
    });

    /*
      1.0.0 (sekme oturumu) from the user's side: the Ayarlar card says what is saved, the switch
      reaches main, and clearing from the card really drops the stored strip. Only data attributes are
      read — every word on that card is copy and follows the language.
    */
    await check('settings: the session card reads the strip and the switch clears it', async () => {
      const before = store.get().settings.restoreSession;
      const beforeSession = JSON.parse(JSON.stringify(store.get().session ?? {}));
      try {
        store.setSettings({ restoreSession: true });
        const seed = (count) => store.update((data) => {
          data.session = {
            tabs: Array.from({ length: count }, (_unused, index) => ({ url: `https://novus.invalid/${index}`, title: `S${index}` })),
            active: 0,
            window: { x: 120, y: 80, width: 1440, height: 900 },
            at: Date.now(),
          };
        });
        seed(3);
        /* The Ayarlar card reads the summary out of `data:get`, which the shell fetches once at boot.
           Reloading is what a real restart does, so that is how the card is given the seeded strip —
           the injected script dies with the document, which the harness swallows as `false`. */
        await probe(`location.hash = '#/settings'; location.reload()`);
        let ready = false;
        const readyBy = Date.now() + 25000;
        while (Date.now() < readyBy && !ready) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          ready = await probe(`document.documentElement.dataset.novusReady === '1' && Boolean(document.querySelector('[data-session-card]'))`);
        }
        assert.equal(Boolean(ready), true, 'kabuk oturum kartıyla birlikte yeniden yüklenmedi');
        const flow = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const state = () => document.querySelector('[data-session-toggle]')?.getAttribute('data-state') ?? '';
          const text = () => document.querySelector('[data-session-card]')?.innerText ?? '';
          if (!await wait(() => state() === 'checked')) return { ok: false, step: 'switch', state: state() };
          const seeded = text();
          const clearEnabled = document.querySelector('[data-session-clear]')?.disabled !== true;
          document.querySelector('[data-session-clear]')?.click();
          if (!await wait(() => !text().includes('1440'))) return { ok: false, step: 'clear', seeded, now: text() };
          location.hash = '#/hub';
          return { ok: true, seeded, clearEnabled };
        })()`);
        assert.ok(flow?.ok, `oturum kartı: ${JSON.stringify(flow)}`);
        // Numbers, not words: the card has to report the saved strip, and "1440×900" and the tab
        // count are the same digits in Turkish and English.
        assert.ok(flow.seeded.includes('1440') && flow.seeded.includes('900'), `kart kayıtlı pencereyi söylemiyor: ${flow.seeded}`);
        assert.ok(/\b3\b/.test(flow.seeded), `kart kayıtlı sekme sayısını söylemiyor: ${flow.seeded}`);
        assert.equal(flow.clearEnabled, true, 'kayıtlı oturum varken temizleme pasif');
        assert.equal(store.get().session.tabs.length, 0, 'karttan temizlenen oturum duruyor');
        assert.equal(store.get().session.window, null, 'temizleme pencere hatasını bırakıyor');

        /* Switching the preference off is the destructive half: main drops what was saved, so the
           next boot cannot reopen tabs the user just said they do not want (src/main/ipc.js). */
        seed(2);
        await probe(`location.hash = '#/settings'; location.reload()`);
        let reseeded = false;
        const againBy = Date.now() + 25000;
        while (Date.now() < againBy && !reseeded) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          reseeded = await probe(`document.documentElement.dataset.novusReady === '1' && (document.querySelector('[data-session-card]')?.innerText ?? '').includes('1440')`);
        }
        assert.equal(Boolean(reseeded), true, 'yeniden yükleme kaydı karta taşımadı');
        const flipped = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const state = () => document.querySelector('[data-session-toggle]')?.getAttribute('data-state') ?? '';
          const text = () => document.querySelector('[data-session-card]')?.innerText ?? '';
          if (!await wait(() => state() === 'checked')) return { ok: false, step: 'remount', state: state() };
          const on = text();
          document.querySelector('[data-session-toggle]')?.click();
          if (!await wait(() => state() === 'unchecked')) return { ok: false, step: 'toggle', state: state() };
          const off = text();
          document.querySelector('[data-session-toggle]')?.click();
          if (!await wait(() => state() === 'checked')) return { ok: false, step: 'retoggle', state: state() };
          location.hash = '#/hub';
          return { ok: true, on, off };
        })()`);
        assert.ok(flipped?.ok, `oturum anahtarı: ${JSON.stringify(flipped)}`);
        assert.equal(store.get().session.tabs.length, 0, 'anahtar kapatılınca kayıt düşmedi');
        assert.ok(flipped.off !== flipped.on, 'anahtar kartın durumunu değiştirmedi');
        assert.equal(store.get().settings.restoreSession, true, 'anahtar geri alınırken tercih bozuldu');
      } finally {
        store.setSettings({ restoreSession: before !== false });
        store.update((data) => { data.session = beforeSession; });
      }
    });

    /* 0.9.0: the update card against a feed served from this process. Nothing external is
       contacted and no installer is launched — the flow is walked up to the confirmation gate. */
    await check('update card: check, progress, verify and the two-step install', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const payload = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(220 * 1024, 7)]);
      /* The feed has to outrank the running build, or the card is right to say "up to
         date". A fixed 0.99.0 stopped being newer the day the app reached 1.0.0. */
      const [maj, min, pat] = String(app.getVersion()).split('.').map((part) => Number(part) || 0);
      const newer = `${maj}.${min}.${pat + 1}`;
      const newerRe = new RegExp(newer.replace(/\./g, '\\.'));
      const artifact = `Novus-Setup-${newer}.exe`;
      const manifest = [
        `version: ${newer}`,
        'files:',
        `  - url: ${artifact}`,
        `    sha512: ${crypto.createHash('sha512').update(payload).digest('base64')}`,
        `    size: ${payload.length}`,
        'notes: |',
        '  selftest feed satırı',
      ].join('\n');
      /* Same bytes, same artifact, digest labelled the way GitHub labels an asset — the shape the
         shipped release feed answers with. Downloaded over http so the transfer itself hashes
         twice instead of trusting the constant. */
      const shaManifest = [
        `version: ${newer}`,
        'files:',
        `  - url: ${artifact}`,
        `    sha512: sha256:${crypto.createHash('sha256').update(payload).digest('hex')}`,
        `    size: ${payload.length}`,
        'notes: |',
        '  sha256 etiketli besleme',
      ].join('\n');
      let hits = 0;
      const server = http.createServer((req, res) => {
        hits += 1;
        if (req.url === '/latest.yml') {
          res.writeHead(200, { 'Content-Type': 'text/yaml; charset=utf-8' });
          res.end(manifest);
          return;
        }
        if (req.url === '/latest-sha256.yml') {
          res.writeHead(200, { 'Content-Type': 'text/yaml; charset=utf-8' });
          res.end(shaManifest);
          return;
        }
        if (req.url === `/${artifact}`) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(payload.length) });
          let offset = 0;
          const tick = () => {
            if (offset >= payload.length) { res.end(); return; }
            const take = Math.min(24576, payload.length - offset);
            res.write(payload.subarray(offset, offset + take));
            offset += take;
            if (offset < payload.length) setTimeout(tick, 45);
            else res.end();
          };
          tick();
          return;
        }
        res.writeHead(404);
        res.end('nope');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const feed = `http://127.0.0.1:${server.address().port}/latest.yml`;
      const previous = { ...store.get().settings };
      store.setSettings({ updateUrl: feed, updateRepo: '', updateDir: '', updateChannel: 'stable', updateArmed: false });
      try {
        const result = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          location.hash = '#/launcher';
          if (!await wait(() => document.querySelector('[data-update-card]'))) return { ok: false, step: 'mount' };
          const steps = [];
          const off = window.novus.update.onProgress((s) => steps.push(s));
          document.querySelector('[data-update-check]').click();
          if (!await wait(() => document.querySelector('[data-update-download]'), 20000)) {
            off();
            return { ok: false, step: 'available', card: document.querySelector('[data-update-card]')?.innerText ?? '' };
          }
          const badge = document.querySelector('[data-update-state]')?.innerText.trim() ?? '';
          const notes = document.querySelector('[data-update-card]')?.innerText ?? '';
          document.querySelector('[data-update-download]').click();
          const armed = await wait(() => document.querySelector('[data-update-install]'), 25000);
          await new Promise((r) => setTimeout(r, 250));
          off();
          if (!armed) return { ok: false, step: 'download', steps };
          document.querySelector('[data-update-install]').click();
          if (!await wait(() => document.querySelector('[data-update-confirm]'))) return { ok: false, step: 'confirm' };
          const blocked = document.querySelector('[data-update-run]')?.disabled !== false;
          document.querySelector('[data-update-ack]').click();
          if (!await wait(() => document.querySelector('[data-update-run]')?.disabled === false)) return { ok: false, step: 'arm' };
          const card = document.querySelector('[data-update-card]')?.innerText ?? '';
          const overflow = (() => { const el = document.querySelector('[data-update-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })();
          document.querySelector('[data-update-source]').click();
          await new Promise((r) => setTimeout(r, 300));
          const fields = ['url', 'repo', 'dir'].every((k) => document.querySelector('[data-update-' + k + ']').value !== undefined);
          const urlValue = document.querySelector('[data-update-url]')?.value ?? '';
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return { ok: true, badge, notes, card, steps, blocked, overflow, fields, urlValue };
        })()`);
        assert.ok(result?.ok, `güncelleme kartı: ${JSON.stringify(result)}`);
        assert.equal(hits >= 2, true, 'manifest ya da paket istenmedi');
        assert.ok(result.urlValue.includes('127.0.0.1'), `kaynak alanı dolu gelmedi: ${result.urlValue}`);
        assert.equal(result.blocked, true, 'onay verilmeden kurulum butonu açıktı');
        assert.ok(result.fields, 'kaynak alanlarından biri yok');
        const phases = (result.steps ?? []).map((step) => step.phase);
        assert.ok(phases.includes('start') && phases.includes('progress') && phases.includes('done'), `ilerleme olayları: ${phases.join(',')}`);
        const marks = (result.steps ?? []).filter((step) => step.phase === 'progress');
        assert.ok(marks.length >= 2, `tek bir ilerleme olayı bile yok: ${marks.length}`);
        assert.ok(marks.every((step) => step.received > 0 && step.total === payload.length), 'bayt sayacı yanlış');
        assert.ok(marks.some((step) => step.percent >= 1 && step.percent <= 99), 'yüzde hiç aralık görmedi');
        assert.ok(result.card.includes(dict['update.verified']), `doğrulama durumu kartta yok: ${result.card.slice(0, 220)}`);
        assert.ok(result.badge === dict['update.available'] || newerRe.test(result.badge), `rozet yeni sürümü söylemiyor: ${result.badge}`);
        assert.ok(newerRe.test(result.notes), 'yeni sürüm kartta görünmüyor');
        assert.ok(/selftest feed/.test(result.notes), 'sürüm notları kartta yok');
        assert.ok(result.overflow && result.overflow.sw <= result.overflow.cw + 1, `güncelleme kartı yatay taşıyor: ${JSON.stringify(result.overflow)}`);
        assert.equal(store.get().settings.updateArmed, true, 'onay anahtarı kaydedilmedi');

        /*
          1.0.0 (kurulumu kapanışta başlat), walked through the real buttons on a fresh mount of the
          card: choosing "kapanışta" changes the confirmation, running it parks the verified package
          instead of touching a live app, and the parked row can be given up again. Nothing is
          launched here — the queue is written, shown on the card, and cancelled.
        */
        const queuedFlow = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          location.hash = '#/launcher';
          if (!await wait(() => document.querySelector('[data-update-install]'))) return { ok: false, step: 'remount' };
          document.querySelector('[data-update-install]').click();
          if (!await wait(() => document.querySelector('[data-update-run]'))) return { ok: false, step: 'confirm' };
          /* A packaged build opens with “kapanışta” already selected, so the probe has to move to
             the other mode first: clicking the option that is already active would prove nothing. */
          const pick = async (want) => {
            const btn = document.querySelector('[data-update-when="' + want + '"]');
            if (!btn) return { ok: false, step: 'when-' + want };
            if (btn.getAttribute('aria-pressed') === 'true') return { ok: true };
            const before = document.querySelector('[data-update-run]')?.innerText.trim() ?? '';
            btn.click();
            if (!await wait(() => document.querySelector('[data-update-run]')?.innerText.trim() !== before)) return { ok: false, step: 'when-' + want };
            return { ok: true };
          };
          const nowStep = await pick('now');
          if (!nowStep.ok) return nowStep;
          const atOnce = document.querySelector('[data-update-run]')?.innerText.trim() ?? '';
          const offeredNow = Boolean(document.querySelector('[data-update-quit]'));
          const quitStep = await pick('quit');
          if (!quitStep.ok) return quitStep;
          const onQuit = document.querySelector('[data-update-run]')?.innerText.trim() ?? '';
          const offeredQuit = Boolean(document.querySelector('[data-update-quit]'));
          document.querySelector('[data-update-run]').click();
          if (!await wait(() => document.querySelector('[data-update-queued]'))) return { ok: false, step: 'queued' };
          const row = document.querySelector('[data-update-queued]')?.innerText ?? '';
          const badge = document.querySelector('[data-update-state]')?.innerText.trim() ?? '';
          document.querySelector('[data-update-cancel-queue]').click();
          if (!await wait(() => !document.querySelector('[data-update-queued]'))) return { ok: false, step: 'cancel' };
          location.hash = '#/hub';
          return { ok: true, atOnce, onQuit, offeredNow, offeredQuit, row, badge };
        })()`);
        assert.ok(queuedFlow?.ok, `kapanışa alma akışı: ${JSON.stringify(queuedFlow)}`);
        assert.ok(queuedFlow.atOnce && queuedFlow.onQuit !== queuedFlow.atOnce, 'kapanış modu onay düğmesini değiştirmedi');
        assert.equal(queuedFlow.offeredNow, false, 'hemen kurulum modunda kapanış düğmesi var');
        assert.equal(queuedFlow.offeredQuit, true, 'kapanış modunda “şimdi kapan” seçeneği yok');
        assert.equal(queuedFlow.badge, dict['update.queued'], 'rozet bekleyen kurulumu söylemiyor');
        assert.ok(queuedFlow.row.includes(artifact), `kuyruk kartta paketi söylemiyor: ${queuedFlow.row}`);
        assert.equal(update.pendingInstall().queued, false, 'karttan vazgeçilen kuyruk duruyor');
        assert.equal(store.get().settings.updateArmed, false, 'kuyruk sonrası onay düşmedi');

        /* The same feed with GitHub's `sha256:<hex>` label has to transfer *and* verify over the
           real socket path, which keeps a second hash running beside the sha512 the record shows. */
        store.setSettings({ updateUrl: `http://127.0.0.1:${server.address().port}/latest-sha256.yml` });
        const shaFeed = await update.check();
        assert.equal(shaFeed.available, true, `sha256 beslemesi: ${JSON.stringify(shaFeed)}`);
        assert.equal(shaFeed.artifact.algo, 'sha256', 'besleme özeti algoritmasız okundu');
        const shaPull = await update.download();
        assert.equal(shaPull.ok, true, `sha256 akış doğrulaması: ${JSON.stringify(shaPull)}`);
        assert.equal(shaPull.verified, true, 'sha256 akışı doğrulanmadı');
        assert.equal(shaPull.size, payload.length, 'sha256 akışı yarım indi');
      } finally {
        update.cancelQueue();
        server.close();
        store.setSettings({
          updateUrl: previous.updateUrl ?? '',
          updateRepo: previous.updateRepo ?? '',
          updateDir: previous.updateDir ?? '',
          updateChannel: previous.updateChannel ?? 'stable',
          updateArmed: false,
        });
        try { fs.rmSync(path.join(update.downloadsDir(), artifact), { force: true }); } catch { /* nothing landed */ }
      }
    });
  }

  /* A single uncaught exception unmounts React and leaves a blank window, which no
     element-by-element probe would notice. */
  await check('no uncaught renderer errors', () => {
    assert.deepEqual(rendererErrors, []);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`=== ${results.length - failed.length}/${results.length} passed ===\n`);
  return { passed: results.length - failed.length, failed };
}

module.exports = { runSelfTest };
