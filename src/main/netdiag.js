'use strict';

/**
 * Network diagnostics (0.7.0): ping and traceroute against any host, with Turkish
 * output parsing (Windows prints "ms" values as "12,34" on tr-TR installs).
 *
 * The host is validated before anything is spawned — only bare hostnames, IPv4 and
 * a restricted character set reach the command line, so the renderer can never
 * smuggle arguments or shell metacharacters through.
 */

const { execFile } = require('node:child_process');

const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.\-_:]{1,252}$/;
const NO_SPAN = /---\s+istatistik|---\s+statistics|---\s+statistik/i;

/** @returns {string|null} the sanitized host, or null when it is not a plain address. */
function sanitizeHost(input) {
  const raw = String(input ?? '').trim();
  if (!raw || raw.length > 253 || /\s/.test(raw)) return null;
  let host = raw;
  try {
    if (/^https?:\/\//i.test(host)) host = new URL(host).hostname;
  } catch {
    return null;
  }
  if (!HOST_RE.test(host)) return null;
  // Reject bare numbers that would silently become ports or IPs with odd meaning.
  if (/^\d+$/.test(host)) return null;
  return host;
}

/** Average/min/max/loss from localized ping output; null rows never break the math. */
function parsePing(text) {
  const body = String(text ?? '');
  const num = (raw) => Number(String(raw).replace(',', '.'));
  const ms = (names) => {
    const m = new RegExp(`(?:${names})\\s*[=<]\\s*(\\d+(?:[.,]\\d+)?)\\s*ms`, 'i').exec(body);
    return m ? num(m[1]) : null;
  };
  const count = (names) => {
    const m = new RegExp(`(?:${names})\\s*=\\s*(\\d+)`, 'i').exec(body);
    return m ? Number(m[1]) : null;
  };

  // Reply lines read "time<1ms", "zaman=12,4ms" or "time=1ms": the value may sit behind a
  // '<' when the round trip is sub-millisecond, and tr-TR writes the decimal comma.
  const times = [...body.matchAll(/\b(?:time|zaman)\s*[=<]\s*(\d+(?:[.,]\d+)?)\s*ms/gi)]
    .map((m) => num(m[1])).filter(Number.isFinite);
  const stats = NO_SPAN.test(body) ? times.slice(-4) : times;

  // Turkish writes "%0 kayb" (percent first), English writes "0% loss". Accept both.
  const loss = /%\s*(\d+)\s*(?:kayb|loss)|(\d+)\s*%\s*(?:kayb|loss)/i.exec(body);
  const lossValue = loss ? Number(loss[1] ?? loss[2]) : null;
  const sent = count('Packets:\\s*Sent|Gönderilen');
  const received = count('Received|Alınan');
  const replied = received ?? (body.match(/Reply from|yanıt veriyor|yanıt:/gi) ?? []).length;

  // Windows already averages the run; prefer its summary and fall back to the samples.
  const finite = stats.filter((v) => Number.isFinite(v));
  const avg = ms('Ortalama|Average') ?? (finite.length ? Number((finite.reduce((a, b) => a + b, 0) / finite.length).toFixed(2)) : null);
  const min = ms('En az|Minimum') ?? (finite.length ? Math.min(...finite) : null);
  const max = ms('En çok|Maximum') ?? (finite.length ? Math.max(...finite) : null);

  return {
    sent,
    loss: lossValue,
    avg,
    min,
    max,
    samples: finite.slice(0, 100),
    replied,
  };
}

/** Hop rows from tracert/traceroute output: " 4 12 ms 11 ms 13 ms 192.168.1.1 [..]". */
function parseTrace(text) {
  const rows = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const rest = match[2].trim();
    if (!rest || /Zaman aşımı|Request timed out|^\*\*\*/i.test(rest)) {
      rows.push({ hop: Number(match[1]), host: '*', ms: null });
      continue;
    }
    const times = [...rest.matchAll(/(\d+|[.\d]+)\s*ms/gi)].map((m) => Number(String(m[1]).replace(',', '.')) || 0);
    const hostMatch = /((?:\d{1,3}\.){3}\d{1,3}|[A-Za-z0-9._-]+\.[A-Za-z]{2,}(?![^[]*\]))/.exec(rest.replace(/\[[^\]]*\]/g, ' '));
    rows.push({ hop: Number(match[1]), host: hostMatch ? hostMatch[1] : rest, ms: times.length ? Math.min(...times) : null });
  }
  return rows.slice(0, 40);
}

function run(cmd, args, timeout) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'buffer', timeout }, (err, stdout) => {
      const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.alloc(0);
      // Windows consoles answer in the active codepage; utf8 first, cp857 fallback.
      let text = buf.toString('utf8');
      if (/[\uFFFD]/.test(text)) text = buf.toString('latin1');
      resolve({ text, failed: Boolean(err) });
    });
  });
}

async function ping({ host, count = 4 } = {}) {
  const target = sanitizeHost(host);
  if (!target) return { error: 'Geçerli bir adres veya alan adı yaz.' };
  const n = Math.min(8, Math.max(1, Number(count) || 4));
  const res = await run('ping.exe', ['-n', String(n), target], n * 4500 + 4000);
  const stats = parsePing(res.text);
  if (stats.loss === null && !stats.replied) return { error: 'Ping yanıt alınamadı veya komut çalışmadı.', host: target, raw: res.text.slice(0, 400) };
  return { host: target, count: n, ...stats, sent: stats.sent ?? n, ok: stats.loss === 0 || (stats.avg !== null && stats.loss !== 100) };
}

async function trace({ host, maxHops = 15 } = {}) {
  const target = sanitizeHost(host);
  if (!target) return { error: 'Geçerli bir adres veya alan adı yaz.' };
  const hops = Math.min(30, Math.max(4, Number(maxHops) || 15));
  const res = await run('tracert.exe', ['-h', String(hops), '-d', '-w', '1200', target], hops * 1600 + 8000);
  return { host: target, hops: parseTrace(res.text), raw: res.text.slice(0, 2000) };
}

module.exports = { sanitizeHost, parsePing, parseTrace, ping, trace };
