'use strict';

/**
 * Read-only PC diagnostics: live system numbers and the game-boost readout.
 * Startup management lives in startup.js and process control in procs.js; the junk
 * knowledge (what can be cleaned, how big it is, and the actual delete) lives in
 * `cleaner.js` — it is re-exported here so the existing `boost:junk` endpoint keeps
 * working while the destructive half stays behind its own guards.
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
    cpu: { cores: os.cpus().length, model: os.cpus()[0]?.model?.trim() ?? '', load: os.loadavg() },
    uptimeSeconds: Math.round(os.uptime()),
    platform: `${os.type()} ${os.release()} ${os.arch()}`,
    powerPlan: planName ? planName[1].trim() : power.text.split('\n').pop() || 'okunamadı',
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

module.exports = { scanJunk, systemStats, boostReadout };
