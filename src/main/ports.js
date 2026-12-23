'use strict';

/**
 * Bağlantı noktaları ve açık bağlantılar (1.3.0).
 *
 * TCP uçları (`Get-NetTCPConnection`) yalnızca `Listen` ve `Established` durumlarıyla, UDP uçları
 * (`Get-NetUDPEndpoint`) dinleyici olarak okunur. PowerShell enum adları sistem dilinden bağımsız
 * İngilizce geldiği için durum karşılaştırması yerel ayara takılmaz; `netstat` çıktısı ise Türkçe
 * Windows'ta yerelleştiği için kullanılmaz. Süreç adı PID'den `Get-Process` listesiyle eşlenir.
 *
 * Bu modül yalnızca okur. Kapatma isteği burada yapılmaz: arayüz onaylı PID'yi mevcut
 * `procs:kill` kapısına (`procs.killProcess`) gönderir; kritik süreç, sistem PID'i ve Novus'un
 * kendi süreci koruması tek yerde kalır.
 */

const { execFile } = require('node:child_process');
const lang = require('./lang');

function execPowerShell(script, timeout = 20000) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout, stderr) => {
      resolve({
        text: (stdout || '').trim(),
        errText: (stderr || '').trim(),
        failed: Boolean(err),
      });
    });
  });
}

/** `$pid` PowerShell'de otomatik değişkendir; sahiplik için `$owner` kullanılır. */
const SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
  '$names=@{}',
  'foreach($p in @(Get-Process)){ $names[[int]$p.Id]=$p.ProcessName }',
  '$rows=New-Object System.Collections.ArrayList',
  'foreach($c in @(Get-NetTCPConnection)){',
  '  $state=$c.State.ToString().ToLower()',
  "  if($state -ne 'listen' -and $state -ne 'established'){ continue }",
  "  $owner=[int]$c.OwningProcess; $name=''; if($names.ContainsKey($owner)){ $name=$names[$owner] }",
  "  [void]$rows.Add([pscustomobject]@{ proto='tcp'; local=[string]$c.LocalAddress; port=[int]$c.LocalPort; remote=[string]$c.RemoteAddress; rport=[int]$c.RemotePort; state=$state; pid=$owner; name=$name })",
  '}',
  'foreach($u in @(Get-NetUDPEndpoint)){',
  "  $owner=[int]$u.OwningProcess; $name=''; if($names.ContainsKey($owner)){ $name=$names[$owner] }",
  "  [void]$rows.Add([pscustomobject]@{ proto='udp'; local=[string]$u.LocalAddress; port=[int]$u.LocalPort; remote=''; rport=0; state='listen'; pid=$owner; name=$name })",
  '}',
  'ConvertTo-Json -InputObject @($rows) -Compress',
].join('\n');

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function intOr0(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

/**
 * Ham PowerShell satırlarını güvenli, sıralı satırlara çevirir (saf fonksiyon; selftest kendi
 * örnek listesini verir). Bilinmeyen TCP durumları (TimeWait, Closed…) elenir; UDP her zaman
 * dinleyicidir. Dinlenen satırlar port sırasıyla önce, kurulu bağlantılar sonra gelir.
 */
function normalizeRows(rawList) {
  const list = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
  const rows = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const proto = String(raw.proto || '').toLowerCase() === 'udp' ? 'udp' : 'tcp';
    const rawState = String(raw.state || '').toLowerCase();
    if (proto === 'tcp' && rawState !== 'listen' && rawState !== 'established') continue;
    const state = proto === 'udp' ? 'listen' : rawState;
    const local = cleanText(raw.local, 64) || '0.0.0.0';
    const port = Math.min(65535, intOr0(raw.port));
    const remote = proto === 'tcp' && state === 'established' ? cleanText(raw.remote, 64) : '';
    const rport = proto === 'tcp' && state === 'established' ? Math.min(65535, intOr0(raw.rport)) : 0;
    const pid = intOr0(raw.pid);
    const name = cleanText(raw.name, 80).replace(/\.exe$/i, '');
    rows.push({
      id: `${proto}:${local}:${port}:${remote || '*'}:${rport}:${state}:${pid}`,
      proto,
      local,
      port,
      remote,
      rport,
      state,
      pid,
      name,
    });
  }
  rows.sort((a, b) => (a.state === b.state ? 0 : a.state === 'listen' ? -1 : 1)
    || a.port - b.port
    || a.proto.localeCompare(b.proto)
    || a.local.localeCompare(b.local)
    || a.pid - b.pid);
  return rows;
}

async function listConnections() {
  const res = await execPowerShell(SCRIPT);
  let parsed;
  try {
    parsed = JSON.parse(res.text || '[]');
  } catch {
    return { rows: [], total: 0, listening: 0, established: 0, takenAt: Date.now(), error: lang.t('ports.readFailed') };
  }
  const rows = normalizeRows(parsed);
  return {
    rows,
    total: rows.length,
    listening: rows.filter((row) => row.state === 'listen').length,
    established: rows.filter((row) => row.state === 'established').length,
    takenAt: Date.now(),
  };
}

module.exports = { listConnections, normalizeRows };
