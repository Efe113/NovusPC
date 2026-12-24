/**
 * Tiny app-wide event bus for cross-page intents that would otherwise need
 * prop drilling (top bar "add link" → the hub page owns that dialog).
 */

const target = new EventTarget();

export function emit(name, detail = null) {
  target.dispatchEvent(new CustomEvent(name, { detail }));
}

/** @returns {() => void} unsubscribe */
export function listen(name, handler) {
  const wrapped = (event) => handler(event.detail);
  target.addEventListener(name, wrapped);
  return () => target.removeEventListener(name, wrapped);
}

export const EVENTS = {
  addLink: 'novus:add-link',
  editLink: 'novus:edit-link',
  palette: 'novus:palette',
  /* Klavye kısayolları penceresi (1.3.0): F1 ve palet girişi aynı olayı açar. */
  shortcuts: 'novus:shortcuts',
  refreshAll: 'novus:refresh-all',
  /* Göz atma geçmişi paneli (1.3.0): menü hızlandırıcısı tarayıcı sayfasına bunu yollar. */
  history: 'novus:history',
  /* Not paneli (1.4.0): palet komutu ve sekme menüsü tarayıcı sayfasında aynı paneli açar. */
  notes: 'novus:notes',
  /* +18 kapısı (1.4.5): üç yüzeydeki düğme de tek onay diyalogunu (`AdultGate`) çağırır. */
  adultAsk: 'novus:adult-ask',
};

/*
 * Menü kaynaklı geçmiş isteği (1.3.0): menü hızlandırıcısı sayfa daha bağlanmadan önce
 * tetiklenirse olay kaçar; bayrak, sayfa bağlanınca isteği bir kez tüketmesini sağlar.
 */
let pendingHistory = false;

export function requestHistoryOpen() {
  pendingHistory = true;
  emit(EVENTS.history);
}

export function takeHistoryRequest() {
  const pending = pendingHistory;
  pendingHistory = false;
  return pending;
}

/* Not paneli için aynı desen (1.4.0): sayfa daha bağlanmadan gelen istek bayrakta bekler. */
let pendingNotes = false;

export function requestNotesOpen() {
  pendingNotes = true;
  emit(EVENTS.notes);
}

export function takeNotesRequest() {
  const pending = pendingNotes;
  pendingNotes = false;
  return pending;
}
