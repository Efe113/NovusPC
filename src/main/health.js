'use strict';

/**
 * Hardware health (0.7.0): battery wear and disk health / TRIM state.
 *
 * Battery: Win32_Battery + the chemistry capacity pair from Win32_BatteryLifeInputs
 * (design vs. full-charge capacity) gives the wear percentage laptops actually care
 * about. Desktops simply answer "batarya yok", which the card renders as an info row.
 *
 * Disks: Win32_DiskDrive carries Status + MediaType (SSD/HDD), and `fsutil behavior
 * query DisableDeleteNotify` answers whether TRIM is on. Read-only, one PowerShell pass.
 */

const { execFile } = require('node:child_process');

const DAY_MS = 86400000;

function runPowerShell(script, timeout = 15000) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout) => {
      resolve({ text: String(stdout || '').trim(), failed: Boolean(err) });
    });
  });
}

/** wear% = 100 − (full charge / design)·100; null when either capacity is unreadable. */
function batteryReport({ batteries, chemistry, now = Date.now() }) {
  const rows = Array.isArray(batteries) ? batteries : [];
  const chem = Array.isArray(chemistry) ? chemistry : [];
  if (!rows.length) return { hasBattery: false, status: 'yok', statusLabel: 'Batarya algılanmadı (masaüstü olabilir)', tone: 'muted', disks: [] };
  const battery = rows[0];
  const design = Number(chem[0]?.designCapacity) || 0;
  const full = Number(chem[0]?.fullChargeCapacity) || 0;
  const wear = design > 0 && full > 0 ? Math.max(0, Math.min(100, Math.round(100 - (full / design) * 100))) : null;
  const charge = Number(battery.estimatedCharge);
  const percent = Number.isFinite(charge) ? Math.max(0, Math.min(100, Math.round(charge))) : null;
  const charging = Number(battery.batteryStatus) === 2;
  const grade = wear === null ? null : wear <= 15 ? 'iyi' : wear <= 30 ? 'yıpranmış' : 'kritik';
  const tone = wear === null ? 'info' : wear <= 15 ? 'success' : wear <= 30 ? 'warning' : 'danger';
  return {
    hasBattery: true,
    wear,
    grade,
    tone,
    percent,
    charging,
    designCapacity: design || null,
    fullChargeCapacity: full || null,
    status: percent === null ? 'bilinmiyor' : charging ? 'şarj oluyor' : 'pilde',
    statusLabel: percent === null ? (charging ? 'Şarj oluyor' : 'Durum okunamadı') : `${charging ? 'Şarj oluyor' : 'Pilde'} · %${percent}`,
    checkedAt: now,
  };
}

function mediaLabel(mediaType) {
  const text = String(mediaType ?? '');
  if (/ssd|solid state|flash/i.test(text)) return 'SSD';
  if (/hdd|spindle|rotational/i.test(text)) return 'HDD';
  return null;
}

/** Model strings differ between the two CIM classes (padding, bus suffixes). */
function modelKey(text) {
  return String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Win32_DiskDrive.MediaType says "Fixed hard local media" for SSDs *and* HDDs, so it can
 * never tell them apart. Get-PhysicalDisk carries the real MediaType; rows are matched on
 * the normalised model name because the two classes spell the same drive slightly differently.
 */
function findPhysical(drive, physical) {
  const key = modelKey(drive?.model);
  if (!key) return null;
  const rows = Array.isArray(physical) ? physical : [];
  return rows.find((row) => {
    const other = modelKey(row?.model);
    return Boolean(other) && (other === key || other.startsWith(key) || key.startsWith(other));
  }) ?? null;
}

function healthTone(status) {
  const text = String(status ?? '');
  if (/(^|[^a-z])ok([^a-z]|$)|başarılı|healthy/i.test(text)) return 'success';
  if (/pred|uyarı|warning/i.test(text)) return 'warning';
  if (/error|başarısız/i.test(text)) return 'destructive';
  return 'muted';
}

/** Pure mapper so the self test can feed canned CIM rows. */
function diskHealthReport({ drives, physical, trim, now = Date.now() }) {
  const rows = Array.isArray(drives) ? drives : [];
  return {
    trim: trim === null || trim === undefined ? null : trim === 0,
    disks: rows.map((drive) => {
      const match = findPhysical(drive, physical);
      const media = mediaLabel(match?.media) ?? mediaLabel(drive.mediaType) ?? 'Disk';
      const status = String(drive.status || match?.health || '').trim() || 'Bilinmiyor';
      return {
        model: String(drive.model || 'Disk').trim(),
        size: Number(drive.size || match?.size) || 0,
        media,
        health: status,
        tone: healthTone(status),
      };
    }),
    checkedAt: now,
  };
}

async function healthScan({ now = Date.now() } = {}) {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    "$bat=@(Get-CimInstance Win32_Battery | ForEach-Object { [pscustomobject]@{ name=[string]$_.Name; estimatedCharge=[int]$_.EstimatedChargeRemaining; batteryStatus=[int]$_.BatteryStatus } })",
    "$chem=@(Get-CimInstance BatteryLifeInputs | ForEach-Object { [pscustomobject]@{ designCapacity=[int]$_.DesignCapacity; fullChargeCapacity=[int]$_.FullChargeCapacity } })",
    "$drv=@(Get-CimInstance Win32_DiskDrive | ForEach-Object { [pscustomobject]@{ model=[string]$_.Model; size=[int64]$_.Size; mediaType=[string]$_.MediaType; status=[string]$_.Status } })",
    "$phys=@(Get-PhysicalDisk | ForEach-Object { [pscustomobject]@{ model=[string]$_.FriendlyName; size=[int64]$_.Size; media=[string]$_.MediaType; health=[string]$_.HealthStatus } })",
    "ConvertTo-Json -InputObject ([pscustomobject]@{ batteries=$bat; chemistry=$chem; drives=$drv; physical=$phys }) -Compress -Depth 4",
  ].join('\n');
  const res = await runPowerShell(script);
  let doc = {};
  try {
    doc = JSON.parse(res.text || '{}');
  } catch {
    doc = {};
  }

  // TRIM lives outside PowerShell; a plain user can read it on Win10+, failure = unknown.
  const trim = await new Promise((resolve) => {
    execFile('fsutil.exe', ['behavior', 'query', 'DisableDeleteNotify'], { windowsHide: true, encoding: 'utf8', timeout: 6000 }, (err, stdout) => {
      if (err) return resolve(null);
      const match = /DisableDeleteNotify\s*=\s*(\d)/i.exec(String(stdout || ''));
      resolve(match ? Number(match[1]) : null);
    });
  });

  const battery = batteryReport({ batteries: doc.batteries, chemistry: doc.chemistry, now });
  const disk = diskHealthReport({ drives: doc.drives, physical: doc.physical, trim, now });
  return { ...battery, disks: disk.disks, trim: disk.trim, checkedAt: now };
}

module.exports = { batteryReport, diskHealthReport, healthScan, DAY_MS };
