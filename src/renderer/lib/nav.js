/**
 * Route table: every sidebar entry, its icon key and its hash route.
 *
 * `group` is an id, not copy: the visible words come from `nav.group.*` / `nav.<id>.*` in
 * src/shared/locales (0.9.0). The Turkish strings below stay as the last-resort fallback, so
 * a page can never render an empty title if a dictionary entry is missing.
 */

export const PAGES = [
  { id: 'hub', path: '#/hub', group: 'core', title: 'Link Hub', short: 'Linkler', icon: 'link', hint: 'Kayıtlı bağlantılar, varsayılan tarayıcıda açılır' },
  { id: 'browser', path: '#/browser', group: 'core', title: 'Tarayıcı', short: 'Sekmeler', icon: 'tab', hint: 'Novus içinde gömülü sekmeler' },
  { id: 'search', path: '#/search', group: 'core', title: 'Çoklu Arama', short: 'Arama', icon: 'search', hint: 'Aynı sorguyu birden çok motorda çalıştır' },
  { id: 'stream', path: '#/stream', group: 'system', title: 'Novus Stream', short: 'Stream', icon: 'disc', hint: 'Kurulum durumu, sürüm ve başlatma' },
  { id: 'boost', path: '#/boost', group: 'system', title: 'Performans', short: 'Performans', icon: 'gauge', hint: 'Salt bilgi paneli: sistem, RAM, CPU, disk, ağ ve GPU' },
  { id: 'repair', path: '#/repair', group: 'system', title: 'Onar', short: 'Onar', icon: 'wrench', hint: 'Çöp, başlangıç, süreç, oyun ayarları ve 28 Windows onarımı' },
  { id: 'disk', path: '#/disk', group: 'system', title: 'Disk Haritası', short: 'Disk', icon: 'disk', hint: 'Klasör boyutları ve en büyük kalemler' },
  { id: 'launcher', path: '#/launcher', group: 'system', title: 'Hızlı Başlat', short: 'Başlat', icon: 'rocket', hint: 'Uygulama, oyun ve sistem kısayolları' },
  { id: 'icons', path: '#/icons', group: 'ui', title: 'İkon Kütüphanesi', short: 'İkonlar', icon: 'palette', hint: '500 parçalık Novus ikon paketi' },
  { id: 'settings', path: '#/settings', group: 'ui', title: 'Ayarlar', short: 'Ayarlar', icon: 'settings', hint: 'Tema, motorlar ve veri' },
];

/** Sidebar section order. */
export const NAV_GROUPS = ['core', 'system', 'ui'];

/** Sidebar section names, used when the dictionary has nothing to say. */
export const NAV_GROUP_NAMES = { core: 'Çekirdek', system: 'Sistem', ui: 'Arayüz' };

export const PAGE_IDS = PAGES.map((page) => page.id);

export function pageFromHash(hash) {
  const clean = String(hash ?? '').replace(/^#\/?/, '').split('?')[0];
  return PAGE_IDS.includes(clean) ? clean : 'hub';
}
