'use strict';

/**
 * Windows Defender hızlı tarama (1.3.0).
 *
 * Güvenlik Taraması kartındaki düğme Defender'ı kendi hızlı taramasıyla çalıştırır. Önce
 * `Start-MpScan -ScanType QuickScan` denenir; cmdlet yoksa ya da başlatılamazsa
 * `%ProgramFiles%\Windows Defender\MpCmdRun.exe -Scan -ScanType 2` çalıştırılır. Tarama
 * bitene kadar beklenir (üst sınır 20 dakika) ve süre ölçülür.
 *
 * Sonuç `store.securityLog` kuyruğuna `kind: 'defender'` satırı olarak yazılır: kart onu
 * katmanlı taramalarla aynı geçmiş listesinde gösterir ve "geçmişi sil" onu da temizler.
 * Katmanlı tarama motoru (src/main/security.js) salt okunur kalır; bu modül dosya silmez,
 * karantina açmaz, yalnızca Defender'ın kendi taramasını başlatır ve bulgu sayısını zaman
 * aralığıyla okur. `confirm: true` kapısı, yanlışlıkla tetiklenen bir taramayı engeller.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const store = require('./store');
const lang = require('./lang');

const SCAN_TIMEOUT = 20 * 60 * 1000;
const LOG_MAX = 10;

let running = null;

function runTool(cmd, args, timeout) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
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

const PS_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
  '$cmd=Get-Command Start-MpScan -ErrorAction SilentlyContinue',
  "if (-not $cmd) { Write-Output 'NOVUS:NO_CMD'; exit 3 }",
  '$start=(Get-Date).AddSeconds(-3)',
  "try { Start-MpScan -ScanType QuickScan -ErrorAction Stop } catch { Write-Output ('NOVUS:ERR:' + $_.Exception.Message); exit 4 }",
  '$n=-1',
  'try { $n=@(Get-MpThreatDetection -ErrorAction Stop | Where-Object { $_.InitialDetectionTime -ge $start }).Count } catch {}',
  "Write-Output ('NOVUS:OK:' + $n)",
].join('\n');

/** PowerShell çıktısındaki `NOVUS:` işaret satırını okur (saf; selftest örnek metin verir). */
function parseSentinel(stdout) {
  const line = String(stdout || '').split(/\r?\n/).map((row) => row.trim()).reverse().find((row) => row.startsWith('NOVUS:')) ?? '';
  if (line === 'NOVUS:NO_CMD') return { state: 'nocmd' };
  if (line.startsWith('NOVUS:OK:')) {
    const count = Number(line.slice('NOVUS:OK:'.length));
    return { state: 'ok', threats: Number.isFinite(count) && count >= 0 ? count : null };
  }
  if (line.startsWith('NOVUS:ERR:')) return { state: 'error', message: line.slice('NOVUS:ERR:'.length).trim().slice(0, 200) };
  return { state: 'none' };
}

/** MpCmdRun çıkış kodu: 0 temiz, 2 tehdit bulundu (sayı verilmez), diğerleri hata. */
function interpretMpCmdRun(res) {
  if (res?.timedOut) return { error: lang.t('def.timeout') };
  if (res?.missing) return { error: lang.t('def.unavailable') };
  if (res?.code === 0) return { verdict: 'clean', threats: 0 };
  if (res?.code === 2) return { verdict: 'risk', threats: null };
  const reason = String(res?.stderr || res?.stdout || '').split(/\r?\n/).map((row) => row.trim()).filter(Boolean)[0] || `exit ${res?.code ?? '?'}`;
  return { error: lang.t('def.failed', { reason: reason.slice(0, 160) }) };
}

/** `securityLog` kuyruğuna yazılan Defender satırı (saf; `threats` null ise sayı okunamadı). */
function buildEntry({ at, durationMs, verdict, threats, via }) {
  const level = verdict === 'risk' ? 'risk' : verdict === 'caution' ? 'caution' : 'clean';
  const known = typeof threats === 'number' && threats >= 0 ? threats : null;
  const count = known && known > 0 ? known : 0;
  return {
    id: `defender-${at}`,
    kind: 'defender',
    via: via === 'mpcmdrun' ? 'mpcmdrun' : 'powershell',
    at,
    durationMs,
    threats: known,
    verdict: level,
    deep: false,
    partial: false,
    ignored: 0,
    layers: [{ id: 'defender', status: 'done', ms: durationMs, count, error: null, counts: {} }],
    findings: [],
    counts: { total: count, high: count, medium: 0, low: 0, info: 0 },
  };
}

function mpCmdRunPath() {
  const base = process.env.ProgramFiles || 'C:\\Program Files';
  const exe = path.join(base, 'Windows Defender', 'MpCmdRun.exe');
  return fs.existsSync(exe) ? exe : null;
}

/**
 * Hızlı taramayı çalıştırır. Aynı anda yalnızca bir tarama olur; ikinci istek reddedilir.
 * @returns {Promise<{ok?: boolean, entry?: object, verdict?: string, threats?: number|null, durationMs?: number, via?: string, error?: string}>}
 */
async function quickScan({ confirm } = {}) {
  if (confirm !== true) return { error: lang.t('def.needConfirm') };
  if (running) return { error: lang.t('def.busy') };
  const started = Date.now();
  const job = (async () => {
    const ps = await runTool('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT], SCAN_TIMEOUT);
    if (ps.timedOut) return { error: lang.t('def.timeout') };
    const sentinel = parseSentinel(ps.stdout);
    let via = 'powershell';
    let verdict = 'clean';
    let threats = 0;

    if (sentinel.state === 'ok') {
      threats = sentinel.threats;
      verdict = sentinel.threats === 0 ? 'clean' : sentinel.threats > 0 ? 'risk' : 'caution';
    } else {
      const exe = mpCmdRunPath();
      if (!exe) {
        if (sentinel.state === 'error') return { error: lang.t('def.failed', { reason: sentinel.message || 'Start-MpScan' }) };
        return { error: lang.t('def.unavailable') };
      }
      const mp = await runTool(exe, ['-Scan', '-ScanType', '2'], SCAN_TIMEOUT);
      const mapped = interpretMpCmdRun(mp);
      if (mapped.error) return { error: mapped.error };
      via = 'mpcmdrun';
      verdict = mapped.verdict;
      threats = mapped.threats;
    }

    const durationMs = Math.max(0, Date.now() - started);
    const entry = buildEntry({ at: started, durationMs, verdict, threats, via });
    store.update((data) => {
      data.securityLog = [entry, ...(data.securityLog ?? [])].slice(0, LOG_MAX);
    });
    return { ok: true, entry, verdict: entry.verdict, threats: entry.threats, durationMs, via };
  })();
  running = job;
  try {
    return await job;
  } finally {
    running = null;
  }
}

module.exports = { quickScan, parseSentinel, interpretMpCmdRun, buildEntry };
