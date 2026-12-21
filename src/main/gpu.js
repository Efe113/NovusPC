'use strict';

/**
 * Graphics adapter + driver detection (0.6.0). Reads Win32_VideoController, names the
 * vendor, turns NVIDIA's Windows driver number (31.0.15.5222) into the marketing
 * version (552.22, confirmed through nvidia-smi when installed) and rates freshness
 * from the driver date. Update status is a heuristic — Windows Update and the vendor
 * page stay the source of truth, so the card links straight to the vendor page.
 *
 * 0.7.0 adds `onlineCheck`: the NVIDIA Game Ready list is queried live and compared
 * against the installed marketing version; AMD/Intel fall back to "vendor page" since
 * they expose no stable JSON endpoint. Any failure degrades to the offline heuristic.
 */

const { execFile } = require('node:child_process');

const NVIDIA_LIST_URL = 'https://www.nvidia.com/en-us/drivers/';
const FETCH_TIMEOUT_MS = 8000;

const DAY_MS = 86400000;

const VENDORS = {
  nvidia: { id: 'nvidia', name: 'NVIDIA', logo: 'nvidia', url: 'https://www.nvidia.com/Download/index.aspx' },
  amd: { id: 'amd', name: 'AMD', logo: 'amd', url: 'https://www.amd.com/en/support' },
  intel: { id: 'intel', name: 'Intel', logo: 'intel', url: 'https://www.intel.com/content/www/us/en/download-center/home.html' },
  other: { id: 'other', name: 'Diğer', logo: null, url: '' },
};

function vendorOf(name = '', pnp = '') {
  const text = `${name} ${pnp}`.toLowerCase();
  if (/ven_10de|nvidia|geforce|quadro|rtx|gtx/.test(text)) return 'nvidia';
  if (/ven_1002|ven_1022|\bamd\b|radeon/.test(text)) return 'amd';
  if (/ven_8086|intel|\barc\b|iris|uhd graphics/.test(text)) return 'intel';
  return 'other';
}

/** NVIDIA's Windows version encodes the public driver branch in its last five digits. */
function parseDriverVersion(vendor, raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (vendor === 'nvidia') {
    const digits = text.replace(/\D/g, '');
    if (digits.length >= 5) {
      const last5 = digits.slice(-5);
      return `${Number(last5.slice(0, 3))}.${last5.slice(3)}`;
    }
  }
  return text;
}

function parseDriverDate(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return raw;
  const text = String(raw);
  const cim = /\/Date\((-?\d+)(?:[+-]\d+)?\)\//.exec(text);
  if (cim) return Number(cim[1]);
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : time;
}

/** Freshness buckets: > 1 year suggests updating, > 6 months worth a check. */
function statusFor(ageDays) {
  if (ageDays === null || ageDays === undefined || Number.isNaN(ageDays)) {
    return { status: 'unknown', label: 'bilinmiyor', tone: 'muted' };
  }
  if (ageDays > 365) return { status: 'outdated', label: 'güncelleme önerilir', tone: 'warning' };
  if (ageDays > 180) return { status: 'check', label: 'kontrol et', tone: 'info' };
  return { status: 'current', label: 'güncel görünüyor', tone: 'success' };
}

function runFile(cmd, args, timeout) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function nvidiaSmiVersion() {
  const res = await runFile('nvidia-smi.exe', ['--query-gpu=driver_version', '--format=csv,noheader'], 2500);
  if (res.code !== 0) return null;
  return res.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
}

async function detectGpus({ now = Date.now() } = {}) {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    "$rows=@(Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ name=[string]$_.Name; driverVersion=[string]$_.DriverVersion; driverDate=$_.DriverDate; pnp=[string]$_.PNPDeviceID; state=[string]$_.Status } })",
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 15000);
  let rows = [];
  try {
    const parsed = JSON.parse(res.stdout.trim() || '[]');
    rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  } catch {
    rows = [];
  }

  const hasNvidia = rows.some((row) => vendorOf(row.name, row.pnp) === 'nvidia');
  const nvidia = hasNvidia ? await nvidiaSmiVersion() : null;

  const seen = new Set();
  const gpus = [];
  for (const row of rows) {
    const name = String(row.name || '').trim();
    if (!name || /microsoft basic/i.test(name)) continue;
    const vendor = vendorOf(name, row.pnp);
    const info = VENDORS[vendor];
    const dateMs = parseDriverDate(row.driverDate);
    const ageDays = dateMs ? Math.max(0, Math.floor((now - dateMs) / DAY_MS)) : null;
    const status = statusFor(ageDays);
    const label = vendor === 'nvidia' ? nvidia || parseDriverVersion(vendor, row.driverVersion) : parseDriverVersion(vendor, row.driverVersion);
    const key = `${name}|${row.driverVersion}|${row.pnp}`;
    if (seen.has(key)) continue;
    seen.add(key);
    gpus.push({
      name,
      vendor,
      vendorName: info.name,
      logo: info.logo,
      updateUrl: info.url,
      driverVersion: String(row.driverVersion || ''),
      driverLabel: label || 'bilinmiyor',
      driverDate: dateMs,
      ageDays,
      status: status.status,
      statusLabel: status.label,
      tone: status.tone,
      pnp: String(row.pnp || ''),
      state: String(row.state || ''),
    });
  }
  return { gpus, total: gpus.length, scannedAt: Date.now() };
}

/** "552.22" → [552, 22]; non-numeric parts sort as 0. */
function versionParts(text) {
  return String(text ?? '').split(/[.\-_]/).map((part) => Number(part) || 0);
}

function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const d = (left[i] ?? 0) - (right[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * The NVIDIA drivers landing page leads with the newest Game Ready version, either as
 * a bare "572.16" line or inside markup like ">v572.16<". The first match wins; the
 * page shape changes now and then, so a miss simply degrades to "çevrimdışı".
 * Kept as a pure parser so the self test never needs the network.
 */
function parseNvidiaLatest(text) {
  const body = String(text ?? '');
  for (const line of body.split(/\r?\n/)) {
    const match = /^\s*(\d{3,4}\.\d{1,3})\s*$/.exec(line);
    if (match) return match[1];
  }
  const html = /\b(?:v|driver version[:\s]*)(\d{3,4}\.\d{1,3})\b/i.exec(body.replace(/<[^>]*>/g, ' '));
  return html ? html[1] : null;
}

function fetchText(url, timeout = FETCH_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const done = (value) => resolve(value);
    const req = require('node:https')
      .get(url, { timeout, headers: { 'User-Agent': 'Mozilla/5.0 (Novus driver check)', Accept: 'text/plain,*/*' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return fetchText(new URL(res.headers.location, url).toString(), timeout).then(done);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return done({ error: `HTTP ${res.statusCode}` });
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; if (body.length > 2_000_000) req.destroy(); });
        res.on('end', () => done({ text: body }));
      });
    req.on('error', (err) => done({ error: err.code || err.message }));
    req.on('timeout', () => { req.destroy(); done({ error: 'zaman aşımı' }); });
  });
}

/** Live "am I actually current?" check for one detected card. Never throws. */
async function onlineCheck(gpuRow = {}) {
  const vendor = gpuRow.vendor ?? vendorOf(gpuRow.name, gpuRow.pnp);
  if (vendor !== 'nvidia') {
    return {
      checked: false,
      reason: vendor === 'amd' || vendor === 'intel' ? 'üretici API\'si herkese açık değil' : 'bilinmeyen üretici',
      url: VENDORS[vendor]?.url || VENDORS.nvidia.url,
    };
  }
  const res = await fetchText(NVIDIA_LIST_URL);
  if (res.error || !res.text) return { checked: false, reason: `çevrimdışı: ${res.error ?? 'veri yok'}`, url: VENDORS.nvidia.url };
  const latest = parseNvidiaLatest(res.text);
  if (!latest) return { checked: false, reason: 'liste çözümlenemedi', url: VENDORS.nvidia.url };
  const installed = gpuRow.driverLabel || '';
  if (!/\d/.test(installed)) return { checked: false, reason: 'kurulu sürüm okunamadı', url: VENDORS.nvidia.url, latest };
  const cmp = compareVersions(latest, installed);
  return {
    checked: true,
    latest,
    installed,
    upToDate: cmp <= 0,
    newer: cmp > 0 ? latest : null,
    note: cmp > 0 ? `yeni sürüm mevcut: ${latest}` : `kurulu ${installed} en güncel Game Ready sürümü`,
    url: VENDORS.nvidia.url,
    checkedAt: Date.now(),
  };
}

module.exports = { VENDORS, vendorOf, parseDriverVersion, parseDriverDate, statusFor, detectGpus, compareVersions, parseNvidiaLatest, onlineCheck };
