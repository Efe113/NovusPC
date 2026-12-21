/**
 * Subsequence matcher for the command palette.
 *
 * Turkish input is folded 1:1 (ı→i, ş→s, …) so typing "tema" finds "Temaya" and
 * "gorunum" finds "Görünüm". Because the fold never changes length, the returned
 * indices still point at the right characters in the original string, which is
 * what the highlighter needs.
 */

const FOLD = { ı: 'i', İ: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c', â: 'a', é: 'e' };
const BOUNDARY = /[\s\-_/.()[\]·,;:]/;

export function norm(value) {
  const lower = String(value ?? '').toLocaleLowerCase('tr');
  let out = '';
  for (const ch of lower) out += FOLD[ch] ?? ch;
  return out;
}

/**
 * @returns {{ score: number, indices: number[] } | null} null when not all characters matched
 */
export function fuzzyMatch(text, needle) {
  const hay = norm(text);
  const query = norm(needle).replace(/\s+/g, '');
  if (!query) return { score: 0, indices: [] };
  if (!hay) return null;

  const whole = hay.indexOf(query);
  if (whole === 0) return { score: 260 + query.length * 4, indices: [...query].map((_, i) => i) };
  if (whole > 0 && BOUNDARY.test(hay[whole - 1])) return { score: 170 + query.length * 2, indices: [...query].map((_, i) => whole + i) };

  let score = 0;
  let cursor = 0;
  let previous = -2;
  const indices = [];
  for (const ch of query) {
    const at = hay.indexOf(ch, cursor);
    if (at === -1) return null;
    score += at === 0 || BOUNDARY.test(hay[at - 1]) ? 14 : 3;
    if (at === previous + 1) score += 7;
    indices.push(at);
    previous = at;
    cursor = at + 1;
  }
  // Prefer matches that stay near the start of the word.
  score -= Math.min(indices[0] ?? 0, 12);
  return { score, indices };
}

/**
 * Best hit over the fields of a command. Labels matter most, hints less, the
 * group name barely — otherwise every "İşlemler" row would match "iş".
 */
export function scoreCommand(command, needle) {
  if (!norm(needle)) return { score: 0, in: 'label', indices: [] };
  const label = fuzzyMatch(command.label, needle);
  const hint = command.hint ? fuzzyMatch(command.hint, needle) : null;
  const group = command.group ? fuzzyMatch(command.group, needle) : null;
  if (!label && !hint && !group) return null;
  const pick = [
    label ? { score: label.score * 3, in: 'label', indices: label.indices } : null,
    hint ? { score: hint.score * 1.4, in: 'hint', indices: hint.indices } : null,
    group ? { score: group.score * 0.6, in: 'group', indices: group.indices } : null,
  ].filter(Boolean).sort((a, b) => b.score - a.score)[0];
  return pick;
}

/** Character offsets to emphasise inside `field` for a scored hit. */
export function highlightFor(hit, field) {
  if (!hit || hit.in !== field) return [];
  return hit.indices;
}
