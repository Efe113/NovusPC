/**
 * Settings search index (1.3.0).
 *
 * Each card lists the dictionary keys it draws plus a few plain synonyms in both languages.
 * The dictionary itself is always searched in the active language, so a Turkish user can type
 * "reklam" and an English user "adblock". The Turkish synonym words are search data, not copy:
 * they are never painted, which is why this file sits outside the hardcoded-copy rule the same
 * way `fuzzy.js` (the Turkish→ASCII folding table) does.
 */
export const SETTINGS_CARDS = [
  { id: 'view', keys: ['set.viewTitle', 'set.viewDesc', 'set.theme', 'set.themeDark', 'set.themeLight', 'set.homeTitle', 'set.staggerTitle'], words: ['theme dark light appearance home start page stagger delay tema koyu açık görünüm ana sayfa gecikme'] },
  { id: 'open', keys: ['set.openTitle', 'set.openDesc', 'set.openMode', 'set.novusBrowser', 'set.clickEmbedded', 'set.autostart'], words: ['browser embedded click autostart startup windows tarayıcı gömülü otomatik başlatma açılış'] },
  { id: 'layout', keys: ['set.layoutTitle', 'set.layoutDesc'], words: ['tab layout vertical horizontal pills sekme yapı dikey yatay'] },
  { id: 'design', keys: ['set.designTitle', 'set.designDesc', 'set.designPresets', 'set.designExport', 'set.designImport'], words: ['design tokens color radius font preset export import tasarım renk yarıçap yazı tipi ön ayar'] },
  { id: 'adblock', keys: ['set.adTitle', 'set.adDesc', 'set.adMaster', 'set.adCustom', 'set.adImported', 'set.adRefresh'], words: ['adblock ad blocker easylist filter list import rules reklam engelleme liste kural'] },
  { id: 'audio', keys: ['set.audioTitle', 'set.audioDesc', 'set.audioMaster', 'set.audioGeneral', 'set.audioRemembered'], words: ['volume boost sound gain audio ses yükseltme ses seviyesi'] },
  { id: 'shortcuts', keys: ['set.scTitle', 'set.scDesc', 'shortcuts.title'], words: ['keyboard shortcuts keys f1 klavye kısayol tuş'] },
  { id: 'tray', keys: ['set.trayTitle', 'set.trayDesc', 'set.trayHide', 'set.trayReport'], words: ['tray minimize close notify report tepsi küçült kapat bildirim rapor'] },
  { id: 'session', keys: ['session.title', 'session.desc', 'session.toggle'], words: ['session restore tabs startup oturum geri yükleme sekmeler'] },
  { id: 'sleep', keys: ['sleep.title', 'sleep.desc', 'sleep.row'], words: ['sleep sleeping idle memory ram uyku uyuyan boşta bellek'] },
  { id: 'censor', keys: ['censor.title', 'censor.desc', 'censor.row', 'censor.budget', 'censor.pinHint', 'pack.export', 'pack.import'], words: ['censor censorship blocked block private pin lock budget limit time notes pack json sansür sansürlü engelleme gizli kısıtlama pin kilidi süre limiti günlük not paketi'] },
  { id: 'language', keys: ['lang.cardTitle', 'lang.cardDesc', 'lang.name.tr', 'lang.name.en'], words: ['language locale turkish english dil türkçe ingilizce'] },
  { id: 'engines', keys: ['eng.title', 'eng.desc', 'eng.search', 'eng.add'], words: ['search engine engines google bing duckduckgo arama motoru motorları'] },
  { id: 'backup', keys: ['set.backupTitle', 'set.backupDesc', 'set.export', 'set.import', 'set.report'], words: ['backup export import report json yedek dışa aktar içe aktar rapor'] },
  { id: 'about', keys: ['set.aboutTitle', 'set.aboutDesc', 'set.revealData', 'set.rowDataFile'], words: ['about version update data file electron hakkında sürüm güncelleme veri dosyası'] },
];
