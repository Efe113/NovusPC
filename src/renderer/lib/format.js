import { getLang, tNow } from './i18n';

/**
 * Formatting helpers shared by every page.
 *
 * 1.0.0: the words moved into the interface dictionaries, and the decimal separator follows the
 * language too (Turkish writes "1,5 GB", English "1.5 GB"). These run outside React — in
 * memos, table sorters and one-off toast descriptions — so they read `tNow`/`getLang` directly
 * instead of the `useT` hook.
 */

/** `{n, decimal}` style grouping is not needed here; only the separator sign matters. */
const decimalPoint = () => (getLang() === 'en' ? '.' : ',');

/** BCP-47 tag for `toLocale*` calls, so dates follow the interface language as well. */
export function localeTag() {
  return getLang() === 'en' ? 'en-GB' : 'tr-TR';
}

/** 12 Oca 2026 */
export function fmtDay(ms) {
  return ms ? new Date(ms).toLocaleDateString(localeTag(), { day: '2-digit', month: 'short', year: 'numeric' }) : '–';
}

/** 12 Oca 2026 14:05 — the shape every log row uses. */
export function fmtWhen(ms) {
  return ms ? new Date(ms).toLocaleString(localeTag(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';
}

export function fmtClock(ms) {
  return ms ? new Date(ms).toLocaleTimeString(localeTag()) : '–';
}

/** Language-aware thousands grouping (1.234 vs 1,234). */
export function fmtCount(value) {
  return new Intl.NumberFormat(localeTag()).format(Number(value) || 0);
}

/** Short decimal readouts (`1,5 sn` / `1.5 s`) that must not hardcode a separator. */
export function fmtDecimal(value, digits = 1) {
  return (Number(value) || 0).toFixed(digits).replace('.', decimalPoint());
}

export function fmtBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log2(value) / 10), units.length - 1);
  const scaled = value / 2 ** (10 * exp);
  const digits = scaled >= 100 || exp === 0 ? 0 : 1;
  return `${scaled.toFixed(digits).replace('.', decimalPoint())} ${units[exp]}`;
}

export function fmtAgo(ts) {
  const value = Number(ts) || 0;
  if (!value) return tNow('time.never');
  const diff = Date.now() - value;
  if (diff < 45_000) return tNow('time.now');
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return tNow('time.minutes', { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return tNow('time.hours', { count: hours });
  const days = Math.round(hours / 24);
  if (days < 31) return tNow('time.days', { count: days });
  return new Date(value).toLocaleDateString(localeTag());
}

/** Uptime style durations: 10h 5m rather than a bare "10s". Input is seconds (os.uptime). */
export function fmtDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const unit = (key, value) => `${value}${tNow(key) ?? ''}`;
  const parts = [];
  if (days) parts.push(unit('time.unitDay', days));
  if (hours || days) parts.push(unit('time.unitHour', hours));
  if (minutes || hours || days) parts.push(unit('time.unitMinute', minutes));
  if (!parts.length) parts.push(unit('time.unitSecond', secs));
  return parts.join(' ');
}

export function hostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return String(url ?? '').replace(/^https?:\/\//, '').split('/')[0] ?? '';
  }
}

/** Compare `1.2.3` style versions; >0 when a is newer. */
export function compareSemver(a, b) {
  const parts = (v) => String(v || '').replace(/^v/i, '').split(/[.\-+]/).slice(0, 4).map((s) => (/^\d+$/.test(s) ? Number(s) : 0));
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

export function pct(value, total) {
  if (!total) return 0;
  return Math.min(100, Math.max(0, Math.round((Number(value) / Number(total)) * 100)));
}
