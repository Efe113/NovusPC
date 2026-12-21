'use strict';

/** Saved link library: create / update / delete / reorder / stats. */

const store = require('./store');
const { normalizeUrl } = require('./opener');

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function sanitize(input = {}) {
  const raw = String(input.url ?? '').trim();
  // "github.com/x" typed by a human means "https://github.com/x".
  const bare = !/^https?:\/\//i.test(raw) && /^[\w-]+([.:]\w+)+(\/\S*)?$/.test(raw);
  const url = normalizeUrl(raw) || (bare ? normalizeUrl(`https://${raw}`) : '');
  const title = String(input.title ?? '').trim() || hostnameOf(url);
  return {
    title,
    url,
    group: String(input.group ?? '').trim() || 'Genel',
    browserId: input.browserId || null,
    mode: input.mode || 'normal',
    favorite: Boolean(input.favorite),
    note: String(input.note ?? '').trim(),
    tags: Array.isArray(input.tags)
      ? [...new Set(input.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))]
      : [],
  };
}

function list() {
  return store.get().links.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function add(input) {
  const clean = sanitize(input);
  if (!clean.url) return { error: 'URL geçersiz' };
  const id = store.nextId('link');
  store.update((data) => {
    data.links.push({
      id,
      order: data.links.length,
      openCount: 0,
      lastOpenedAt: 0,
      createdAt: Date.now(),
      ...clean,
    });
  });
  return { link: store.get().links.find((l) => l.id === id) };
}

function update(id, patch) {
  let found = null;
  store.update((data) => {
    const index = data.links.findIndex((l) => l.id === id);
    if (index === -1) return;
    const merged = { ...data.links[index], ...sanitize({ ...data.links[index], ...patch }), id };
    // sanitize() drops unknown fields, so keep persisted extras alive.
    found = { ...data.links[index], ...merged };
    data.links[index] = found;
  });
  return found ? { link: found } : { error: 'Kayıt bulunamadı' };
}

function remove(id) {
  let removed = null;
  store.update((data) => {
    const index = data.links.findIndex((l) => l.id === id);
    if (index === -1) return;
    [removed] = data.links.splice(index, 1);
    data.links.forEach((link, i) => {
      link.order = i;
    });
  });
  return { removed: Boolean(removed) };
}

function toggleFavorite(id) {
  let result = null;
  store.update((data) => {
    const link = data.links.find((l) => l.id === id);
    if (link) {
      link.favorite = !link.favorite;
      result = { ...link };
    }
  });
  return { link: result };
}

/** Record an open so the hub can sort by frequency later. */
function touch(id, browserId) {
  let result = null;
  store.update((data) => {
    const link = data.links.find((l) => l.id === id);
    if (!link) return;
    link.openCount = (link.openCount ?? 0) + 1;
    link.lastOpenedAt = Date.now();
    if (browserId) link.lastBrowserId = browserId;
    result = { ...link };
  });
  return { link: result };
}

function reorder(orderedIds) {
  store.update((data) => {
    orderedIds.forEach((id, index) => {
      const link = data.links.find((l) => l.id === id);
      if (link) link.order = index;
    });
  });
  return { links: list() };
}

function groups() {
  const map = new Map();
  for (const link of list()) {
    const key = link.group || 'Genel';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(link);
  }
  return [...map.entries()].map(([name, links]) => ({ name, links }));
}

module.exports = { list, add, update, remove, toggleFavorite, touch, reorder, groups, sanitize, hostnameOf };
