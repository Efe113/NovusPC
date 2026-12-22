'use strict';

/**
 * Repair engine (1.1.0, item 7).
 *
 * The Onar page used to be the bottom half of Performans: junk cleaning, process control, the game
 * toggles and the startup manager. This module adds the third thing that page owns — a catalogue of
 * twenty-eight Windows repairs. Four guards hold the line, in the same order as `src/main/cleaner.js`:
 *
 * 1. **id only** — the renderer sends a catalogue id. It never names an executable, a registry path or
 *    a folder; those live in the runner table below, so an edited request cannot aim the engine
 *    anywhere the catalogue does not already point.
 * 2. **confirm** — every runner needs `confirm: true`, and the rows marked `risk: high` in
 *    `src/shared/repair-catalog.json` additionally need `ack: true`, which the dialog only sets when
 *    the box "anladım" is ticked. A renderer bug can therefore never fire one by accident.
 * 3. **admin** — rows flagged `admin` refuse when the elevation check fails. Elevation is *never*
 *    raised from here: `src/main/cleaner.js` owns the app's single UAC path and nothing else asks.
 * 4. **harness** — under `--selftest` only the rows flagged `probe` (read-only, change nothing) may run
 *    at all, so a verification pass can never reset a real person's firewall.
 *
 * Every run, refusals included, leaves one compact row in `store.repairLog`. Raw command output stays
 * in the reply and never on disk: `sfc /scannow` alone can emit hundreds of kilobytes and the data
 * file is rewritten whole on every change.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const store = require('./store');
const lang = require('./lang');
const cleaner = require('./cleaner');
const CATALOG = require('../shared/repair-catalog.json');

const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const WINDOWS = process.env.SystemRoot || 'C:\\Windows';
const SYSTEM32 = path.join(WINDOWS, 'System32');
const DRIVE = (process.env.SystemDrive || 'C:').toUpperCase();

/** Long Windows operations: DISM and SFC are measured in minutes, not seconds. */
const QUICK_MS = 25000;
const SLOW_MS = 5 * 60 * 1000;
const SFC_MS = 12 * 60 * 1000;
const CHECKPOINT_MS = 2 * 60 * 1000;

/** Rows kept in the log, newest first. */
const LOG_MAX = 40;
/** Command output is shown rather than archived, so it is clipped. */
const LINE_MAX = 240;
const LINES_MAX = 14;

const byId = new Map(CATALOG.repairs.map((row) => [row.id, row]));
const GROUPS = new Map(CATALOG.groups.map((row) => [row.id, row]));
/* The JSON keeps the flags only where they are true, so a row read straight out of the catalogue may
   carry `undefined`. Typed here once, at load, because the gate compares booleans and the interface
   renders them. */
for (const row of CATALOG.repairs) {
  row.risk = ['low', 'medium', 'high'].includes(row.risk) ? row.risk : 'medium';
  row.admin = Boolean(row.admin);
  row.reboot = Boolean(row.reboot);
  row.probe = Boolean(row.probe);
}

/** Catalog copy is inline in two languages (see the `_note` field), so lookups pick one. */
function at(pair) {
  const here = lang.currentLang();
  return String((pair && (pair[here] ?? pair.tr)) ?? '');
}

/* ------------------------------------------------------------------ plumbing */

/**
 * execFile that never throws: the exit code, both streams and the timeout flag come back as data.
 * An argv array is used everywhere on purpose — no shell string is ever assembled, so nothing a
 * renderer sends can be reinterpreted as a command.
 */
function runTool(cmd, args, timeout = QUICK_MS) {
  return new Promise((resolve) => {
    const { execFile } = require('node:child_process');
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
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

const power = (script, timeout = QUICK_MS) =>
  runTool('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeout);

const ANSI = /\u001B\[[0-9;]*[A-Za-z]/g;

/** Strip control codes, drop the blank noise these tools print, keep the tail. */
function clip(...texts) {
  const lines = texts
    .join('\n')
    .replace(ANSI, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, '').trim())
    .filter(Boolean);
  return lines.slice(-LINES_MAX).map((line) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line));
}

/** PowerShell `ConvertTo-Json` answers: a single object arrives unboxed, so normalise to an array. */
function rows(text) {
  try {
    const parsed = JSON.parse(String(text || '').trim() || '[]');
    return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------- pure mappers */

/**
 * hosts file: what a person wants to know is how many names are pinned and whether anything points a
 * site at an address that is not the usual sinkhole. Exported so the self test can feed canned text.
 */
function parseHosts(text, meta = {}) {
  const body = String(text ?? '');
  const entries = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const [target, ...names] = line.split(/\s+/);
    if (!target || !names.length) continue;
    entries.push({ target: target.toLowerCase(), names });
  }
  const sinks = new Set(['0.0.0.0', '127.0.0.1', '::1']);
  const offSite = entries.filter((row) => !sinks.has(row.target) && !row.names.some((n) => /^localhost(\.|$)/i.test(n)));
  const size = Number(meta.size) || Buffer.byteLength(body);
  const findings = [
    { label: 'hosts', value: meta.file ?? path.join(SYSTEM32, 'drivers', 'etc', 'hosts'), tone: 'muted' },
    { label: at({ tr: 'Bağlı adres sayısı', en: 'Mapped names' }), value: entries.length, tone: 'muted' },
    { label: at({ tr: 'Engellenen (sinkhole) satır', en: 'Blocked (sinkhole) rows' }), value: entries.length - offSite.length, tone: 'info' },
    { label: at({ tr: 'Boyut', en: 'Size' }), value: `${size} B`, tone: size > 256 * 1024 ? 'warning' : 'muted' },
  ];
  if (offSite.length) {
    findings.push({
      label: at({ tr: 'Başka adrese yönlenen', en: 'Redirected elsewhere' }),
      value: offSite.slice(0, 6).map((row) => `${row.names[0]} → ${row.target}`).join(', '),
      tone: 'warning',
    });
  }
  if (size > 256 * 1024) {
    findings.push({ label: at({ tr: 'Uyarı', en: 'Warning' }), value: at({ tr: 'hosts alışılmadık derecede büyük', en: 'hosts is unusually large' }), tone: 'destructive' });
  }
  return { findings, entries: entries.length, blocked: entries.length - offSite.length, offSite: offSite.length, bytes: size };
}

/** PATH hygiene: which directories no longer exist. `exists` is injected, so the mapper stays pure. */
function parsePaths(raw, exists) {
  const list = String(raw ?? '').split(';').map((item) => item.trim()).filter(Boolean);
  const stale = [];
  const dupes = [];
  const seen = new Set();
  for (const item of list) {
    const key = item.toLowerCase().replace(/[\\/]+$/, '');
    if (seen.has(key)) dupes.push(item);
    seen.add(key);
    /* An unexpanded `%VARIABLE%` never resolves, and anything the OS cannot find is a dead weight
       that slows every single process start. */
    if (/%[A-Z_0-9]+%/i.test(item) || !exists(item)) stale.push(item);
  }
  const findings = [
    { label: at({ tr: 'PATH dizini', en: 'PATH entries' }), value: list.length, tone: 'muted' },
    { label: at({ tr: 'Geçersiz / silinmiş', en: 'Missing or invalid' }), value: stale.length, tone: stale.length ? 'warning' : 'success' },
    { label: at({ tr: 'Mükerrer', en: 'Duplicates' }), value: dupes.length, tone: dupes.length ? 'warning' : 'success' },
  ];
  for (const item of stale.slice(0, 8)) findings.push({ label: at({ tr: 'Eski girdi', en: 'Stale entry' }), value: item, tone: 'warning' });
  return { findings, total: list.length, stale, dupes };
}

/** Service dependency scan: a startable service waiting on a disabled one can never come up. */
function parseServices(list) {
  const byName = new Map();
  for (const row of Array.isArray(list) ? list : []) {
    if (!row?.name) continue;
    byName.set(String(row.name).toLowerCase(), {
      name: String(row.name),
      display: String(row.display || row.name),
      start: String(row.start || '').toLowerCase(),
      deps: String(row.deps || '').split(/[,\s]+/).map((dep) => dep.trim().toLowerCase()).filter(Boolean),
    });
  }
  const problems = [];
  for (const svc of byName.values()) {
    if (svc.start === 'disabled') continue;
    for (const dep of svc.deps) {
      const other = byName.get(dep);
      if (other && other.start === 'disabled') problems.push({ service: svc.display, dependency: other.display });
    }
  }
  const findings = [{ label: at({ tr: 'Denetlenen servis', en: 'Services inspected' }), value: byName.size, tone: 'muted' }];
  if (problems.length) {
    for (const row of problems.slice(0, 10)) {
      findings.push({ label: at({ tr: 'Kilitli bağımlılık', en: 'Blocked dependency' }), value: `${row.service} → ${row.dependency}`, tone: 'warning' });
    }
  } else {
    findings.push({ label: at({ tr: 'Sonuç', en: 'Result' }), value: at({ tr: 'Bağımlılık sorunu yok', en: 'No dependency problem' }), tone: 'success' });
  }
  return { findings, problems, checked: byName.size };
}

/** Scheduled tasks whose last run failed or whose target binary is gone. */
function parseTasks(list) {
  const NOT_RUN = 267009; // 0x41303: registered but never run yet — not a failure.
  const source = Array.isArray(list) ? list : [];
  const failed = [];
  const missing = [];
  for (const row of source) {
    const name = String(row?.name || '');
    if (!name) continue;
    const result = Number(row.result);
    if (Number.isFinite(result) && result !== 0 && result !== NOT_RUN) failed.push({ name, result });
    if (row.target && row.targetSeen === false) missing.push({ name, target: String(row.target) });
  }
  const findings = [
    { label: at({ tr: 'Denetlenen görev', en: 'Tasks inspected' }), value: source.length, tone: 'muted' },
    { label: at({ tr: 'Son çalışması başarısız', en: 'Last run failed' }), value: failed.length, tone: failed.length ? 'warning' : 'success' },
    { label: at({ tr: 'Hedefi silinmiş', en: 'Target missing' }), value: missing.length, tone: missing.length ? 'warning' : 'success' },
  ];
  for (const row of failed.slice(0, 8)) findings.push({ label: at({ tr: 'Görev', en: 'Task' }), value: `${row.name} (${row.result})`, tone: 'warning' });
  for (const row of missing.slice(0, 4)) findings.push({ label: at({ tr: 'Eksik hedef', en: 'Missing target' }), value: `${row.name} → ${row.target}`, tone: 'destructive' });
  return { findings, failed, missing, notRun: NOT_RUN };
}

/** Driver store: the newest package per (class, provider) stays, the older ones are candidates. */
function parseDrivers(list) {
  const source = Array.isArray(list) ? list : [];
  const newest = new Map();
  const duplicates = [];
  /* `31.0.15` is newer than `31.0.2` even though it sorts before it as text, so versions are
     compared chunk by chunk with the numeric ones kept numbers. */
  const rank = (version) => String(version).split(/[.\-_]/).map((chunk) => (/^\d+$/.test(chunk) ? Number(chunk) : chunk));
  const after = (a, b) => {
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      const left = a[i];
      const right = b[i];
      if (left === right) continue;
      if (left === undefined) return -1;
      if (right === undefined) return 1;
      if (typeof left === 'number' && typeof right === 'number') return left - right;
      return String(left).localeCompare(String(right));
    }
    return 0;
  };
  for (const raw of source) {
    const published = String(raw?.published || '');
    if (!/^oem.+\.inf$/i.test(published)) continue;
    const row = {
      published,
      class: String(raw.class || ''),
      provider: String(raw.provider || ''),
      version: String(raw.version || ''),
      date: String(raw.date || ''),
    };
    const key = `${row.class.toLowerCase()}|${row.provider.toLowerCase()}`;
    const best = newest.get(key);
    if (!best || after(rank(row.version), rank(best.version)) > 0) {
      if (best) duplicates.push(best);
      newest.set(key, row);
    } else {
      duplicates.push(row);
    }
  }
  const findings = [
    { label: at({ tr: 'Depodaki paket', en: 'Packages in store' }), value: source.length, tone: 'muted' },
    { label: at({ tr: 'Yedek (eski) paket', en: 'Redundant (older) packages' }), value: duplicates.length, tone: duplicates.length ? 'warning' : 'success' },
  ];
  for (const row of duplicates.slice(0, 8)) findings.push({ label: row.class || 'driver', value: `${row.published} · ${row.version}`, tone: 'muted' });
  return { findings, duplicates };
}

/** Exit-code contract: a timeout is its own state, 0 is done, anything else reported as partial. */
function statusFor({ timedOut, code, ok }) {
  if (timedOut) return 'timeout';
  if (ok === false) return 'failed';
  if (code === 0) return 'done';
  return 'partial';
}

/**
 * The gate table, kept apart from the runners so the self test can walk every catalogue row through
 * it without touching the machine. Returns a reason code, or null for "you may run this".
 */
function gate(row, { confirm, ack, elevated, harness } = {}) {
  if (!row) return 'unknown';
  if (confirm !== true) return 'confirm';
  if (row.risk === 'high' && ack !== true) return 'ack';
  if (harness && !row.probe) return 'harness';
  if (row.admin && !elevated) return 'admin';
  return null;
}

/* -------------------------------------------------------------------- runners */

/** Echo line every report starts with, so a person can see what actually ran. */
const echo = (cmd, args = []) => `$ ${cmd} ${args.join(' ')}`.trim();

/** Shared answer shape: succeeded on exit code 0, output clipped, missing tool reported honestly. */
function fromTool(res, label) {
  const ok = !res.timedOut && !res.missing && res.code === 0;
  const lines = res.missing ? [at({ tr: 'Komut bulunamadı', en: 'Command not found' }), label] : clip(res.stdout, res.stderr);
  return { ok, code: res.timedOut ? null : res.code, timedOut: res.timedOut, lines };
}

/** Findings rendered as text, so a report reads the same in the dialog and in the log. */
const asText = (findings) => findings.map((row) => `${row.label}: ${row.value}`);

const RUNNERS = {
  /* ---------------------------------------------------------------- network */
  'dns-cache': async () => {
    const res = await runTool('ipconfig.exe', ['/flushdns'], 20000);
    return { ...fromTool(res, echo('ipconfig', ['/flushdns'])), lines: [echo('ipconfig', ['/flushdns']), ...clip(res.stdout, res.stderr)] };
  },
  'dns-client': async () => {
    const res = await power('Restart-Service -Name Dnscache -Force; (Get-Service Dnscache).Status', 30000);
    return { ...fromTool(res, 'Restart-Service Dnscache'), lines: [echo('powershell', ['-Command', 'Restart-Service Dnscache -Force']), ...clip(res.stdout, res.stderr)] };
  },
  'winsock-reset': async () => {
    const res = await runTool('netsh.exe', ['winsock', 'reset'], 60000);
    return { ...fromTool(res, echo('netsh', ['winsock', 'reset'])), reboot: true, lines: [echo('netsh', ['winsock', 'reset']), ...clip(res.stdout, res.stderr)] };
  },
  'proxy-reset': async () => {
    const res = await runTool('netsh.exe', ['winhttp', 'reset', 'proxy'], 20000);
    const ie = await power('try { Remove-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" -Name ProxyServer,ProxyEnable,AutoConfigURL -ErrorAction SilentlyContinue; "ok" } catch { $_.Exception.Message }');
    const lines = [echo('netsh', ['winhttp', 'reset', 'proxy']), ...clip(res.stdout, res.stderr)];
    if (String(ie.stdout).trim() === 'ok') lines.push(at({ tr: 'Kullanıcı vekil kayıtları silindi', en: 'User proxy registry values removed' }));
    return { ...fromTool(res, 'netsh winhttp reset proxy'), lines };
  },
  'hosts-check': async () => {
    const file = path.join(SYSTEM32, 'drivers', 'etc', 'hosts');
    let text = '';
    let size = 0;
    try {
      text = await fsp.readFile(file, 'utf8');
      size = (await fsp.stat(file)).size;
    } catch {
      return { ok: false, code: null, lines: [at({ tr: 'hosts okunamadı', en: 'hosts could not be read' }), file] };
    }
    const info = parseHosts(text, { file, size });
    return { ok: true, code: 0, changed: false, findings: info.findings, counts: { entries: info.entries, blocked: info.blocked, redirected: info.offSite }, lines: [`$ ${file}`, ...asText(info.findings)] };
  },

  /* ---------------------------------------------------------- Windows Update */
  'wu-cache': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      'foreach ($s in @("wuauserv","bits")) { Stop-Service $s -Force | Out-Null }',
      '$dir = Join-Path $env:SystemRoot "SoftwareDistribution\\Download"',
      '$stamp = Get-Date -Format "yyyyMMdd-HHmmss"',
      '$size = 0; if (Test-Path $dir) { $size = (Get-ChildItem $dir -Recurse -File | Measure-Object Length -Sum).Sum }',
      'if (Test-Path $dir) { Rename-Item $dir ("Download.old-" + $stamp) }',
      'New-Item -ItemType Directory -Path $dir | Out-Null',
      'foreach ($s in @("bits","wuauserv")) { Start-Service $s | Out-Null }',
      '"FREED $size"',
    ].join('\n');
    const res = await power(script, 90000);
    return {
      ...fromTool(res, 'SoftwareDistribution\\Download'),
      freed: Number(/FREED (\d+)/.exec(res.stdout)?.[1]) || 0,
      lines: [at({ tr: 'İndirme önbelleği yeniden yaratıldı', en: 'Download cache recreated' }), ...clip(res.stdout, res.stderr)],
    };
  },
  'wu-components': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      '$services = @("wuauserv","bits","cryptsvc","appidsvc","msiserver")',
      'foreach ($s in $services) { Stop-Service $s -Force | Out-Null }',
      '$stamp = Get-Date -Format "yyyyMMdd-HHmmss"',
      '$pairs = @(@("SoftwareDistribution","wudist"), @("catroot2","wucat"))',
      'foreach ($pair in $pairs) {',
      '  $p = Join-Path $env:SystemRoot $pair[0]',
      '  if (Test-Path $p) { try { Rename-Item $p ($pair[1] + ".old-" + $stamp) } catch {} }',
      '}',
      'foreach ($s in @("bits","cryptsvc","appidsvc","wuauserv")) { Start-Service $s | Out-Null }',
      'regsvr32.exe /s atl.dll | Out-Null; regsvr32.exe /s urlmon.dll | Out-Null; regsvr32.exe /s mshtml.dll | Out-Null',
      'netsh winsock reset | Out-Null',
      '"DONE"',
    ].join('\n');
    const res = await power(script, SLOW_MS);
    return {
      ...fromTool(res, 'update component reset'),
      reboot: true,
      lines: [echo('powershell', ['-Command', 'reset wuauserv/bits/cryptsvc + catroot2 + SoftwareDistribution']), ...clip(res.stdout, res.stderr)],
    };
  },
  'bits-clean': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      '$all = @(Get-BitsTransfer)',
      '$n = 0',
      'foreach ($j in $all) {',
      '  try { if ($j.JobState -eq "Transferred") { Complete-BitsTransfer -BitsJob $j } else { Remove-BitsTransfer -BitsJob $j }; $n++ } catch {}',
      '}',
      '"COUNT $($all.Count) CLEARED $n"',
    ].join('\n');
    const res = await power(script, 60000);
    const found = Number(/COUNT (\d+)/.exec(res.stdout)?.[1]) || 0;
    const cleared = Number(/CLEARED (\d+)/.exec(res.stdout)?.[1]) || 0;
    return {
      ...fromTool(res, 'Get-BitsTransfer'),
      changed: cleared > 0,
      counts: { jobs: found, cleared },
      lines: [
        `${at({ tr: 'BITS işi', en: 'BITS jobs' })}: ${found}`,
        `${at({ tr: 'Temizlenen', en: 'Cleared' })}: ${cleared}`,
        ...clip(res.stderr),
      ],
    };
  },

  /* ----------------------------------------------------------- system files */
  'dotnet-repair': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      '$out = @()',
      'foreach ($f in @("NetFX3","NetFX4-AdvancedServices")) {',
      '  $r = Enable-WindowsOptionalFeature -Online -FeatureName $f -All -NoRestart 2>&1',
      '  $out += "$f=$($r.RestartNeeded)"',
      '}',
      '$out -join " "',
    ].join('\n');
    const res = await power(script, SLOW_MS);
    return {
      ...fromTool(res, 'Enable-WindowsOptionalFeature NetFX3'),
      reboot: true,
      lines: [echo('powershell', ['-Command', 'Enable-WindowsOptionalFeature -Online -FeatureName NetFX3 …']), ...clip(res.stdout, res.stderr)],
    };
  },
  'sfc-scan': async () => {
    const res = await runTool('sfc.exe', ['/scannow'], SFC_MS);
    return { ...fromTool(res, 'sfc /scannow'), lines: [echo('sfc', ['/scannow']), ...clip(res.stdout, res.stderr)] };
  },
  'file-integrity': async () => {
    const res = await runTool('sfc.exe', ['/verifyonly'], SFC_MS);
    const text = `${res.stdout}\n${res.stderr}`;
    const broken = /find repairs|could not fix|corrupt|onarılm|bozuk/i.test(text);
    const findings = [{
      label: at({ tr: 'Bütünlük', en: 'Integrity' }),
      value: broken ? at({ tr: 'Bozuk kayıt bulundu', en: 'Damage reported' }) : at({ tr: 'Bozuk kayıt yok', en: 'No damage reported' }),
      tone: broken ? 'warning' : 'success',
    }];
    return { ...fromTool(res, 'sfc /verifyonly'), changed: false, findings, lines: [echo('sfc', ['/verifyonly']), ...asText(findings), ...clip(res.stdout, res.stderr)] };
  },
  'dism-restore': async () => {
    const res = await runTool('dism.exe', ['/Online', '/Cleanup-Image', '/RestoreHealth'], SFC_MS);
    return { ...fromTool(res, 'dism RestoreHealth'), reboot: true, lines: [echo('dism', ['/Online', '/Cleanup-Image', '/RestoreHealth']), ...clip(res.stdout, res.stderr)] };
  },
  'component-store': async () => {
    const res = await runTool('dism.exe', ['/Online', '/Cleanup-Image', '/StartComponentCleanup', '/ResetBase'], SFC_MS);
    return { ...fromTool(res, 'dism StartComponentCleanup'), lines: [echo('dism', ['/Online', '/Cleanup-Image', '/StartComponentCleanup', '/ResetBase']), ...clip(res.stdout, res.stderr)] };
  },

  /* ------------------------------------------------------ services & tasks */
  'service-deps': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
      "$rows=@(Get-CimInstance Win32_Service | ForEach-Object { [pscustomobject]@{ name=[string]$_.Name; display=[string]$_.DisplayName; start=[string]$_.StartMode; deps=($_.DependServices -join ',') } })",
      'ConvertTo-Json -InputObject $rows -Compress',
    ].join('\n');
    const res = await power(script, 40000);
    const info = parseServices(rows(res.stdout));
    return { ok: true, code: 0, changed: false, findings: info.findings, counts: { problems: info.problems.length }, lines: [echo('powershell', ['-Command', 'Get-CimInstance Win32_Service']), ...asText(info.findings)] };
  },
  'service-startup': async () => {
    /* Windows PowerShell 5.1 has no `Set-Service -StartupType`, so the start type goes through
       `sc.exe config` — one argv array per service, never a shell string. */
    const critical = ['wuauserv', 'bits', 'cryptsvc', 'Dnscache', 'EventLog', 'Schedule', 'Themes', 'Winmgmt', 'mpssvc', 'Spooler'];
    const probe = await power([
      "$ErrorActionPreference='SilentlyContinue'",
      `$names = @(${critical.map((name) => `'${name}'`).join(',')})`,
      '$out = foreach ($n in $names) {',
      '  $c = Get-CimInstance -ClassName Win32_Service -Filter "Name=\'$n\'"',
      '  if ($c -and $c.StartMode -eq "Disabled") { $c.Name }',
      '}',
      '$out -join ","',
    ].join('\n'), 40000);
    const disabled = String(probe.stdout || '').trim().split(',').filter(Boolean);
    const touched = [];
    for (const name of disabled) {
      const res = await runTool('sc.exe', ['config', name, 'start=', 'auto'], 20000);
      if (!res.timedOut && res.code === 0) touched.push(name);
    }
    const findings = [{
      label: at({ tr: 'Devre dışı kritik servis', en: 'Disabled critical services' }),
      value: disabled.length ? disabled.join(', ') : at({ tr: 'yok', en: 'none' }),
      tone: disabled.length ? 'warning' : 'success',
    }];
    return {
      ok: !probe.timedOut,
      code: probe.code,
      changed: touched.length > 0,
      reboot: touched.length > 0,
      findings,
      counts: { found: disabled.length, touched: touched.length },
      lines: [
        echo('powershell', ['-Command', 'Get-CimInstance Win32_Service (disabled core services)']),
        ...asText(findings),
        touched.length ? `${at({ tr: 'Otomatik\'e çekilen', en: 'Moved to Automatic' })}: ${touched.join(', ')}` : at({ tr: 'Değiştirilen servis yok', en: 'No service was changed' }),
      ],
    };
  },
  'task-health': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
      "$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\\Microsoft\\*' } | Select-Object -First 80)",
      '$out = foreach ($t in $tasks) {',
      '  $i = $null; try { $i = $t | Get-ScheduledTaskInfo } catch {}',
      '  $exe = ($t.Actions | Where-Object { $_.Execute } | Select-Object -First 1).Execute',
      '  $seen = $true',
      '  if ($exe) { $p = [string]$exe; if ($p -notmatch \'[\\\\/]\') { $p = Join-Path $env:SystemRoot ("System32\\" + $p) }; $seen = Test-Path -LiteralPath $p }',
      '  [pscustomobject]@{ name = ($t.TaskPath + $t.TaskName); state = [string]$t.State; result = [int64]$i.LastTaskResult; target = [string]$exe; targetSeen = $seen }',
      '}',
      'ConvertTo-Json -InputObject @($out) -Compress',
    ].join('\n');
    const res = await power(script, 60000);
    const list = rows(res.stdout);
    const info = parseTasks(list);
    return { ok: true, code: 0, changed: false, findings: info.findings, counts: { tasks: list.length, failed: info.failed.length, missing: info.missing.length }, lines: [echo('powershell', ['-Command', 'Get-ScheduledTask (non-Microsoft)']), ...asText(info.findings)] };
  },

  /* ------------------------------------------------------------------ disk */
  'chkdsk-scan': async () => {
    const res = await runTool('chkdsk.exe', [`${DRIVE}\\`, '/scan'], SLOW_MS);
    return { ...fromTool(res, 'chkdsk /scan'), changed: false, lines: [echo('chkdsk', [`${DRIVE}\\`, '/scan']), ...clip(res.stdout, res.stderr)] };
  },
  'disk-space-report': async () => {
    const { listDrives } = require('./disk');
    const drives = await listDrives();
    const GB = 1024 ** 3;
    const findings = drives.map((drive) => ({
      label: `${drive.letter}${drive.label ? ` ${drive.label}` : ''}`,
      value: `${Math.round(drive.used / GB)} / ${Math.round(drive.total / GB)} GB (%${drive.percent})`,
      tone: drive.percent >= 95 ? 'destructive' : drive.percent >= 85 ? 'warning' : 'muted',
    }));
    if (!findings.length) {
      findings.push({ label: at({ tr: 'Sabit sürücü', en: 'Fixed drives' }), value: at({ tr: 'algılanamadı', en: 'none detected' }), tone: 'muted' });
    }
    return { ok: true, code: 0, changed: false, findings, lines: asText(findings) };
  },
  'driver-store': async () => {
    const res = await runTool('pnputil.exe', ['/enum-drivers'], QUICK_MS);
    const text = `${res.stdout}\n${res.stderr}`;
    /* pnputil prints one block per package, separated by blank lines, in the Windows language. */
    const pick = (labels, block) => new RegExp(`(?:${labels})[^\\r\\n]*[:\\u200f]?\\s*(.+)`, 'i').exec(block)?.[1]?.trim() ?? '';
    const list = text
      .split(/\r?\n{2,}/)
      .filter((block) => /Published Name|İlk Ad|Yayınlanan Ad/i.test(block))
      .map((block) => ({
        published: pick('Published Name|İlk Ad|Yayınlanan Ad', block),
        class: pick('Class Name|Sınıf Adı|Sınıf', block),
        provider: pick('Provider Name|Sağlayıcı Adı|Sağlayıcı', block),
        version: pick('Driver Version|Sürücü Sürümü|Sürüm', block),
        date: pick('Driver Date|Sürücü Tarihi', block),
      }))
      .filter((row) => /^oem.+\.inf$/i.test(row.published));
    const info = parseDrivers(list);
    const removed = [];
    for (const row of info.duplicates.slice(0, 20)) {
      const del = await runTool('pnputil.exe', ['/delete-driver', row.published], 20000);
      if (!del.timedOut && del.code === 0) removed.push(row.published);
    }
    return {
      ...fromTool(res, 'pnputil /enum-drivers'),
      changed: removed.length > 0,
      counts: { packages: list.length, removed: removed.length },
      findings: info.findings,
      lines: [echo('pnputil', ['/enum-drivers']), ...asText(info.findings), removed.length ? `${at({ tr: 'Silinen', en: 'Removed' })}: ${removed.join(', ')}` : at({ tr: 'Sürücü silinmedi', en: 'No driver was removed' })],
    };
  },

  /* ---------------------------------------------------------------- caches */
  'prefetch-clean': prune([{ root: path.join(WINDOWS, 'Prefetch'), pattern: /\.pf$/i }]),
  'temp-clean': prune([{ root: os.tmpdir(), deep: true }, { root: path.join(WINDOWS, 'Temp'), deep: true }]),
  'thumbnail-cache': prune([{ root: path.join(LOCAL, 'Microsoft', 'Windows', 'Explorer'), pattern: /^thumbcache_.*\.db$/i }], { restartShell: true }),
  'font-cache': prune([{ root: path.join(WINDOWS, 'ServiceProfiles', 'LocalService', 'AppData', 'Local', 'FontCache'), pattern: /\.dat$/i, deep: true }], { then: 'Restart-Service FontCache -Force -ErrorAction SilentlyContinue' }),
  'profile-cache': prune([
    { root: LOCAL, pattern: /^IconCache\.db$/i },
    { root: path.join(LOCAL, 'Microsoft', 'Windows', 'Explorer'), pattern: /^explorer_.*\.db$/i },
    { root: path.join(LOCAL, 'Microsoft', 'Windows', 'Caches'), pattern: /\.db$/i },
  ], { restartShell: true }),
  'search-index': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      'Stop-Service WSearch -Force | Out-Null',
      '$edb = Join-Path $env:ProgramData "Microsoft\\Search\\Data\\Applications\\Windows\\Windows.edb"',
      '$size = 0; if (Test-Path -LiteralPath $edb) { $size = (Get-Item -LiteralPath $edb).Length; Remove-Item -LiteralPath $edb -Force -ErrorAction SilentlyContinue }',
      'Start-Service WSearch | Out-Null',
      '"FREED $size"',
    ].join('\n');
    const res = await power(script, 2 * 60 * 1000);
    const freed = Number(/FREED (\d+)/.exec(res.stdout)?.[1]) || 0;
    return {
      ...fromTool(res, 'WSearch index reset'),
      freed,
      changed: freed > 0,
      lines: [echo('powershell', ['-Command', 'Stop-Service WSearch; Remove-Item Windows.edb; Start-Service WSearch']), ...clip(res.stdout, res.stderr), at({ tr: 'İndeks arka planda yeniden kurulur.', en: 'The index is rebuilt in the background.' })],
    };
  },
  'recycle-force': async () => {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      'Clear-RecycleBin -Force | Out-Null',
      '$freed = [int64]0',
      "$roots = Get-PSDrive -PSProvider FileSystem | ForEach-Object { Join-Path $_.Root '$Recycle.Bin' }",
      'foreach ($root in $roots) {',
      '  if (-not (Test-Path -LiteralPath $root)) { continue }',
      '  foreach ($dir in Get-ChildItem -LiteralPath $root -Force -Directory) {',
      '    $size = (Get-ChildItem -LiteralPath $dir.FullName -Recurse -Force -File | Measure-Object Length -Sum).Sum',
      '    Remove-Item -LiteralPath $dir.FullName -Recurse -Force',
      '    $freed += [int64]$size',
      '  }',
      '}',
      '"FREED $freed"',
    ].join('\n');
    const res = await power(script, 3 * 60 * 1000);
    return {
      ...fromTool(res, 'Clear-RecycleBin'),
      freed: Number(/FREED (\d+)/.exec(res.stdout)?.[1]) || 0,
      lines: [at({ tr: 'Geri Dönüş Kutusu kökleri silindi', en: 'Recycle Bin roots deleted' }), ...clip(res.stdout, res.stderr)],
    };
  },
  'firewall-reset': async () => {
    const res = await runTool('netsh.exe', ['advfirewall', 'reset'], 60000);
    return {
      ...fromTool(res, 'netsh advfirewall reset'),
      lines: [echo('netsh', ['advfirewall', 'reset']), ...clip(res.stdout, res.stderr), at({ tr: 'Üçüncü taraf programların açtığı tüm istisnalar silindi.', en: 'Every exception another program added is gone.' })],
    };
  },
  'env-var-clean': inspectPaths,
};

/**
 * `files` kind. The root table lives in code, never in the request, and every folder goes through the
 * same sanity guards `cleaner.js` applies (`rootIsSane` refuses drive roots, the profile and Novus' own
 * data directory; `inside` stops a junction from leading the walk out of the root).
 */
function prune(roots, { then, restartShell } = {}) {
  return async () => {
    const totals = { bytes: 0, deleted: 0, skipped: 0, denied: 0 };
    const lines = [];
    for (const spec of roots) {
      const reason = cleaner.rootIsSane(spec.root);
      if (reason) {
        lines.push(`${spec.root}: ${reason}`);
        continue;
      }
      const sub = await pruneRoot(spec.root, spec);
      for (const key of Object.keys(totals)) totals[key] += sub[key];
      lines.push(`${path.basename(spec.root)}: ${sub.deleted} ${at({ tr: 'dosya', en: 'files' })} · ${Math.round(sub.bytes / 1024)} KB`);
    }
    if (totals.deleted && restartShell) {
      await power('Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue; Start-Process explorer', 15000);
      lines.push(at({ tr: 'Explorer yeniden başlatıldı', en: 'Explorer was restarted' }));
    }
    if (then && totals.deleted) await power(then, 20000);
    return {
      ok: true,
      code: 0,
      changed: totals.deleted > 0,
      freed: totals.bytes,
      counts: totals,
      lines: totals.deleted ? lines : [...lines, at({ tr: 'Silinecek bir şey yoktu', en: 'Nothing there to delete' })],
    };
  };
}

/** One folder, one pattern. Locked or unreadable entries are skipped, never thrown. */
async function pruneRoot(root, { pattern, deep } = {}) {
  const out = { bytes: 0, deleted: 0, skipped: 0, denied: 0 };
  let entries = [];
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    /* A reparse point would take the delete outside the root; leave it, count it. */
    if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) {
      out.skipped += 1;
      continue;
    }
    if (entry.isDirectory()) {
      if (!deep) continue;
      let real = full;
      try {
        real = await fsp.realpath(full);
      } catch {
        out.denied += 1;
        continue;
      }
      if (!cleaner.inside(root, real)) {
        out.skipped += 1;
        continue;
      }
      const sub = await pruneRoot(full, { pattern, deep });
      for (const key of Object.keys(out)) out[key] += sub[key];
      try {
        await fsp.rmdir(full);
      } catch { /* still holding a locked file: left behind, and reported as skipped below */ }
      continue;
    }
    if (pattern && !pattern.test(entry.name)) continue;
    let size = 0;
    try {
      size = (await fsp.stat(full)).size;
    } catch {
      out.denied += 1;
    }
    try {
      await fsp.rm(full, { force: true });
      out.bytes += size;
      out.deleted += 1;
    } catch (err) {
      if (['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(err?.code)) out.skipped += 1;
      else out.denied += 1;
    }
  }
  return out;
}

/** PATH inspection reads three sources: this process, the user hive and the machine hive. */
async function inspectPaths() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$u = [Environment]::GetEnvironmentVariable("Path", "User")',
    '$m = [Environment]::GetEnvironmentVariable("Path", "Machine")',
    'ConvertTo-Json -InputObject ([pscustomobject]@{ user = [string]$u; machine = [string]$m; live = [string]$env:Path }) -Compress',
  ].join('\n');
  const res = await power(script, 20000);
  const doc = rows(res.stdout)[0] ?? {};
  const exists = (dir) => {
    try {
      return fs.existsSync(dir);
    } catch {
      return true;
    }
  };
  const scopes = [
    ['PATH', doc.live || process.env.PATH || ''],
    ['HKCU\\Environment', doc.user || ''],
    ['HKLM\\...\\Environment', doc.machine || ''],
  ];
  const findings = [];
  let stale = 0;
  for (const [label, raw] of scopes) {
    const info = parsePaths(raw, exists);
    stale += info.stale.length;
    findings.push({
      label,
      value: `${info.total} ${at({ tr: 'girdi', en: 'entries' })} · ${info.stale.length} ${at({ tr: 'geçersiz', en: 'invalid' })} · ${info.dupes.length} ${at({ tr: 'mükerrer', en: 'duplicates' })}`,
      tone: info.stale.length || info.dupes.length ? 'warning' : 'success',
    });
    for (const item of info.stale.slice(0, 5)) findings.push({ label: '–', value: item, tone: 'warning' });
  }
  return {
    ok: true,
    code: 0,
    changed: false,
    findings,
    counts: { stale },
    lines: [`$ PATH (${DRIVE})`, ...asText(findings), at({ tr: 'Değişiklik yapılmadı, yalnızca raporlandı.', en: 'Nothing was changed, only reported.' })],
  };
}

/* ------------------------------------------------------------ restore point */

/**
 * System Restore checkpoint (1.2.0): offered before the four high-risk rows. Windows only keeps a
 * checkpoint when System Protection is on and the caller is elevated, so every outcome — created,
 * skipped for lack of rights, refused by the harness, failed — comes back as data instead of a throw.
 * The description is forced to plain ASCII because `Checkpoint-Computer` writes it into the System
 * event log, where a Turkish title from the console code page would read as mojibake.
 */
function checkpointDescription(title = '') {
  const clean = String(title ?? '')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]+/g, ' ')
    .replace(/['"]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return clean ? `Novus repair checkpoint - ${clean}` : 'Novus repair checkpoint';
}

/** One PowerShell command that never throws into node: the catch branch prints a marker instead. */
function checkpointScript(description) {
  const text = String(description ?? checkpointDescription()).replace(/'/g, "''");
  return [
    "$ErrorActionPreference='Stop'",
    'try {',
    `  Checkpoint-Computer -Description '${text}' -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop`,
    "  'CHECKPOINT OK'",
    '} catch {',
    "  'CHECKPOINT ERROR ' + $_.Exception.Message",
    '}',
  ].join('\n');
}

async function checkpoint({ title } = {}) {
  const description = checkpointDescription(title);
  if (process.argv.includes('--selftest')) return { ok: false, reason: 'harness', description };
  if (!(await cleaner.isAdmin())) {
    return { ok: false, reason: 'admin', description, error: at({ tr: 'Yönetici yetkisi yok.', en: 'Administrator rights are missing.' }) };
  }
  const res = await power(checkpointScript(description), CHECKPOINT_MS);
  const errLine = /CHECKPOINT ERROR (.+)/.exec(res.stdout)?.[1]?.trim() ?? '';
  const tool = fromTool(res, 'Checkpoint-Computer');
  const ok = tool.ok && !errLine && /CHECKPOINT OK/.test(res.stdout);
  return {
    ok,
    reason: ok ? null : 'failed',
    description,
    at: Date.now(),
    code: res.timedOut ? null : res.code,
    error: ok ? '' : String(errLine || tool.lines[tool.lines.length - 1] || at({ tr: 'Geri yükleme noktası oluşturulamadı.', en: 'The restore point could not be created.' })).slice(0, 200),
  };
}

/* -------------------------------------------------------------------- public */

const REASONS = () => ({
  unknown: lang.t('rp.refused.unknown') ?? 'Tanınmayan onarım.',
  confirm: lang.t('rp.refused.confirm') ?? 'Onay olmadan hiçbir onarım çalıştırılmaz.',
  ack: lang.t('rp.refused.ack') ?? 'Bu işlem riskli; önce "anladım" kutusunu işaretle.',
  admin: lang.t('rp.refused.admin') ?? 'Bu onarım yönetici yetkisi ister; Novus yönetici olarak çalışmıyor.',
  harness: lang.t('rp.refused.harness') ?? 'Deneme modunda yalnızca salt okunur onarımlar çalışır.',
});

/**
 * Catalogue in the interface language, with the live blocking reason and the last run attached.
 * Async because the admin flag comes from the same elevation probe `cleaner.js` caches.
 */
async function list() {
  const elevated = await cleaner.isAdmin();
  const log = store.get().repairLog ?? [];
  const harness = process.argv.includes('--selftest');
  return {
    groups: CATALOG.groups.map((group) => ({ id: group.id, label: at(group) })),
    repairs: CATALOG.repairs.map((row) => ({
      id: row.id,
      group: row.g,
      groupLabel: at(GROUPS.get(row.g) ?? {}),
      risk: row.risk,
      admin: Boolean(row.admin),
      reboot: Boolean(row.reboot),
      kind: row.kind,
      probe: Boolean(row.probe),
      title: at(row),
      desc: at(row.desc),
      undo: at(row.undo),
      blocked: row.admin && !elevated ? 'admin' : '',
      last: log.find((entry) => entry.id === row.id) ?? null,
    })),
    elevated,
    harness,
    total: CATALOG.repairs.length,
  };
}

/** One log row: the outcome, never the raw transcript. */
function summarise(id, out, started) {
  const row = byId.get(id);
  return {
    id,
    title: row ? at(row) : String(id),
    at: Date.now(),
    status: out.status,
    ok: out.status === 'done',
    exitCode: out.code ?? null,
    durationMs: Date.now() - started,
    freed: Number(out.freed) || 0,
    findings: (out.findings ?? []).slice(0, 24),
    lines: (out.lines ?? []).slice(0, LINES_MAX),
    counts: out.counts ?? null,
    reason: out.reason ?? null,
    risk: row?.risk ?? 'medium',
    reboot: Boolean(out.reboot ?? row?.reboot),
    checkpoint: out.checkpoint ?? null,
  };
}

function pushLog(entry) {
  store.update((data) => {
    data.repairLog = [entry, ...(data.repairLog ?? [])].slice(0, LOG_MAX);
  });
  return entry;
}

/**
 * Run one repair. `confirm` is always mandatory, `ack` additionally so for the high-risk rows, and
 * the outcome — refusals included — always lands in the log together with a fresh catalogue.
 */
async function run({ id, confirm, ack, checkpoint: wantCheckpoint } = {}) {
  const key = String(id ?? '');
  const row = byId.get(key);
  const started = Date.now();
  const reasons = REASONS();
  const elevated = await cleaner.isAdmin();
  const refused = gate(row, { confirm, ack, elevated, harness: process.argv.includes('--selftest') });
  if (refused) {
    const entry = pushLog(summarise(key, { status: 'refused', code: null, reason: refused, lines: [reasons[refused]] }, started));
    return { error: reasons[refused], reason: refused, report: entry, catalogue: await list() };
  }

  /* 1.2.0: a high-risk row may ask for a restore point first. Best effort — a refused checkpoint
     (no rights, System Protection off) is recorded in the report, never a reason to skip the gate. */
  let point = null;
  if (row.risk === 'high' && wantCheckpoint === true) {
    try {
      const res = await checkpoint({ title: at(row) });
      point = { ok: Boolean(res.ok), reason: res.reason ?? null, at: res.at ?? Date.now(), description: res.description ?? '', error: res.error ?? '' };
    } catch (err) {
      point = { ok: false, reason: 'failed', at: Date.now(), description: checkpointDescription(at(row)), error: String(err?.message ?? err).slice(0, 200) };
    }
  }

  let out;
  try {
    out = await RUNNERS[key]();
  } catch (err) {
    out = { ok: false, code: null, lines: [String(err?.message ?? err)] };
  }
  if (point) out.checkpoint = point;
  out.status = out.status ?? statusFor(out);
  const entry = pushLog(summarise(key, out, started));
  return { ok: entry.ok, reason: null, report: entry, catalogue: await list() };
}

/** Every low-risk, non-elevated repair in catalogue order. The "toplu çalıştır" button. */
async function runSafe({ confirm } = {}) {
  if (confirm !== true) return { error: REASONS().confirm };
  const harness = process.argv.includes('--selftest');
  const wanted = CATALOG.repairs.filter((row) => row.risk === 'low' && !row.admin && (harness ? row.probe : true));
  const reports = [];
  for (const row of wanted) {
    const res = await run({ id: row.id, confirm: true, ack: true });
    if (res.report) reports.push(res.report);
  }
  return { ok: true, reports, done: reports.filter((entry) => entry.ok).length, total: wanted.length, catalogue: await list() };
}

async function history() {
  return { log: store.get().repairLog ?? [], catalogue: await list() };
}

async function clearHistory() {
  store.update((data) => {
    data.repairLog = [];
  });
  return { ok: true, log: [], catalogue: await list() };
}

/** Counts the self test and the page both need: how many rows, groups and probes exist. */
function stats() {
  return {
    total: CATALOG.repairs.length,
    groups: CATALOG.groups.length,
    probes: CATALOG.repairs.filter((row) => row.probe).length,
    admin: CATALOG.repairs.filter((row) => row.admin).length,
    high: CATALOG.repairs.filter((row) => row.risk === 'high').length,
  };
}

module.exports = {
  list,
  run,
  runSafe,
  history,
  clearHistory,
  stats,
  gate,
  statusFor,
  summarise,
  checkpoint,
  checkpointDescription,
  checkpointScript,
  parseHosts,
  parsePaths,
  parseServices,
  parseTasks,
  parseDrivers,
  CATALOG,
  RUNNERS,
};
