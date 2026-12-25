'use strict';

/**
 * External search engines. None of this is a browser: Novus only builds the
 * query URL and hands it to a real, installed browser (or an embedded tab).
 * `{q}` is replaced with the URL-encoded query. An engine may carry `space: '-'`
 * (or `'+'`) to have the encoded blanks rewritten to that separator — some sites
 * put the key in the path and reject `%20` there.
 */

const DEFAULT_ENGINES = [
  // --- general web ---
  { id: 'google', name: 'Google', shortcut: 'g', category: 'genel', color: '#4285F4', template: 'https://www.google.com/search?q={q}', enabled: true, preset: 'fast' },
  { id: 'bing', name: 'Bing', shortcut: 'b', category: 'genel', color: '#008373', template: 'https://www.bing.com/search?q={q}', enabled: true, preset: 'fast' },
  { id: 'duckduckgo', name: 'DuckDuckGo', shortcut: 'dd', category: 'genel', color: '#DE5833', template: 'https://duckduckgo.com/?q={q}', enabled: true, preset: 'fast' },
  { id: 'startpage', name: 'Startpage', shortcut: 'sp', category: 'genel', color: '#05216B', template: 'https://www.startpage.com/sp/search?query={q}', enabled: false },
  { id: 'brave', name: 'Brave Search', shortcut: 'bs', category: 'genel', color: '#FB545B', template: 'https://search.brave.com/search?q={q}', enabled: false },
  { id: 'ecosia', name: 'Ecosia', shortcut: 'e', category: 'genel', color: '#75B299', template: 'https://www.ecosia.org/search?q={q}', enabled: false },
  { id: 'mojeek', name: 'Mojeek', shortcut: 'mj', category: 'genel', color: '#009BB2', template: 'https://www.mojeek.com/search?q={q}', enabled: false },
  { id: 'qwant', name: 'Qwant', shortcut: 'qw', category: 'genel', color: '#5C97FF', template: 'https://www.qwant.com/?q={q}', enabled: false },

  // --- knowledge ---
  { id: 'wikipedia', name: 'Wikipedia TR', shortcut: 'w', category: 'bilgi', color: '#636466', template: 'https://tr.wikipedia.org/w/index.php?search={q}', enabled: true },
  { id: 'wikipedia-en', name: 'Wikipedia EN', shortcut: 'we', category: 'bilgi', color: '#636466', template: 'https://en.wikipedia.org/w/index.php?search={q}', enabled: false },

  // --- video / audio ---
  { id: 'youtube', name: 'YouTube', shortcut: 'yt', category: 'video', color: '#FF0000', template: 'https://www.youtube.com/results?search_query={q}', enabled: true, preset: 'fast' },
  { id: 'twitch', name: 'Twitch', shortcut: 'tw', category: 'video', color: '#9146FF', template: 'https://www.twitch.tv/search?term={q}', enabled: false },

  // --- developer ---
  { id: 'github', name: 'GitHub', shortcut: 'gh', category: 'kod', color: '#6E40C9', template: 'https://github.com/search?q={q}', enabled: true, preset: 'dev' },
  { id: 'stackoverflow', name: 'Stack Overflow', shortcut: 'so', category: 'kod', color: '#F48024', template: 'https://stackoverflow.com/search?q={q}', enabled: true, preset: 'dev' },
  { id: 'mdn', name: 'MDN', shortcut: 'mdn', category: 'kod', color: '#000000', template: 'https://developer.mozilla.org/en-US/search?q={q}', enabled: true, preset: 'dev' },
  { id: 'npm', name: 'npm', shortcut: 'npm', category: 'kod', color: '#C12127', template: 'https://www.npmjs.com/search?q={q}', enabled: false },

  // --- shopping / maps / other ---
  { id: 'google-tr', name: 'Google (tr)', shortcut: 'gt', category: 'genel', color: '#34A853', template: 'https://www.google.com/search?q={q}&hl=tr', enabled: false },
  { id: 'maps', name: 'Haritalar', shortcut: 'm', category: 'diger', color: '#34A853', template: 'https://www.google.com/maps/search/{q}', enabled: false },
  { id: 'reddit', name: 'Reddit', shortcut: 'r', category: 'diger', color: '#FF4500', template: 'https://www.reddit.com/search/?q={q}', enabled: false },
  { id: 'perplexity', name: 'Perplexity', shortcut: 'p', category: 'yapay-zeka', color: '#20B8CD', template: 'https://www.perplexity.ai/?q={q}', enabled: false },

  // --- 0.5.0 expansion: 10 new engines (30 total) ---
  { id: 'yandex', name: 'Yandex', shortcut: 'ya', category: 'genel', color: '#FC3F1D', template: 'https://yandex.com/search/?text={q}', enabled: false },
  { id: 'kagi', name: 'Kagi', shortcut: 'kg', category: 'genel', color: '#FFB319', template: 'https://kagi.com/search?q={q}', enabled: false },
  { id: 'marginalia', name: 'Marginalia', shortcut: 'mg', category: 'bilgi', color: '#1F6FEB', template: 'https://search.marginalia.nu/search?query={q}', enabled: false },
  { id: 'scholar', name: 'Google Scholar', shortcut: 'sc', category: 'bilim', color: '#4285F4', template: 'https://scholar.google.com/scholar?q={q}', enabled: false },
  { id: 'arxiv', name: 'arXiv', shortcut: 'ax', category: 'bilim', color: '#B31B1B', template: 'https://arxiv.org/search/?query={q}&searchtype=all', enabled: false },
  { id: 'pubmed', name: 'PubMed', shortcut: 'pm', category: 'bilim', color: '#326599', template: 'https://pubmed.ncbi.nlm.nih.gov/?term={q}', enabled: false },
  { id: 'hackernews', name: 'Hacker News', shortcut: 'hn', category: 'kod', color: '#FF6600', template: 'https://hn.algolia.com/?q={q}', enabled: false, preset: 'dev' },
  { id: 'pypi', name: 'PyPI', shortcut: 'py', category: 'kod', color: '#3775A9', template: 'https://pypi.org/search/?q={q}', enabled: false, preset: 'dev' },
  { id: 'crates', name: 'crates.io', shortcut: 'cr', category: 'kod', color: '#B7410E', template: 'https://crates.io/search?q={q}', enabled: false, preset: 'dev' },
  { id: 'phind', name: 'Phind', shortcut: 'ph', category: 'yapay-zeka', color: '#5C5CFF', template: 'https://www.phind.com/search?q={q}', enabled: false },
];

/**
 * Novus'un kendi +18 plaka rengi: site hiçbir renk ilan etmediğinde kullanılır, marka rengi
 * diye sunulmaz. Ölçüm 24.12.2026: her ana sayfa çekilip yalnızca işe yarar *ilan* okundu
 * (`msapplication-TileColor` > `theme-color`); beyaz/near-siyah theme-color bir plaka değil,
 * sayfa üst çubuğunun tonudur, o yüzden ADULT_PLATE'e düşer. CSS'teki sık renk frekansı
 * (`#003399`, OneSignal'in `#5bbad5`'i) marka rengi olmadığı için hiç kullanılmadı.
 */
const ADULT_PLATE = '#7A1F2B';

/*
 * 1.4.5 · +18 motorlar. `adult: true` tek başına bir anahtar değil; bu satırlar ana süreçte
 * `src/main/adult.js` kapısının arkasında durur. Kapalıyken ne arayüze, ne şeride, ne komut
 * paletine, ne de bir arama koşusuna ulaşırlar — `!hub` gibi kısayollar bile çalışmaz.
 *
 * Şablonların 19'u da canlı doğrulandı (24.12.2026): örnek sorgu `apricot` ile HTTP 200 ve
 * sorguyu geri döndüren gerçek bir sonuç sayfası veriyorlar. Bir adres ölüyse ya da yalnızca
 * JS ile çiziliyse listeye alınmadı (youporn, beeg, cam4, xtube, rule34, nhentai, danbooru, iafd …).
 * Kullanıcının aklında kalan adıyla **sxyporn** da aynı denetimden geçti: `sxyporn.com` bugün
 * park edilmiş bir reklam sayfası (ww38 alt alanı, "RELATED SEARCHES / Sponsored"), arama
 * motoru değil; markanın canlı adresi `sxyprn.com` ve satır onun üzerine kuruldu.
 *
 * `enabled: false` bilinçli: +18 kapısı açılmak ile bu motorların her sorguyu 19 sekmeye
 * dağıtması aynı şey değildir. Açılışta hepsi listeye eklenir, hiçbiri seçili gelmez.
 */
const ADULT_ENGINES = [
  // --- video ---
  { id: 'pornhub', name: 'Pornhub', shortcut: 'hub', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.pornhub.com/video/search?search={q}', enabled: false, adult: true },
  { id: 'xvideos', name: 'XVideos', shortcut: 'xv', category: 'yetişkin', color: '#000000', template: 'https://www.xvideos.com/?k={q}', enabled: false, adult: true },
  { id: 'xhamster', name: 'xHamster', shortcut: 'xh', category: 'yetişkin', color: ADULT_PLATE, template: 'https://xhamster.com/search/{q}', enabled: false, adult: true },
  { id: 'xnxx', name: 'XNXX', shortcut: 'xx', category: 'yetişkin', color: '#000063', template: 'https://www.xnxx.com/search/{q}', enabled: false, adult: true },
  { id: 'redtube', name: 'RedTube', shortcut: 'rt', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.redtube.com/?search={q}', enabled: false, adult: true },
  { id: 'eporner', name: 'Eporner', shortcut: 'ep', category: 'yetişkin', color: '#AE0000', template: 'https://www.eporner.com/search/{q}/', enabled: false, adult: true },
  { id: 'sunporno', name: 'SunPorno', shortcut: 'sun', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.sunporno.com/s/{q}/', enabled: false, adult: true },
  { id: 'hdzog', name: 'HDZog', shortcut: 'hz', category: 'yetişkin', color: ADULT_PLATE, template: 'https://hdzog.com/search/1/?s={q}', enabled: false, adult: true },
  { id: 'xozilla', name: 'Xozilla', shortcut: 'xz', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.xozilla.com/search/{q}/', enabled: false, adult: true },
  { id: 'hclips', name: 'HClips', shortcut: 'hc', category: 'yetişkin', color: ADULT_PLATE, template: 'https://hclips.com/search/{q}/', enabled: false, adult: true },
  { id: 'upornia', name: 'Upornia', shortcut: 'up', category: 'yetişkin', color: '#DA532C', template: 'https://upornia.com/search/{q}/', enabled: false, adult: true },
  { id: 'porncom', name: 'Porn.com', shortcut: 'pc', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.porn.com/search/{q}', enabled: false, adult: true },
  { id: 'thegay', name: 'TheGay', shortcut: 'tg', category: 'yetişkin', color: '#212733', template: 'https://thegay.com/search/?keyword={q}', enabled: false, adult: true },
  { id: 'tnaflix', name: 'TNAFlix', shortcut: 'tnf', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.tnaflix.com/search?q={q}', enabled: false, adult: true },
  /* Boşluk tire olur: sitenin kendi arama kutusu "latex dress" → `/latex-dress.html` üretiyor, yol
     içinde `%20` ise "Access Denied" dönüyor (tarayıcıda ölçüm 24.12.2026). */
  { id: 'sxyprn', name: 'SxyPrn', shortcut: 'sxy', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.sxyprn.com/{q}.html', space: '-', enabled: false, adult: true },
  // --- cam / gallery ---
  { id: 'chaturbate', name: 'Chaturbate', shortcut: 'cb', category: 'yetişkin', color: ADULT_PLATE, template: 'https://chaturbate.com/search/?query={q}', enabled: false, adult: true },
  { id: 'ehentai', name: 'E-Hentai', shortcut: 'eh', category: 'yetişkin', color: ADULT_PLATE, template: 'https://e-hentai.org/?f_search={q}', enabled: false, adult: true },
  { id: 'gelbooru', name: 'Gelbooru', shortcut: 'gb', category: 'yetişkin', color: ADULT_PLATE, template: 'https://gelbooru.com/index.php?page=post&s=list&tags={q}', enabled: false, adult: true },
  { id: 'javdatabase', name: 'JAV Database', shortcut: 'jav', category: 'yetişkin', color: '#9F00A7', template: 'https://www.javdatabase.com/?s={q}', enabled: false, adult: true },
  /*
   * 1.5.0 · theporndude.com'un iki kategorisinden 35 satır. Kaynak olarak sitenin kendi kartları
   * kullanıldı: "Free Porn Video Sites" (101 kart) ve "ASMR Porn Sites" (33 kart). Her satır üç
   * geçişten geçti (ölçüm 24.12.2026):
   *   1) Kartın `data-external-link` adresi açıldı; oradaki arama formunun gerçek parametre adı ve
   *      yolu şablona yazıldı (tahmin edilen parametre adları elendi — `?email=` gibi).
   *   2) İki ayrı tek kelimelik sorgu (`blonde`, `latina` / `whisper`, `sleep`) ile HTTP 200 ve
   *      sorgunun <title> içinde geri dönmesi şarttı; ana sayfaya düşen, yönlendiren ya da başka
   *      markaya geçen adresler elendi (PornHoarder, PornHD3x, PornHD8k, PornHD4K, Brazz, Bingato …).
   *   3) Ad kanıtı: markanın kendi <title>/og:site_name değeri; kanıtla çelişen TPD etiketleri site
   *      adıyla değiştirildi (YesPornPleaseXXX → "YesPorn XXX", JustFullPorn → "BestPorn4Free").
   * Kapsam dışı bırakılanlar: marka adında "leak" geçenler (rıza dışı sızıntı çağrışımı), "teen"
   * geçenler ve netfapx.com'un klonu netfapx.net — yerlerine sıradaki doğrulanmış satır geldi.
   * Renk: 35 satırın hiçbirinde marka plakası sayılabilecek bir ilan yok. Ölçülenler ya beyaz/siyah
   * üst çubuğu (#ffffff, #000000, #0E0E10, #141416, #07070d) ya da üç ayrı markada aynı çıkan
   * şablon değeri (#da532c, #2b5797); bu yüzden hepsi ADULT_PLATE taşıyor — uydurma marka rengi yok.
   */
  // --- theporndude · ücretsiz "premium" uzun film siteleri ---
  { id: 'porngo', name: 'PornGo', shortcut: 'pg', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.porngo.com/search/?q={q}', enabled: false, adult: true },
  { id: 'yespornvip', name: 'YesPornVip', shortcut: 'ypv', category: 'yetişkin', color: ADULT_PLATE, template: 'https://yesporn.vip/search/?q={q}', enabled: false, adult: true },
  { id: 'porn00', name: 'Porn00', shortcut: 'p00', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.porn00.org/searching/?q={q}', enabled: false, adult: true },
  { id: 'xxxfiles', name: 'XXXFiles', shortcut: 'xxf', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.xxxfiles.com/search/{q}', enabled: false, adult: true },
  { id: 'xmoviesforyou', name: 'XMoviesForYou', shortcut: 'xmfy', category: 'yetişkin', color: ADULT_PLATE, template: 'https://xmoviesforyou.com/search?q={q}', enabled: false, adult: true },
  { id: 'fullporner', name: 'FullPorner', shortcut: 'fpor', category: 'yetişkin', color: ADULT_PLATE, template: 'https://fullporner.com/search?q={q}', enabled: false, adult: true },
  { id: 'pornovideoshub', name: 'PornoVideosHub', shortcut: 'pvh', category: 'yetişkin', color: ADULT_PLATE, template: 'https://pornovideoshub.com/?s={q}', enabled: false, adult: true },
  { id: 'pornslash', name: 'PornSlash', shortcut: 'psl', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.pornslash.com/search/{q}', enabled: false, adult: true },
  { id: 'trendyporn', name: 'TrendyPorn', shortcut: 'tpn', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.trendyporn.com/searchgate.php?q={q}', enabled: false, adult: true },
  { id: 'porntrex', name: 'PornTrex', shortcut: 'ptx', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.porntrex.com/search/?q={q}', enabled: false, adult: true },
  /* xMegaDrive yol içinde %20 kabul etmiyor: `search/big%20tits` → 403, `search/big-tits` → 200. */
  { id: 'xmegadrive', name: 'XMegaDrive', shortcut: 'xmd', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.xmegadrive.com/search/{q}', space: '-', enabled: false, adult: true },
  { id: 'hdporn92', name: 'HDPorn92', shortcut: 'hp92', category: 'yetişkin', color: ADULT_PLATE, template: 'https://hdporn92.com/?s={q}', enabled: false, adult: true },
  { id: 'porn4days', name: 'Porn4Days', shortcut: 'p4d', category: 'yetişkin', color: ADULT_PLATE, template: 'https://porn4days.pw/search/?s={q}', enabled: false, adult: true },
  { id: 'freeomovie', name: 'FreeoMovie', shortcut: 'fom', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.freeomovie.to/?s={q}', enabled: false, adult: true },
  { id: 'pornobae', name: 'PornoBae', shortcut: 'pbae', category: 'yetişkin', color: ADULT_PLATE, template: 'https://pornobae.com/?s={q}', enabled: false, adult: true },
  /* Boşluk tire: `%20` hâlde arama çalışmıyor, ana sayfanın genel listesi dönüyor (24.12.2026). */
  { id: 'czechvideo', name: 'CzechVideo', shortcut: 'czv', category: 'yetişkin', color: ADULT_PLATE, template: 'https://czechvideo.net/search/{q}', space: '-', enabled: false, adult: true },
  { id: 'yespornxxx', name: 'YesPorn XXX', shortcut: 'ypx', category: 'yetişkin', color: ADULT_PLATE, template: 'https://yespornpleasexxx.com/?s={q}', enabled: false, adult: true },
  { id: 'watchporn', name: 'WatchPorn', shortcut: 'wpn', category: 'yetişkin', color: ADULT_PLATE, template: 'https://watchporn.to/search/{q}', enabled: false, adult: true },
  { id: 'netfapx', name: 'NetFapX', shortcut: 'nfx', category: 'yetişkin', color: ADULT_PLATE, template: 'https://netfapx.com/search/{q}', enabled: false, adult: true },
  { id: 'bestporn4free', name: 'BestPorn4Free', shortcut: 'bpf', category: 'yetişkin', color: ADULT_PLATE, template: 'https://bestporn4free.com/?s={q}', enabled: false, adult: true },
  { id: 'letsjerk', name: 'LetsJerk', shortcut: 'ljk', category: 'yetişkin', color: ADULT_PLATE, template: 'https://letsjerk.tv/?s={q}', enabled: false, adult: true },
  { id: 'streamporn', name: 'StreamPorn', shortcut: 'stpn', category: 'yetişkin', color: ADULT_PLATE, template: 'https://streamporn.li/?s={q}', enabled: false, adult: true },
  { id: 'xxvideoss', name: 'XXVideoss', shortcut: 'xxv', category: 'yetişkin', color: ADULT_PLATE, template: 'https://xxvideoss.org/?s={q}', enabled: false, adult: true },
  { id: 'fullxxxmovie', name: 'FullXXXMovie', shortcut: 'fxx', category: 'yetişkin', color: ADULT_PLATE, template: 'https://fullxxxmovie.com/?s={q}', enabled: false, adult: true },
  { id: 'iceporncasting', name: 'IcePornCasting', shortcut: 'ipc', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.iceporncasting.com/?s={q}', enabled: false, adult: true },
  { id: 'swingerpornfun', name: 'SwingerPornFun', shortcut: 'spf', category: 'yetişkin', color: ADULT_PLATE, template: 'https://swingerpornfun.com/?s={q}', enabled: false, adult: true },
  { id: 'latestpornvideo', name: 'LatestPornVideo', shortcut: 'lpv', category: 'yetişkin', color: ADULT_PLATE, template: 'https://latestpornvideo.com/?s={q}', enabled: false, adult: true },
  { id: 'pornoflix', name: 'PornoFlix', shortcut: 'pfl', category: 'yetişkin', color: ADULT_PLATE, template: 'https://pornoflix.com/search?q={q}', enabled: false, adult: true },
  { id: 'pornvibe', name: 'PornVibe', shortcut: 'pvb', category: 'yetişkin', color: ADULT_PLATE, template: 'https://pornvibe.org/?s={q}', enabled: false, adult: true },
  /* Neporn `%20` için "Access Denied" dönüyor; tireli yol normal sonuç sayfası veriyor. */
  { id: 'neporn', name: 'NePorn', shortcut: 'npn', category: 'yetişkin', color: ADULT_PLATE, template: 'https://neporn.com/search/{q}', space: '-', enabled: false, adult: true },
  // --- theporndude · ASMR (sesli +18) ---
  { id: 'eroasmr', name: 'EroASMR', shortcut: 'eas', category: 'yetişkin', color: ADULT_PLATE, template: 'https://eroasmr.com/?s={q}', enabled: false, adult: true },
  { id: 'hentaiasmr', name: 'Hentai ASMR', shortcut: 'ham', category: 'yetişkin', color: ADULT_PLATE, template: 'https://hentaiasmr.moe/?s={q}', enabled: false, adult: true },
  { id: 'japaneseasmr', name: 'Japanese ASMR', shortcut: 'jas', category: 'yetişkin', color: ADULT_PLATE, template: 'https://japaneseasmr.com/search/{q}', enabled: false, adult: true },
  { id: 'pmvtube', name: 'PMVtube', shortcut: 'pmv', category: 'yetişkin', color: ADULT_PLATE, template: 'https://pmvtube.com/?s={q}', enabled: false, adult: true },
  { id: 'nudevista', name: 'NudeVista', shortcut: 'nvd', category: 'yetişkin', color: ADULT_PLATE, template: 'https://www.nudevista.com/?q={q}', enabled: false, adult: true },
];

/** Depoya tohumlanan liste: normal katalog önce, kapılı +18 seti sonra. */
const ALL_ENGINES = [...DEFAULT_ENGINES, ...ADULT_ENGINES];

/** Kategori adı ham veri olarak Türkçe kalır (diğer kategoriler de öyle); etiketi arayüz çevirir. */
const ADULT_CATEGORY = 'yetişkin';
/**
 * Tercih anahtarı. Yalnızca gerçek `true` açar; eksik/`false`/`"1"`/`1`/`"yes"` kapalıdır.
 * İstisna string `"true"`: perde çekimleri (`scripts/shots.cjs`) ayarları belleğe ham yazar, o
 * yüzden `--set=adultEngines=true` burada meşru bir açık anlamına gelir. Yine de kapıyı asıl
 * açan tek yol `adult.setGate`dir; `settings:set` bu anahtarı taşımaz.
 */
const ADULT_SETTING = 'adultEngines';

const CATEGORIES = ['genel', 'bilgi', 'bilim', 'video', 'kod', 'diger', 'yapay-zeka', ADULT_CATEGORY];

/** Yalnızca bayrağın kendisi söyler; adı, adresi ya da kategorisi +18 hakkında hiçbir şey ifade etmez. */
function isAdultEngine(engine) {
  return engine?.adult === true;
}

/**
 * Bir tercihin gösterebileceği motorlar. Saf fonksiyon: ana süreçteki her sınır (snapshot,
 * arama planı, `!bang` havuzu) bunu çağırır, böylece kapalıyken gizli kalmaları bir
 * arayüz kuralı değil, veri kuralı olur.
 * @param {object[]} engines katalog/mağaza listesi
 * @param {object} [settings] `adultEngines` tercihini taşıyan nesne
 */
function visibleEngines(engines, settings) {
  const list = Array.isArray(engines) ? engines : [];
  return settings?.[ADULT_SETTING] === true || settings?.[ADULT_SETTING] === 'true' ? list : list.filter((engine) => !isAdultEngine(engine));
}

/**
 * Kayıtlı motor listesini katalogla birleştirir — depo yüklemesi ile yedek geri yüklemesi aynı
 * sözü versin diye tek yerde. Üç şey garantidir:
 *  • yerleşik satır katalogun kendi sırasından gelir, eksikse listeden hiç düşmez,
 *  • kullanıcının yazdığı alanlar varsayılanın üstüne biner,
 *  • +18 bayrağı yalnızca kataloğun işaretidir: elle yazılmış ya da eski sürümden gelmiş bir
 *    belge bayrağı silemez, kendi satırına koyamaz.
 * @param {object[]} list okunacak liste (nullable)
 * @param {object[]} [shipped] katalog; varsayılan tohumlanan liste
 */
function reconcileEngines(list, shipped = ALL_ENGINES) {
  const rows = (Array.isArray(list) ? list : []).filter((row) => row && typeof row === 'object' && row.id);
  const byId = new Map(rows.map((row) => [String(row.id), row]));
  const kept = shipped.map((base) => {
    const saved = byId.get(base.id);
    byId.delete(base.id);
    const { adult: _flag, ...clean } = saved ? { ...base, ...saved } : { ...base };
    return base.adult === true ? { ...clean, adult: true } : clean;
  });
  return kept.concat([...byId.values()].map((row) => {
    const { adult: _flag, ...clean } = row;
    return clean;
  }));
}

/** Freshness windows, mapped per engine in buildUrl (engines that ignore it stay untouched). */
const FRESHNESS = {
  day: { label: 'son 24 saat', tbs: 'qdr:d', df: 'd', tf: 'pd', hnMs: 864e5 },
  week: { label: 'son hafta', tbs: 'qdr:w', df: 'w', tf: 'pw', hnMs: 7 * 864e5 },
  month: { label: 'son ay', tbs: 'qdr:m', df: 'm', tf: 'pm', hnMs: 30 * 864e5 },
  year: { label: 'son yıl', tbs: 'qdr:y', df: 'y', tf: 'py', hnMs: 365 * 864e5 },
};

/** Build a runnable URL for one engine + query. */
function buildUrl(engine, query, options = {}) {
  const { freshness = 'any', now = Date.now() } = options ?? {};
  /* `space`: some engines put the key in the path and reject `%20` there, so their own search box
     writes the separator instead. Only a literal '-' or '+' changes the encoding. */
  const encoded = engine.space === '-' || engine.space === '+'
    ? encodeURIComponent(query).replace(/%20/g, engine.space)
    : encodeURIComponent(query);
  let url = engine.template.includes('{q}')
    ? engine.template.replace(/\{q\}/g, encoded)
    : `${engine.template}${engine.template.includes('?') ? '&' : '?'}q=${encoded}`;
  const window = FRESHNESS[freshness];
  if (!window) return url;
  if (engine.id === 'google' || engine.id === 'google-tr') url += `&tbs=${window.tbs}`;
  else if (engine.id === 'duckduckgo') url += `&df=${window.df}`;
  else if (engine.id === 'brave') url += `&tf=${window.tf}`;
  else if (engine.id === 'hackernews') {
    url += `&numericFilters=${encodeURIComponent(`created_at_i>${Math.floor((now - window.hnMs) / 1000)}`)}`;
  }
  return url;
}

/**
 * Deep-search query parser. Engines already understand these operators; Novus parses
 * them so the UI can show what the query means and so deep mode knows when an exact
 * phrase pass would add anything.
 */
function parseQuery(text) {
  const raw = String(text ?? '').trim();
  const operators = [];
  const terms = [];
  let rest = raw;
  rest = rest.replace(/"([^"]+)"/g, (_, phrase) => {
    operators.push({ type: 'phrase', value: phrase });
    return ' ';
  });
  for (const token of rest.split(/\s+/).filter(Boolean)) {
    if (token === 'OR' || token === '|') {
      operators.push({ type: 'or', value: 'OR' });
      continue;
    }
    const op = /^(-?)(site|filetype|ext|intitle|inurl):(.+)$/i.exec(token);
    if (op) {
      const type = op[2].toLowerCase() === 'ext' ? 'filetype' : op[2].toLowerCase();
      operators.push({ type, value: op[3], exclude: op[1] === '-' });
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      operators.push({ type: 'exclude', value: token.slice(1) });
      continue;
    }
    terms.push(token);
  }
  return {
    raw,
    clean: terms.join(' '),
    terms,
    operators,
    sites: operators.filter((o) => o.type === 'site' && !o.exclude).map((o) => o.value),
    filetypes: operators.filter((o) => o.type === 'filetype' && !o.exclude).map((o) => o.value),
    phrases: operators.filter((o) => o.type === 'phrase').map((o) => o.value),
    excludes: operators.filter((o) => o.type === 'exclude' || o.exclude).map((o) => o.value),
    hasOr: operators.some((o) => o.type === 'or'),
    wordCount: terms.length,
  };
}

/**
 * Turn a query into the concrete pages a run should open. Deep mode adds two
 * layers on top of the selected engines: an exact-phrase pass on the first general
 * engine (multi-word queries without quotes), and the academic engines (Scholar +
 * arXiv) when the selection does not already include any.
 */
function buildSearchSteps({ query, engines = [], engineIds, freshness = 'any', deep = false, now = Date.now() } = {}) {
  const text = String(query ?? '').trim();
  const parsed = parseQuery(text);
  const selected = engines.filter((e) => (engineIds ? engineIds.includes(e.id) : e.enabled));
  const steps = [];
  const push = (engine, stepQuery, role, why) => {
    const url = buildUrl(engine, stepQuery, { freshness, now });
    if (!url || steps.some((s) => s.url === url)) return;
    steps.push({ engine, id: engine.id, name: engine.name, color: engine.color, query: stepQuery, url, role, why });
  };
  for (const engine of selected) push(engine, text, 'birincil', '');
  if (deep) {
    const general = selected.find((e) => (e.category || 'genel') === 'genel') ?? selected[0];
    if (general && parsed.wordCount >= 2 && !parsed.phrases.length) {
      push(general, `"${parsed.clean || text.replace(/"/g, '')}"`, 'tam ifade', 'Tam ifade eşleşmesi');
    }
    const academic = ['scholar', 'arxiv'];
    if (!selected.some((e) => academic.includes(e.id))) {
      for (const id of academic) {
        const engine = engines.find((e) => e.id === id);
        if (engine) push(engine, text, 'akademik', 'Akademik kaynak');
      }
    }
  }
  return { query: text, parsed, freshness, deep: Boolean(deep), steps };
}

const ID_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
const SHORTCUT_RE = /^[a-z0-9]{1,12}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Validate a renderer-supplied engine before it is stored (add or edit). Ids and
 * `!bang` shortcuts share one namespace and stay lowercase so `interpretInput`
 * resolves them predictably. Returns `{ engine }` (whitelisted fields) or `{ error }`.
 */
function validateEngine(input, engines = [], { create = false } = {}) {
  if (!input || typeof input !== 'object') return { error: 'Motor verisi eksik.' };
  const id = String(input.id ?? '').trim().toLowerCase();
  if (!ID_RE.test(id)) return { error: 'Kimlik 2–24 karakter olmalı: küçük harf, rakam ve tire.' };
  const existing = engines.find((e) => e.id === id);
  if (create && existing) return { error: 'Bu kimlikle bir motor zaten var.' };

  const merged = { ...(existing ?? {}), ...input, id };
  const name = String(merged.name ?? '').trim();
  if (!name || name.length > 40) return { error: 'Görünen ad 1–40 karakter olmalı.' };
  const template = String(merged.template ?? '').trim();
  if (!/^https?:\/\//i.test(template)) return { error: 'Şablon http:// veya https:// ile başlamalı.' };
  if (template.length > 500) return { error: 'Şablon çok uzun (en fazla 500 karakter).' };

  const shortcut = String(merged.shortcut ?? '').trim().toLowerCase().replace(/^!/, '');
  if (shortcut && !SHORTCUT_RE.test(shortcut)) return { error: 'Kısayol 1–12 karakter olmalı: küçük harf ve rakam.' };
  if (shortcut) {
    const clash = engines.find((e) => e.id !== id && (e.shortcut?.toLowerCase() === shortcut || e.id.toLowerCase() === shortcut));
    if (clash) return { error: `"!${shortcut}" kısayolu ${clash.name} motorunda kullanılıyor.` };
  }
  const idClash = engines.find((e) => e.id !== id && e.shortcut?.toLowerCase() === id);
  if (idClash) return { error: `"${id}" kimliği ${idClash.name} motorunun kısayoluyla çakışıyor.` };

  const category = CATEGORIES.includes(merged.category) ? merged.category : 'diger';
  const color = COLOR_RE.test(String(merged.color ?? '')) ? String(merged.color) : (existing?.color ?? '#7C8894');
  const enabled = merged.enabled === undefined ? true : Boolean(merged.enabled);
  const engine = { id, name, shortcut, category, color, template, enabled };
  /* +18 bayrağı satıcının (yani arayüzün) sözü olamaz: yalnızca kayıtlı satırdan taşınır. Böylece
     bir düzenleme gizli bir motoru açığa çıkaramaz, bir kullanıcı da kendi motoruna bayrak koyup
     onu kalıcı olarak görünemez hâle getiremez. */
  if (existing?.adult === true) engine.adult = true;
  if (merged.preset) engine.preset = merged.preset;
  /* Boşluk çevirisi bir biçim anahtarıdır, ayrıcalık değil: yalnızca tire ya da artı kabul edilir. */
  if (merged.space === '-' || merged.space === '+') engine.space = merged.space;
  return { engine };
}

/**
 * Decide what the user meant: a direct URL, a `!bang` shortcut, or a plain query.
 * @returns {{kind: 'url'|'bang'|'search', url?: string, engineId?: string, query: string}}
 */
function interpretInput(text, engines) {
  const input = String(text ?? '').trim();
  if (!input) return { kind: 'search', query: '' };

  if (/^https?:\/\//i.test(input)) return { kind: 'url', url: input, query: input };
  if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(input) && !input.includes(' ')) {
    return { kind: 'url', url: `https://${input}`, query: input };
  }

  const [first, ...rest] = input.split(/\s+/);
  if (first.startsWith('!') && rest.length) {
    const bang = first.slice(1).toLowerCase();
    const hit = engines.find((e) => e.shortcut?.toLowerCase() === bang || e.id === bang);
    if (hit) return { kind: 'bang', engineId: hit.id, query: rest.join(' ') };
  }
  return { kind: 'search', query: input };
}

module.exports = {
  DEFAULT_ENGINES, ADULT_ENGINES, ALL_ENGINES, ADULT_CATEGORY, ADULT_SETTING, ADULT_PLATE,
  CATEGORIES, FRESHNESS, buildUrl, interpretInput, isAdultEngine, parseQuery, buildSearchSteps, reconcileEngines, validateEngine, visibleEngines,
};
