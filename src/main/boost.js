'use strict';

/**
 * Read-only PC diagnostics: live system numbers and the game-boost readout.
 * Startup management lives in startup.js and process control in procs.js; the junk
 * knowledge (what can be cleaned, how big it is, and the actual delete) lives in
 * `cleaner.js` — it is re-exported here so the existing `boost:junk` endpoint keeps
 * working while the destructive half stays behind its own guards.
 *
 * 1.1.0 (item 7): Performans became a pure information panel, so this module also answers the
 * `boost:panel` request that assembles CPU / RAM / disk / network / GPU in one round trip. Nothing
 * here changes anything: every command below is a query.
 */

const os = require('node:os');
const { execFile } = require('node:child_process');
const { queryTree } = require('./win/registry');
const { scanJunk } = require('./cleaner');

function run(cmd, args, timeout = 12000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout) => {
      resolve({ text: (stdout || '').trim(), failed: Boolean(err) });
    });
  });
}

/**
 * CPU load from two tick snapshots. `os.loadavg()` is a constant zero on Windows, so the only
 * honest number comes from the idle/total delta across a short interval.
 */
function cpuUsage(sampleMs = 350) {
  const snap = () => os.cpus().reduce((acc, core) => {
    const t = core.times || {};
    return {
      idle: acc.idle + (t.idle ?? 0),
      total: acc.total + Object.values(t).reduce((sum, n) => sum + (Number(n) || 0), 0),
    };
  }, { idle: 0, total: 0 });
  const before = snap();
  return new Promise((resolve) => {
    setTimeout(() => {
      const after = snap();
      const span = after.total - before.total;
      if (span <= 0) return resolve(null);
      resolve(Math.max(0, Math.min(100, Math.round(100 - ((after.idle - before.idle) / span) * 100))));
    }, sampleMs).unref?.();
  });
}

async function systemStats() {
  const power = await run('powercfg.exe', ['/getactivescheme']);
  const total = os.totalmem();
  const free = os.freemem();
  // powercfg prints: "Power Scheme GUID: 31133c57-…  (Nihai Performans)"
  const planName = /\((.+)\)\s*$/.exec(power.text.replace(/\r/g, '').split('\n')[0] ?? '');

  return {
    memory: {
      total,
      free,
      used: total - free,
      percent: Math.round(((total - free) / total) * 100),
    },
    cpu: { cores: os.cpus().length, model: os.cpus()[0]?.model?.trim() ?? '', speed: os.cpus()[0]?.speed ?? 0, load: os.loadavg(), percent: await cpuUsage() },
    hostname: os.hostname(),
    arch: os.arch(),
    release: os.release(),
    uptimeSeconds: Math.round(os.uptime()),
    platform: `${os.type()} ${os.release()} ${os.arch()}`,
    powerPlan: planName ? planName[1].trim() : power.text.split('\n').pop() || 'okunamadı',
    takenAt: Date.now(),
  };
}

/**
 * Network situation for the information panel: one `Get-NetIPConfiguration` query gives the active
 * adapters, their addresses, the gateway and the DNS servers. If the cmdlet is unavailable the answer
 * degrades to `os.networkInterfaces()`, which never needs a subprocess.
 */
async function networkInfo() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$rows = @(Get-NetIPConfiguration | Where-Object { $_.IPv4Address } | ForEach-Object {',
    '  [pscustomobject]@{',
    '    name = [string]$_.InterfaceAlias,',
    '    ipv4 = (($_.IPv4Address | ForEach-Object { $_.IPv4Address }) -join ","),',
    '    gateway = (($_.IPv4DefaultGateway | ForEach-Object { $_.NextHop }) -join ","),',
    '    dns = (($_.DNSServer | ForEach-Object { $_.NameServer }) -join ","),',
    '    state = [string]$_.NetProfile.IPv4Connectivity',
    '  } })',
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 15000);
  let parsed = [];
  try {
    const doc = JSON.parse(res.text || '[]');
    parsed = (Array.isArray(doc) ? doc : [doc]).filter((row) => row?.name);
  } catch {
    parsed = [];
  }
  if (!parsed.length) {
    parsed = Object.entries(os.networkInterfaces())
      .filter(([name, list]) => (list ?? []).some((entry) => entry.family === 'IPv4' && !entry.internal))
      .map(([name, list]) => ({
        name,
        ipv4: list.filter((entry) => entry.family === 'IPv4' && !entry.internal).map((entry) => entry.address).join(','),
        gateway: '',
        dns: '',
        state: 'Connected',
      }));
  }
  return { hostname: os.hostname(), adapters: parsed, takenAt: Date.now() };
}

/**
 * The whole Performans panel in one call (item 7). The four sources are independent, so they run
 * together and a failure in one — no GPU, no PowerShell — leaves the others intact.
 */
async function infoPanel() {
  const disk = require('./disk');
  const health = require('./health');
  const gpu = require('./gpu');
  const [stats, drives, battery, gpus, network] = await Promise.all([
    systemStats(),
    disk.listDrives().catch(() => []),
    health.healthScan().catch(() => null),
    gpu.detectGpus().catch(() => ({ gpus: [] })),
    networkInfo(),
  ]);
  return {
    stats,
    drives,
    disks: battery?.disks ?? [],
    battery: battery ? { hasBattery: battery.hasBattery, statusLabel: battery.statusLabel, wear: battery.wear, tone: battery.tone, percent: battery.percent } : null,
    trim: battery?.trim ?? null,
    gpus: gpus?.gpus ?? [],
    network,
    takenAt: Date.now(),
  };
}

/** Current state of the toggles the game-boost card writes (src/main/procs.js). */
async function boostReadout() {
  const [gameBar, gameConfig, graphics, dvr] = await Promise.all([
    queryTree('HKCU\\Software\\Microsoft\\GameBar'),
    queryTree('HKCU\\System\\GameConfigStore'),
    queryTree('HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers'),
    queryTree('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR'),
  ]);
  const pick = (tree, key, name) => tree.get(key.toUpperCase())?.[name];

  return {
    gameMode: pick(gameBar, 'HKCU\\Software\\Microsoft\\GameBar', 'AutoGameModeEnabled') ?? null,
    allowAutoGameMode: pick(gameBar, 'HKCU\\Software\\Microsoft\\GameBar', 'AllowAutoGameMode') ?? null,
    gameDvr: pick(gameConfig, 'HKCU\\System\\GameConfigStore', 'GameDVR_Enabled') ?? null,
    appCapture: pick(dvr, 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', 'AppCaptureEnabled') ?? null,
    hardwareGpuScheduling: pick(graphics, 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers', 'HwSchMode') ?? null,
    hints: {
      hardwareGpuScheduling: '2 = açık, 1 = kapalı (yeniden başlatma gerekir)',
      gameMode: '1 = Windows Oyun Modu açık',
    },
  };
}

module.exports = { scanJunk, systemStats, boostReadout, networkInfo, infoPanel, cpuUsage };
