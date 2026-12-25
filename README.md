# Novus

Windows için kişisel bilgisayar kontrol merkezi: kayıtlı bağlantılar, gerçek tarayıcı
seçimi, 30'u doğrudan + 54'ü **yaş onayıyla** açılan motorlarla **derin arama**, **motor ekle / düzenle / kaldır**,
gömülü sekmeler +
**tam ekran gezinme**, performans teşhisi, **onaylı çöp temizliği** (tek onayla **yönetici adımı** dahil),
**başlangıç yöneticisi**, **süreç / oyun güçlendirme**, **uygulama ve oyun başlatıcı** +
**oyun kütüphanesi**, **disk alanı haritası**, **donanım sağlığı**, **ağ teşhisi**,
**grafik sürücüsü algılama + çevrimiçi denetim**, **oyun profilleri (otomatik algılama)**,
**zamanlanmış temizlik + otomatik haftalık rapor**, **yedek içe/dışa aktarma**,
**sistem raporu**, **sistem tepsisi**, **sekme ayırma** (sürükleme veya `Ctrl Shift D`),
**indirme yöneticisi**, **sayfada bul** (`Ctrl F`), **sabitlenen ve sessize alınan sekmeler**,
**göz atma geçmişi** (`Ctrl H`), **çalışma alanları**, **uyuyan sekmeler**, **son kapanan sekmeyi
geri açma** (`Ctrl Shift T`), **ayar araması** + **F1 kısayol penceresi**, **kurulu uygulamalar**,
**bağlantı noktaları**, **Defender hızlı tarama**, **sekme sansürü** (adres yerine uyarı kartı),
**günlük site süre limiti**, **sansür PIN'i**, **gizli sekmeler** (`Ctrl Shift P`), **sekme
notları** ve **tek JSON tarayıcı paketi**, **+18 arama motoru kapısı** (onayla açılır, tek tıkla gizlenir),
**onarım öncesi geri yükleme noktası**, **zamanlanmış güvenlik taraması + haftalık disk anlık
görüntüsü**, **hazır tasarım profilleri**, **Türkçe/İngilizce arayüz**, **Novus içinden
güncelleme + kapanışta kurulum**, **açık sekmeleri bir sonraki açılışa taşıma**,
**tek `.exe` kurulum paketi** ve **Novus Stream** entegrasyonu.

Elektron + React 19 + Vite + Tailwind CSS v4 + shadcn/ui + Framer Motion · 500 parçalık
Novus ikon seti.

Depo: <https://github.com/Efe113/NovusPC> (**public**). Sürümler GitHub Releases üzerinde
`v<semver>` etiketi + `Novus-Setup-<sürüm>.exe` + `latest.yml` olarak durur; kartın
varsayılan güncelleme kaynağı bu depodur ve token istemez — bu yüzden depo public olmak
zorundadır.

```powershell
npm install
npm run build:renderer   # arayüzü dist/renderer'e derle (bir kez / değişiklik sonrası)
npm start                # uygulamayı aç
```

Geliştirme döngüsü:

```powershell
npm run watch:renderer   # vite build --watch             → npm start ayrı pencerede
npm run dev:live         # vite dev server + electron (--server=http://localhost:5199)
npm run selftest         # başsız doğrulama (141 kontrol)
npm run shot             # sayfaların + 5 sekme yapısının ekran görüntüsünü shots/'e yaz
npm run shot tabs        # yalnızca browser-pills/chrome/compact/vertical/switcher.png
npm run shot omni list   # öneri paneli ve liste görünümü varyantları
npm run icon             # assets/novus-logo.svg → build/icon.png + icon.ico
npm run check:icons      # ikon paketinin tam 500 anahtar olduğunu doğrula
npm run check:i18n       # tr/en anahtar setlerinin ve yer tutucularının eşitliğini doğrula
npm run logos:engines    # assets/engines/*.svg: 84 arama motoru karosu (ağa çıkmaz)
```

Dağıtım (1.0.0): her satır arayüzü önce derler, paketi üretir ve **açıp denetlemeden** geçmez
(`check:dist` asar içindeki `package.json` sürümünden `.exe` başlık baytlarına kadar her şeyi okur).

```powershell
npm run dist             # release/Novus-Setup-<sürüm>.exe (NSIS kurulumu) + paket denetimi
npm run dist:portable    # release/Novus-Portable-<sürüm>.exe (tek dosya, kurulum yok)
npm run dist:dir         # release/win-unpacked/ (kurulum yapmadan çalıştırıp denemek için)
npm run check:dist       # yalnızca denetim: asar okunur, sürüm/simge/kurulum adı, imza durumu
```

## Sayfalar

**Link Hub** — Kayıtlı bağlantılar. Karta tıkladığında bağlantı **kurulu tarayıcılardan
doğru olanında** açılır:

- Tarayıcılar registry'den gerçek yollarla okunur (`Clients\StartMenuInternet` → `App Paths`
  → bilinen kurulum yolları, üç kaynak birleştirilir).
- Varsayılan tarayıcı `UrlAssociations\http\UserChoice` ProgId'sinden çözülür.
- Her bağlantıya özel tarayıcı bağlanabilir: "bu link hep Edge'de açılsın",
  "hep Opera GX'te açılsın", ya da "Novus sekmesinde açılsın".
- Tek tıkla **tüm tarayıcılarda aç** (paralel test/rekabet kontrolü için).

**Tarayıcı** — Uygulama içine gömülü gezinme (`WebContentsView`, 12 sekme limiti).
Sekme çubuğu ve adres satırı Novus'a ait; "Dışa gönder" ile aktif sekme gerçek
tarayıcıya devredilir. `target=_blank` ve popup'lar yeni Novus sekmesi olur.
Novus kapandığında açık şerit **sırasıyla** ve pencere konumu bir sonraki açılışa
taşınır (1.0.0; Ayarlar → Sekme oturumu).
Sekmeler **sürüklenip bırakılarak sıralanır** (tüm yapılarda) ve **orta tıkla kapatılır**
(0.5.0). 0.7.0'da sekmesine **sağ tık menüsü** (kopyala, adresi kopyala, dış tarayıcıda aç,
diğerlerini kapat) ve **tam ekran** düğmesi eklendi — ayrıntısı `## Tarayıcı tam ekranı
(0.7.0)` altında. 0.8.0'da sekme şeritten **aşağıdaki bırakma alanına sürüklenerek ayrı bir
pencereye** alınır (sayfa yeniden yüklenmez, odaklanınca Novus geri çağırılır) — ayrıntısı
`## Sistem tepsisi, sekme ayırma, haftalık rapor (0.8.0)` altında. 1.2.0'da araç çubuğuna
**indirme yöneticisi** (canlı ilerleme, duraklat/sürdür/iptal, aç / klasörde göster, geçmiş),
**sayfada bul** (`Ctrl F`) şeridi, **sekme sabitleme ve sekme başına sessize alma** ile
**site başına reklam engeli** anahtarı eklendi — ayrıntısı `## 1.2.0: indirmeler, sayfada bul,
sabit sekmeler, güvenlik ve tasarım profilleri` altında. 1.3.0'da tarayıcıya **göz atma geçmişi**
paneli (`Ctrl H`), **çalışma alanları** paneli, **uyuyan sekmeler** ve `Ctrl Shift T` ile **son
kapanan sekmeyi geri açma** eklendi — ayrıntısı `## 1.3.0: geçmiş, çalışma alanları, uyuyan
sekmeler ve yeni araçlar` altında. 1.4.0'da ise sekmenin adresini perde arkasına alan
**sansür sistemi** (`Ctrl Shift X`), **gizli sekmeler** (`Ctrl Shift P`), **sekme notları** ve
**tek JSON tarayıcı paketi** geldi — ayrıntısı `## 1.4.0: sekme sansürü, günlük süre, gizli
sekmeler, notlar ve tek JSON paket` altında. 1.4.5 ise **+18 arama motoru kapısını** getirdi:
19 yetişkin motor katalogda hazır durur, kapalıyken hiçbir yüzeyden görünmez, araç çubuğundaki
**+18** düğmesi yaş bilgisini onaylattıktan sonra listeye gelir ve tek tıkla geri gizlenir —
ayrıntısı `## 1.4.5: +18 motorlar, yaş onayı ve tek tıkla gizleme` altında. 1.5.0 aynı kapının
arkasındaki kataloğu **theporndude.com'un iki kategorisinden** 35 satırla büyüttü (54 yetişkin
motor, 84 karo) — ayrıntısı `## 1.5.0: theporndude'dan 35 yeni +18 motor` altında.

> **Girişler kalıcı mı?** Evet. Gömülü sayfalar `partition` olmadan yaratıldığı için
> Electron'un **varsayılan kalıcı oturumunu** kullanır: çerezler, yerel depolama ve giriş
> durumları Novus'un kendi profilinde (`%APPDATA%\Novus`) saklanır ve uygulama
> kapatılıp açıldığında **kalır**. Bu profil Windows'un varsayılan tarayıcısından
> **ayrıdır** — oradaki oturumlar görünmez, buradakiler de oraya gitmez.

**Çoklu Arama / Derin Arama** — Üstteki arama kutusu tek sorguyu aynı anda birden fazla
motorda açar. **30 kayıtlı motor**: Google, Bing, DuckDuckGo, Startpage, Brave, Ecosia,
Mojeek, Qwant, Yandex, Kagi, Marginalia, Wikipedia (TR/EN), YouTube, Twitch, GitHub,
Stack Overflow, MDN, npm, PyPI, crates.io, Hacker News, Google Scholar, arXiv, PubMed,
Phind, Reddit, Haritalar, Perplexity, Google (tr). Motorlar Ayarlar'dan **eklenir,
düzenlenir, devre dışı bırakılır ve kaldırılır** (geri alma dahil) — ayrıntısı
`## Motor yönetimi (0.6.0)` altında.

- Chromium ailesi birçok URL'i tek çağrıda kabul ettiği için 6 motor = 6 process değil,
  **tek** açılış.
- `!gh monorepo`, `!yt fps`, `!so javascript` kısayolları çalışır.
- Adres mi arama mı olduğu otomatik anlaşılır (`github.com/x` → adres, `fps ayarı` → arama).
- Motor + tarayıcı seçimi önizlemeli; üst çubuktaki `hızlı / kod / tümü` ön ayarları
  her sayfadan erişilebilir.
- 0.5.0: operatör geri bildirimi, zaman penceresi, **Derin arama** planı, kayıtlı
  bağlantılarda yerel arama ve arama arşivi — ayrıntısı `## Derin arama (0.5.0)` altında.

**Novus Stream** — Yerel Novus Stream kurulumu denetlenir ve tek tıkla açılır:

- Tespit: registry (Uninstall anahtarları) + bilinen kurulum yolları + çalışan süreç taraması.
- Sürüm PE version-resource'undan okunur; kaynak proje (`D:\Arsiv\...\melodi`, v4.4.7)
  bulunursa sürüm karşılaştırması "güncelleme var" uyarısını besler.
- Yüklüyse: **Novus Stream'i Aç** + pencereyi öne getir / yeniden başlat / yeniden denetle,
  kurulum kartı (yol, çalıştırılabilir, boyut, kaldırma) ve canlı süreç listesi.
- Yüklü değilse: yalnızca bilgilendirme — resmî site, sürümler ve repo önerilir;
  hiçbir şey indirilmez veya yazılmaz.

**Performans** (1.1.0) — **salt bilgi paneli**: bellek, çekirdek, enerji planı (`powercfg`),
çalışma süresi, disk, ağ ve GPU ölçümleri `boost.js`'ten gelir. Üzerinde hiçbir işlem düğmesi
yoktur; aşağıdaki kartların tamamı **Onar** sayfasına taşındı
(`## Performans bilgi paneli ve Onar sayfası (1.1.0)`).

**Onar** (1.1.0) — Çöp temizliği, başlangıç yöneticisi, süreç yöneticisi, GPU, profiller +
**28 Windows onarımı** ve **Güvenlik Taraması**:

- Gereksiz dosya taraması: kullanıcı temp, Windows temp, Update indirme önbelleği,
  Chrome/Edge/Firefox önbellekleri, thumbnail, crash dökümanları, shader önbelleği,
  Geri Dönüş Kutusu (boyut + dosya sayısı + risk etiketi).
- **Temizle**: seçim → boyut önizlemeli onay diyaloğu → ilerleme → sonuç → geçmiş.
  Ayrıntısı aşağıda (`## Çöp temizleyici`).
- **Yönetici adımı** (0.4.0): `yönetici gerekir` ile bloklanan hedefler (Windows Temp,
  Minidump, Update önbelleği) kartın altındaki şeritten tek onayla, **tek UAC
  istemiyle** kalıcı silinir.
- **Başlangıç yöneticisi** (0.5.0): `Run`/`RunOnce` (HKCU/HKLM/WOW) + Başlangıç klasörü
  listelenir; her satırdaki anahtar girdiyi **silmeden** devre dışı bırakır / geri açar.
  RunOnce ve HKLM satırları kilitlidir. Ayrıntısı `## Başlangıç yöneticisi (0.5.0)`.
- **Oyun güçlendirme** (0.5.0): Windows Oyun Modu, Game DVR ve AppCapture anahtarları
  artık **etkileşimli**; HwSchMode (HKLM) salt okunur kalır ve durumu rozetle gösterilir.
- **RAM / süreç yöneticisi** (0.5.0): belleğe göre ilk 70 süreç, arama, öncelik düzeyi
  (Normal / Normal üstü / Yüksek) ve onay diyaloğuyla süreç sonlandırma.
- **Grafik sürücüsü** (0.6.0): NVIDIA / AMD / Intel adaptörleri, sürücü sürümü (NVIDIA'da
  pazarlama sürümü), tarih ve güncelleme durumu + üretici sürücü sayfası bağlantısı.
  (0.7.0) **Çevrimiçi denetim**: NVIDIA'nın güncel sürüm listesi çekilip karşılaştırılır;
  internet yoksa tarih tahminine düşer. Ayrıntısı `## Grafik sürücüsü çevrimiçi denetimi (0.7.0)`.
- **Oyun profilleri** (0.6.0): seçili süreç başlayınca otomatik öncelik + (isteğe bağlı)
  oturumluk Game DVR kapatma; "Şimdi uygula" ile elle tetikleme.
  (0.7.0) **Otomatik algılama**: açık oyundan tek tıkla profil. `## Oyun profili otomatik
  algılama (0.7.0)`.
- **Ağ teşhisi** (0.7.0): hedefe `ping` ve `tracert` — ortalama/en az/en çok/kayıp ve atlama
  listesi. `## Ağ teşhisi (0.7.0)`.
- **Zamanlanmış temizlik** (0.6.0): haftalık Windows görevi (`NovusHaftalikTemizlik`)
  düşük riskli kullanıcı çöpünü temizler ve başlangıç `.reg` yedeklerini tazeler.
  (0.8.0) Aynı rutin artık **haftalık sistem raporunu** da `reports/` altına yazıyor.
  (1.2.0) Üç hızlı **güvenlik katmanı** taranıp özeti günlük satırına işlenir; isteğe bağlı
  **haftalık disk anlık görüntüsü** sabit disklerin doluluğunu aynı satıra yazar.

> Silme yalnızca çöp klasörlerindedir ve iki kilit olmadan başlamaz: diyaloğun
> kendisi **ve** "anladım" kutusu; yönetici adımında buna Windows'un UAC onayı
> eklenir. 0.5.0'dan itibaren başlangıç girdileri ve oyun anahtarları yalnızca önce
> `.reg`/JSON yedeği yazılarak değiştirilir; `Run` değeri ve girdiler asla silinmez.
> Süreç kapatma ayrıca onay diyaloğu + `confirm` bayrağı + kritik süreç listesiyle
> korunur.

**Disk Haritası** (0.6.0, 1.1.0'da **baştan çizildi**) — Sabit disklerin doluluk kartları; bir
sürücüye ya da seçilen klasöre tıklayınca çocuk klasörler ölçülür ve harita **üç biçimde**
çizilir: **treemap** (alan = boyut) · **halka** (babaya oran) · **çubuk**; üç renkle boyanır
(sıra/tür/yaş) ve dört sıraya dizilir. Kutuya tıklayıp içine inilir, kırıntı yolu ile geri
dönülür; dosyalar gezginde gösterilir. Tarama salt okurdur, süre/öğe bütçesi
dolunca sonuçlar `~` / "kısmi tarama" rozetiyle işaretlenir. 1.1.0 ile eklenen on analiz,
sistem yiyenler, kullanıcı toplamları, anlık görüntü farkı ve CSV/JSON dışa aktarma
`## Disk haritasının yeniden tasarımı (1.1.0)` başlığı altında.

**Donanım sağlığı** (0.7.0) — Aynı sayfada batarya yıpranması (tasarım / dolu kapasite),
sürücü bazında durum + SSD/HDD ayrımı ve SSD TRIM anahtarı. `## Donanım sağlığı (0.7.0)`.

**Hızlı Başlat** — 13 tek tıkla işlem, **uygulama ve oyun başlatıcı** (Başlat menüsü +
Steam; arama, favori, tek tıkla aç), **oyun kütüphanesi** (0.7.0), **uygulama güncelleme
kartı** (0.9.0; 1.0.0'da kurulumu **kapanışa** alabiliyor), klavye haritası ve sıradaki sürüm kartları.
**İkon Kütüphanesi** — 500 anahtarlık Novus ikon seti (12 grup) ve gerçek marka logoları.
**Ayarlar** — Tema, **Tasarım Stüdyosu** (1.1.0: 80 arayüz ölçüsü; 1.2.0: altı hazır profil +
dışa/içe aktarma), **reklam engelleyici** ve
**ses yükseltici** (1.1.0), açılış davranışı (+ açılışta tepsi, 1.1.0), **arayüz dili** (0.9.0),
**sekme oturumu** (1.0.0),
hedef tarayıcı, **sekme yapısı seçici**, kısayol listesi, **arama motoru yönetimi**
(ekle / düzenle / kaldır / geri al / sıfırla), **yedekleme & sistem raporu** (0.7.0;
1.1.0'da **yedek karşılaştırma**), **sistem tepsisi** (0.8.0), sistem bilgisi.

## Çöp temizleyici (0.3.0 → 0.4.0)

`src/main/cleaner.js` 12 hedefi tanır ve silme işini **altı kilit** altında yapar.
Arayüz (Performans → Çöp temizliği) yalnızca hedef *kimliği* gönderir; yol asla
renderer'dan gelmez:

1. **id izin listesi** — kayıtlı olmayan her id reddedilir (`Tanınmayan hedef`).
2. **Kök sağlamlığı** — sürücü kökü, kullanıcı profili ve Novus'un kendi veri
   klasörü peşinen reddedilir; bozuk bir `%TMP%` "ev dizinimi sil"e dönüşemez.
3. **Reparse noktaları** — symlink'ler ve Windows junction'ları (`Application Data`
   ve arkadaşları) *atlanır*, izlenmez; boyut sayımına da girmezler.
4. **realpath kontrolü** — her alt klasör silinmeden önce kökün içinde kaldığı
   doğrulanır.
5. **Kilitli dosya = atlandı** — açık tarayıcı önbelleği veya Explorer kilidi çökme
   gibi görünmez; sonuç "silinen / atlanan / erişilemedi" olarak raporlanır.
6. **`--selftest` kısıtı** — başsız doğrulama çalışması yalnızca `selftest-` ile
   başlayan (kendi kurduğu) hedefleri temizleyebilir.

Akış: tarama → kutucuklar (güvenli olanlar işaretli gelir; `yok` / `yönetici
gerekir` / `uygulama açık` satırları kilitlidir) → **Yalnızca güvenliler** /
**Tümden seç** → onay diyaloğu (seçilenler + boyut + biçim: kalıcı sil veya Geri
Dönüş Kutusu'na taşı) → "anladım" kutusu işaretlenmeden silme düğmesi pasif →
hedef hedef ilerleme çubuğu → `3,2 MB yer açıldı · 418 dosya silindi` sonucu →
son 8 temizlik kartın altında geçmiş olarak durur (`novus-data.json → cleanLog`).

### Yönetici adımı (0.4.0)

Windows Temp, Minidump ve Update indirme önbelleği normalde kilitli satırlardır.
Kartın altındaki **Yönetici adımı** şeridi bu hedefleri boyutlarıyla birlikte topluca
gösterir: **UAC ile temizle** → ayrı onay diyaloğu (hedef listesi + boyut + "anladım"
kutusu) → tek Windows UAC istemi → hedef hedef ilerleme → sonuç paneli ve geçmişte
`yönetici` rozetli kayıt. Geçmişteki `kalıcı` / `geri dönüşüm` / `yönetici` rozetleri
hangi adımla silindiğini söyler.

UAC sınırı da yalnızca **id** taşır: `src/main/win/clean-elevated.ps1` kendi sabit
id → yol tablosuna sahiptir ve isteği tekrar doğruladıktan sonra yükseltme ister;
kurcalanmış bir istek (ör. `C:\Windows\Temp` gibi bir "id") UAC penceresi
çıkmadan reddedilir. Script `cleaner.js` kurallarını kendi tarafında tekrarlar:
reparse noktaları izlenmez, kullanımda olan dosyalar atlanır, hedef klasör korunur,
salt okunur artıklar bir kez temizlenip yeniden denenir. UAC penceresini kapatmak
hiçbir şey silmez (`Yönetici izni verilmedi`). Yönetici adımı her zaman kalıcı siler.

`--selftest` altında yardımcı `-SelfTest` ile UAC'siz çalışır ve yalnızca
`%TEMP%\novus-selftest\elevated` kum havuzuna dokunur; gerçek id'ler yardımcı
başlatılmadan önce düşürülür.

## Derin arama (0.5.0)

Arama laboratuvarı (`Çoklu Arama`) tek sorguyu katalogdaki seçili motorlarda açar; katalog 30
gerçek motordan, 1.4.5 ile gelen ve **yalnızca yaş onayı verilince** listeye düşen 54
yetişkin motordan oluşur (84 satır — ayrıntı `## 1.4.5` ve `## 1.5.0`).
0.5.0 bunun üzerine dört katman ekler:

- **Operatör ayrıştırma** (`parseQuery`, `src/main/engines.js`): `site:`, `filetype:` /
  `ext:`, `intitle:`, `inurl:`, `"tam ifade"`, `-hariç` ve `OR` sorgudan çıkarılır,
  "Algılanan" rozetleri olarak gösterilir; tek tıkla ekleme düğmeleri (`site:`, `""`,
  `-kelime`, `OR` …) sorguya şablon ekler. Operatörler motorlara olduğu gibi iletilir.
- **Zaman penceresi**: Tüm zamanlar / 24 saat / Hafta / Ay / Yıl. `buildUrl` bunu motorun
  kendi parametresine çevirir — Google `tbs=qdr:*`, DuckDuckGo `df=*`, Brave `tf=*`,
  Hacker News `numericFilters=created_at_i>`.
- **Derin arama**: Seçili motorların üzerine iki tur ekler — ilk genel motorda tam ifade
  eşleşmesi (`"sorgu"`, en az iki kelime ve alıntı yoksa) ve seçili değilse **Google
  Scholar + arXiv**. Önizleme her satırın rolünü (`birincil` / `tam ifade` / `akademik`)
  ve gerekçesini gösterir; gömülü modda her adım ayrı sekmede açılır.
- **Yerel eşleşmeler ve arşiv**: Yazdıkça kayıtlı bağlantılar taranır (başlık/adres/grup/
  etiket, tüm kelimeler eşleşmeli) ve son 30 arama `novus-data.json → searchLog`
  içinde saklanır; arşivden tek tıkla sorgu + zaman + derin + motor seçimi geri yüklenir.
- **Yeni motorlar** (+10): Yandex, Kagi, Marginalia, Google Scholar, arXiv, PubMed,
  Hacker News, PyPI, crates.io, Phind; `bilim` kategorisi eklendi, HN/PyPI/crates
  `kod` ön ayarına dahil.

## Başlangıç yöneticisi (0.5.0)

`src/main/startup.js` beş Run kaynağını (HKCU/HKLM Run, RunOnce, WOW6432Node) ve iki
Başlangıç klasörünü okur. Windows'ta "devre dışı" bilgisi `Explorer\StartupApproved\...`
altında 12 baytlık `REG_BINARY` değeridir (`02…` açık, `03…` kapalı); yönetici bu değeri
çevirir, Run değerine dokunmaz:

1. `RunOnce` girdileri tek seferlik olduğu için reddedilir.
2. `HKLM` girdileri yönetici izni istediği için reddedilir (satır kilitli rozetle görünür).
3. Değişiklikten önce `%APPDATA%\Novus\backups\startup` altına ilgili anahtarın `.reg`
   dışa aktarımı + önceki baytları tutan `.json` kaydı yazılır; bildirim yedeğin adını söyler.
4. Arayüzde her satırda anahtar, komut kopyalama, HKCU/HKLM + slot rozetleri ve
   "Tümünü göster" katlaması vardır; değişiklik iyimser yansıtılıp tarama tazelenir.

## Süreç yöneticisi ve oyun güçlendirme (0.5.0)

- `src/main/procs.js` PowerShell `Get-Process` ile bellek kullanımına göre ilk 70 süreci
  (ad, PID, MB, CPU, öncelik sınıfı) döndürür; arayüzde arama ve "daha fazla göster" vardır.
- **Öncelik**: Normal / Normal üstü / Yüksek (`ProcessPriorityClass`); kendi süreci ve
  PID ≤ 4 reddedilir, hata PowerShell mesajıyla bildirilir.
- **Sonlandırma**: arayüz onay diyaloğu açar; main tarafı `confirm: true` olmadan, kendi
  sürecini, PID ≤ 4'ü ve kritik Windows süreçlerini (csrss, lsass, dwm, explorer, svchost …)
  reddeder; `taskkill /PID … /F` sonrası bellek kazancı bildirilir.
- **Oyun anahtarları**: `setGameToggle` yalnızca `gameMode` (AutoGameModeEnabled +
  AllowAutoGameMode), `gameDvr` (GameDVR_Enabled) ve `appCapture` (AppCaptureEnabled)
  HKCU değerlerini yazar; her yazımdan önce `backups/boost` altına JSON yedeği alınır.
  `HwSchMode` HKLM'de kaldığı için salt okunur rozetle gösterilir.

## Uygulama ve oyun başlatıcı (0.5.0)

`src/main/apps.js` iki Başlat menüsü ağacını (`%APPDATA%` + `%ProgramData%`) tek
PowerShell/COM geçişiyle çözer (`.lnk` hedefi + argüman, `.url` adresi) ve Steam'in
`libraryfolders.vdf` + `appmanifest_*.acf` dosyalarından kurulu oyunları bulur; sonuç 60 sn
önbellekte tutulur. Kaldırıcı/belge kısayolları elenir.

- Arayüz (Hızlı Başlat): arama, favori yıldızı (`settings.launchFavorites`, kalıcı),
  `Tümünü göster`, "Yeniden tara", kaynak rozeti (`Başlat` / `Steam`) ve grup adı.
- `openApp(id)` yalnızca taramadan gelen kimlikleri kabul eder: kısayolun hâlâ Başlat
  menüsü köklerinden birinde ve diskte olduğunu doğrular, `.url` için yalnızca
  `http(s)/steam` şemalarına izin verir, Steam oyunlarını `steam://rungameid/<appid>`
  ile açar. Renderer hiçbir zaman yol göndermez.

## Sekme sıralama ve orta tık (0.5.0)

- `TabManager.reorder(ids)` sırayı günceller; bilinmeyen kimlikler yok sayılır, listede
  olmayan sekmeler göreli sırasıyla sona eklenir ve `tabs:changed` yayınlanır.
- `TabStrip` / `TabRail` (pill, bağlı, kompakt, dikey) HTML5 sürükle-bırak ile sıralanır:
  sürüklenen sekme soluklaşır, hedef sekme halkayla işaretlenir, bırakınca `onMove`
  listeyi iyimser güncelleyip `tabs.reorder` çağırır.
- Orta tık (`auxclick`, button 1) sekmedeki kapatma düğmesiyle aynı yolu izler;
  Değiştirici yapısındaki satırlar da orta tıkla kapanır.

## Motor yönetimi (0.6.0)

Ayarlar → **Arama motorları** kartı kataloğu (30 gerçek + 1.4.5/1.5.0'da gelen 54 kapılı satır)
düzenlenebilir kılar:

- **Ekle**: `Motor ekle` diyaloğu kimlik, görünen ad, şablon (`{q}` imleci ya da otomatik
  `?q=` eki), kısayol, kategori ve renk alır; yazarken örnek sorguyla **hedef URL önizlemesi**
  gösterir. Yeni motor oturum seçimine de eklenir.
- **Düzenle**: her satırda ad, şablon, kategori, kısayol ve renk (renk seçici) yerinde
  değiştirilir; satır değişince ✓ düğmesi marka rengine döner ve yalnızca değişiklik
  kaydedilir. `preset` gibi gizli alanlar korunur.
- **Aç / kapat**: satırdaki anahtar motorun **varsayılan açık** durumunu (`enabled`)
  kalıcı olarak değiştirir; "kapalı" rozeti Pasif motorları işaretler.
- **Kaldır + geri al**: satır silinince toast'taki **Geri al** motoru aynı alanlarıyla geri
  yükler. **Varsayılan** düğmesi onay diyaloğu ardından kataloğun 84 satırını geri getirir;
  +18 kapısı kapalıysa dönen liste yine 30 satırdır (satırlar depoda durur, ekran görmez).
- **+18 satırları** (1.4.5): kapı kapalıyken tabloda hiç belirmez, açıkken her yetişkin satırında
  kırmızı **+18** rozeti durur ve kategori filtresinde `yetişkin` seçeneği görünür. Kartın
  başlığındaki **+18** düğmesi de aynı kapıdan geçer (aşağıya bkz. `## 1.4.5`).
- **Doğrulama `src/main/engines.js → validateEngine`**: kimlik 2–24 karakter (küçük harf,
  rakam, tire), şablon yalnızca `http(s)://`, ad 1–40 karakter, kısayol 1–12 karakter;
  kimlikler ve `!kısayol`lar **tek isim alanını paylaşır**, çakışmalar reddedilir.
  Kısmi güncellemeler (`{ id, enabled }`) kayıtlı motorla birleştirilerek doğrulanır.
- Kart 12'şer satır gösterir (arama tüm listeyi tarar); başlıktaki sayaç motor / varsayılan
  açık / oturumda seçili sayılarını verir.

## Disk alanı haritası (0.6.0)

`src/main/disk.js` + `src/renderer/pages/DiskPage.jsx` + `src/renderer/lib/treemap.js`:

- **Sürücüler**: `Win32_LogicalDisk` (CIM) sabit diskleri toplam/boş/yüzde ile listeler;
  CIM yoksa `fs.statfs` yedeğine düşer.
- **Tarama**: hedef klasörün doğrudan çocukları ölçülür — dosyalar `stat`, klasörler
  eşzamanlı 6 işçiyle özyinelemeli taranır. Symlink / junction gibi **reparse noktaları
  hiç izlenmez** (klasik `Application Data` döngüsü taramayı kilitleyemez).
- **Bütçe**: varsayılan 9 sn / 200.000 girdi (en çok 60 sn / 1.000.000). Süre ya da girdi
  tükenirse o kalem `partial`, tarama `truncated` işaretlenir; arayüz `~` ve "kısmi tarama"
  rozetiyle dürüstçe söyler. Yol doğrulaması: mutlak, var olan bir klasör olmalı.
- **Treemap**: `squarify()` (Bruls ve ark., bağımlılık yok) ilk 36 kalemi + kalanların
  toplamı olan "Diğer" kutusunu 1000×340 sanal alanda yerleştirir; kutular yüzdeyle
  ölçeklenir, böylece pencere/kaydırma çubuğu değişimi taşmaya yol açamaz. Etiketsiz
  kılçıklar padding/border almaz (border-box asla padding'inden ince olamaz).
- **Etkileşim**: sürücü kartı → tarama; harita kutusu / liste satırı → klasörün içine in;
  kırıntı yolu ve **Yukarı** ile geri dön; dosya satırında **Göster** gezginde açar.
  "Klasör seç" yerel klasör seçiciyi açar, **Yenile** aynı yolu tazeler.

## Grafik sürücüsü algılama (0.6.0)

`src/main/gpu.js` `Win32_VideoController` kayıtlarını okur, Microsoft Basic adaptörünü eler
ve her kart için üretici, sürüm, tarih, yaş ve durum üretir:

- **Üretici**: PCI kimliği (`VEN_10DE` / `VEN_1002` / `VEN_8086`) ya da ad üzerinden
  NVIDIA / AMD / Intel / Diğer. Arayüz her üreticinin **gerçek logosunu** (`simple-icons`
  nvidia, amd, intel) renkli plakada gösterir.
- **Sürüm**: NVIDIA `31.0.15.5222` → `552.22` (son 5 hane); `nvidia-smi` kuruluysa onun
  verdiği pazarlama sürümü tercih edilir. AMD/Intel Windows sürümü olduğu gibi gösterilir.
- **Durum (tarih tahmini)**: ≤ 180 gün "güncel görünüyor", ≤ 365 gün "kontrol et",
  > 365 gün "güncelleme önerilir", tarih yoksa "bilinmiyor". Kesin kaynak için kart
  üreticinin sürücü sayfasını açar (`sys.openExternal`, yalnızca https).

## Oyun profilleri (0.6.0)

`src/main/profiles.js` kuralları `novus-data.json → profiles` içinde tutar (en fazla 20)
ve yalnızca **etkin profil varsa** 5 saniyede bir yoklar:

1. **Doğrulama**: ad 1–50 karakter; süreç adı yalnızca dosya adı (yol/`..` yasak,
   `.exe` kırpılır, 1–60 karakter, `a-z0-9 ._-`); öncelik Normal / Normal üstü / Yüksek.
2. **Etkinleştirme**: çalışan eşleşen her PID için `procs.setPriority` çağrılır, olay
   `profileLog`'a yazılır (tekrar uygulanmaz). `boostDvr` açıksa ve Game DVR açıksa
   `procs.setGameToggle` ile (JSON yedeği alınarak) kapatılır.
3. **Çıkış**: profil süreçlerinin tümü kapanınca etkin küme boşalır; DVR yalnızca bu
   eylem tarafından kapatıldıysa yeniden açılır ve günlüğe "restore" düşer.
4. **Arayüz**: ekle / düzenle / sil, etkin anahtarı, "Şimdi uygula" (çalışan yoksa
   anlaşılır hata), canlı **aktif** rozeti (4 sn'lik durum yoklaması) ve son olaylar.
   Diyalogdaki "Uygulama listesinden seç" Başlat menüsü kısayolundan süreç adını tahmin eder.

## Zamanlanmış temizlik (0.6.0)

`src/main/schedule.js` Windows Görev Zamanlayıcı'ya `NovusHaftalikTemizlik` görevini ekler:

- **Görev tanımı**: yerelleştirilmiş `/SC WEEKLY /D …` anahtarları yerine **Task Scheduler
  XML**'i (UTF-16LE + BOM) yazılıp `schtasks /Create /XML … /F` çağrılır; böylece Türkçe
  Windows'ta da gün/saat doğru kurulur. Haftalık bir `CalendarTrigger`, `InteractiveToken`,
  `LeastPrivilege`, `StartWhenAvailable`, `IgnoreNew` içerir. `queryTask` XML'i geri okuyup
  günü saati, sonraki çalışmayı ve komutu raporlar; `--selftest` altında görev kurma/silme
  reddedilir (gerçek görev asla oluşturulmaz).
- **Başsız çalışma**: `Novus.exe --scheduled-clean` (geliştirmede `electron . --scheduled-clean`)
  tek örnek kilidini atlar, pencere açmadan çalışır ve sıfır/hatalı çıkış koduyla biter.
- **Güvenli kapsam**: `safeTargets()` yalnızca **düşük riskli, yönetici gerektirmeyen,
  `special` olmayan** hedefleri seçer — Geri Dönüşüm Kutusu, Windows Temp ve Update önbelleği
  asla dahil değildir. `--selftest` altında ek olarak yalnızca `selftest-` id'leri geçer.
- **`.reg` yedekleri**: her çalıştırmada başlangıç anahtarları (HKCU/HKLM Run, RunOnce,
  WOW6432Node Run, StartupApproved) `userData/backups/scheduled/<YYYYMMDD-HHMMSS>/` altına
  `.reg` olarak dışa aktarılır; en yeni 6 set saklanır, eskiler budanır. Budama **yalnızca
  kendi damga biçimindeki klasörleri** sayar — yedeği içe aktarma aynı köke
  (`backups/imported`) yazdığı için karışmaz.
- **Arayüz**: gün + saat seçicileri, **Haftalık görev kur / güncelle**, **Kaldır**,
  **Şimdi çalıştır** (aynı rutin elle, onay bayrağıyla) ve son 10 çalıştırmanın günlüğü
  (`scheduleLog`: kaynak, kazanılan alan, dosya, `.reg` sayısı).

## Tarayıcı tam ekranı + sekme menüsü (0.7.0)

Sekme şeridindeki **Tam ekran** düğmesi pencereyi Windows'un gerçek tam ekranına alır:

- **Sekmeler kalır**, kenar çubuğu ve üst çubuk **tamamen** gizlenir; adres satırı, yapı
  seçici ve "dışa gönder" erişilebilir durumda kalır.
- Sol üstteki **küçük geçici aç düğmesi** (`data-sidebar-peek`) kenar çubuğundan çıkmadan
  gezinmeyi sağlar: tıklayınca ray karartmalı bir katman olarak açılır, dışına tıklamak veya
  `Esc` kapatır. Tam ekrandan çıkış aynı düğme, `Esc` veya `F11` ile olur.
- Ray açılırken gömülü sayfa **ayırlır** (`tabs.detach`): `WebContentsView` Windows'ta her
  zaman DOM'un üstünde çizildiği için ayırmayınca ray **sayfanın altında kalıyor** ve
  görünmüyordu. Katman kapanınca görünüm geri bağlanır. Rail bu katmanda **etiketli ve tam
  genişlikte** çizilir (`forceExpanded`) — simge şeridi sayfanın üstünde işe yaramaz.
- Düğme ilk sekmenin simgesinin üstüne çizmesin diye tam ekranda sekme şeridi sola bir
  **pay bırakır** (`p-1.5 pl-9`); `npm run shot fullscreen` bu boşluğu fotoğrafla doğrular.
- **Durum tek kaynakta**: `src/renderer/lib/fullscreen.js` (`useSyncExternalStore`) ana
  sürecin gönderdiği `novus:fullscreen` olayını kabuğa ve tarayıcı sayfasına aynı anda
  taşır; prop drilling yoktur, rota değişimi durumu bozmaz.
- **Tuzak**: bu Electron derlemesi `setFullScreen()` ile pencereyi büyütüp `isFullScreen()`
  `true` döndürürken **`enter-fullscreen` / `leave-fullscreen` olaylarını hiç yaymıyor**.
  Kabuk bundan habersiz kalıp tam ekran içinde kenar çubuğunu çizmeye devam ediyordu. Çözüm:
  durum olaydan değil **pencereden okunur** — düğme yanıtındaki `on` değeri uygulanır ve
  `resize` her değişimde `win.isFullScreen()` yeniden kontrol edilir (native `Esc` ve menüdeki
  `F11` de bu yolla yakalanır). Selftest bunu düğmeye gerçekten tıklayarak doğrular.
- **Sekme sağ tık menüsü**: Sekmeye geç · Sekmeyi kopyala · Adresi kopyala · Dış tarayıcıda aç
  · Sekmeyi kapat · Diğerlerini kapat. Menü DOM katmanı olarak çizilir ve global overlay
  sayacına (`src/renderer/lib/overlay.js`) kaydolduğu için gömülü görünüm geçici olarak
  kenara alınır — menü sayfanın altında kalmaz.

## Grafik sürücüsü çevrimiçi denetimi (0.7.0)

`gpu.online()` NVIDIA için üreticinin güncel sürüm listesini çeker, `parseNvidiaLatest()`
listeyle sürüm numarasını ayıklar ve `compareVersions()` yerel sürümle karşılaştırır:

- Eşleşme **üretici + mimari (x64) + dal** üzerinden çözülür (ör. Game Ready 552.22),
  yanlışlıkla Studio/Notebook sürümü önerilmez.
- Ağ kapalıysa, istek zaman aşımına uğrarsa veya yanıt biçimi değişirse **kart eski hâline
  döner** (tarih tabanlı tahmin + üretici sayfası bağlantısı); hata kullanıcıye kuru bir
  kırmızı satır olarak değil, "çevrimdışı" notuyla gösterilir.
- Denetim yalnızca **okuma** yapar — sürücü indirilmez, hiçbir şey çalıştırılmaz.

## Oyun profili otomatik algılama (0.7.0)

`profiles.detect()` çalışan pencereleri + yüklü uygulama kayıtlarını tarar ve
`classifyGameCandidates()` ile aday üretir (saf fonksiyon, selftest kumandasıyla doğrulanır):

- `KNOWN_GAMES` tablosu (cs2, valorant-win64-shipping, minecraft.windows, …) güveni **100**
  yapar; bilinmeyenlerde `(2015)` tarzı yıl eki ve pencere başlığı puanlanır.
- Tarayıcı, Discord, launcher, `explorer` gibi **penceresi olan ama oyun olmayan** süreçler
  `NON_GAME` listesiyle elenir; zaten profili olan süreçler gösterilmez.
- Aday panelindeki tek tık: önerilen ad + süreç + öncelik seviyesiyle profili açar. Tarama
  salt okurdur; süreçlere dokunulmaz.

## Yedek içe/dışa aktarma ve sistem raporu (0.7.0)

Ayarlar sayfasındaki **Yedekleme & rapor** kartı: 

- **Dışa aktar** (`backup.exportBackup`): ayarlar, profiller, bağlantılar, motorlar ve
  zamanlanmış temizliğin `.reg` yedekleri **tek JSON** dosyasında toplanır; `format` +
  `version` + `createdAt` alanlarıyla ileride okunabilir kalır.
- **İçe aktar** (`backup.importBackup`): `validateBackup()` biçimi/alanları denetler,
  onay diyaloğundan sonra mevcut durum **otomatik saklanır** ve yazım tek `store.update()`ta
  atomik yapılır; bozuk dosya hiçbir şeyi değiştirmez. Geri yüklenen `.reg` setleri
  `userData/backups/imported/` altına yazılır (son 3 set) — `backups/scheduled` ile
  paylaşılsa, o kökü budayan zamanlayıcı **az önce yazdığı gerçek anlık görüntüyü silerdi**
  (`imported-…` ada, sayısal damgalardan sonra sıralanır).
- **Sistem raporu** (`report.buildMarkdown`): makine, sürücü, batarya/disk, ağ ve profil
  özetini tek `.md` yapar. `writeReport()` **yalnızca mutlak yolu** kabul eder ve
  yazma hedefini kullanıcı klasörüyle sınırlar.

## Donanım sağlığı (0.7.0)

Disk Haritası sayfasındaki kart salt okur CIM sorgularıyla çalışır (`health.healthScan`):

- **Batarya**: `Win32_Battery` + `BatteryLifeInputs` (tasarım vs dolu kapasite) → yıpranma
  yüzdesi ve `iyi / izleyin / kritik` notu. Masaüstünde "batarya yok" satırı gösterilir.
- **Diskler**: `Win32_DiskDrive` durumunu, `Get-PhysicalDisk` ise **SSD/HDD** ayrımını verir.
  `Win32_DiskDrive.MediaType` değeri SSD'ler için de "Fixed hard disk media" olduğundan
  tek başına **kullanılmaz**; eşleştirme model adına göre yapılır ve eşleşme yoksa sürücü
  "Disk" (bilinmiyor) olarak kalır — yanlış tahmin yerine dürüst bilinmeyen.
- **TRIM**: `fsutil behavior query DisableDeleteNotify`; `0` → açık, `1` → kapalı, okunamazsa
  "bilinmiyor". Yalnızca **okuma** yapılır, ayar değiştirilmez.

## Ağ teşhisi (0.7.0)

Performans sayfasındaki kart Windows'un `ping.exe` / `tracert.exe` yardımcı programlarını
çalıştırır; Novus yalnızca ölçer: 

- `sanitizeHost()` yalnızca çıplak anahtar adını/geçerli IPv4'ü geçirir; boşluk, `;`, `&&`,
  bayrak taşıyan girdiler **reddedilir** ve komut satırına hiçbir zaman ham metin gitmez.
- Çıktı **yerelden bağımsız** ayrıştırılır: Türkçe `%0 kayb` (yüzde önce) ile İngilizce
  `0% loss`, ondalık virgül (`12,4ms`), tamsayı özet satırları (`Minimum = 0ms`) ve
  `time<1ms` / `zaman<1ms` biçimleri. Windows'un kendi özeti tercih edilir, tek tek
  yanıtlar yedek olarak kullanılır.

## Oyun kütüphanesi (0.7.0)

Hızlı Başlat sayfasındaki kart `apps.games()` ile Başlat menüsü + Steam oyunlarını listeler:
arama, tek tıkla **Başlat** ve **Profil** (oyunu hızlandırma sayfasındaki profil formuna
ön-dolu olarak taşır). Salt okur tarama; yeni bir şey kurulmaz.

## Sistem tepsisi, sekme ayırma, haftalık rapor (0.8.0)

### Sistem tepsisi

`src/main/tray.js`: **Kapat** artık uygulamayı öldürmez, Novus'u bildirim alanına park eder —
açık sekmeler, gömülü oturumlar ve sayfa durumları olduğu gibi kalır.

- **Menü şablonu saf bir fonksiyondur** (`menuTemplate`), bu yüzden `--selftest` gerçek bir
  tepsi oluşturmadan her satırı okuyup tıklama işleyicilerini çağırabilir. Satırlar:
  *Novus penceresini aç* · *Performansı hızlandır* · *Yeni sekme aç* ·
  *Sistem raporu oluştur* · *Kapatınca tepside bekle* (onay kutusu) · *Çıkış*. Bir eylem
  hata fırlatsa bile ana süreç çökmez (`buildMenu` her tıklamayı sarar).
- **Karar saf bir öncül**: `shouldHideOnClose({ quitting, trayReady, setting })`. Üçü birlikte
  doğruysa pencere yalnızca **gizlenir**. **Tuzak**: `app.quit()` çağrılmadan önce
  `markQuitting()` çağrılmazsa kapanış tepsiye takılır ve süreç arka planda yaşar — bu yüzden
  `before-quit` hem işareti koyar, hem tepsisini söndürür, hem de ayrı pencereleri kapatır.
- Tepsi simgesine **tek tıklama** pencereyi geri getirir (`show()` + `focus()`); menü
  eylemleri pencereyi açtıktan sonra kabuğu yönlendirmek için zaten var olan
  `menu:invoke → menu:navigate` kanalını kullanır, yeni bir köprü yazılmadı.
- **Bildirim** oturum başına bir kez, sonra en fazla **7 günde bir** gelir; son gösterim
  zamanı `novus-data.json` içindeki `trayHintAt` damgasında durur.
- **Ayarlar → Sistem tepsisi** kartı tepsinin gerçekten var olup olmadığını
  (`tray:status.ready`) bildirir; "Şimdi tepsiye küçült" bu yüzden yalnızca tepsi hazırsa
  açık kalır. `settings:set` içinde `closeToTray` görüldüğünde menü yeniden kurulur
  (`refreshTrayMenu`), böylece onay kutusu ile anahtar hiç ayrışmaz.

### Sekme ayırma (tear-off)

Sekmeyi şeritten **aşağıda beliren bırakma alanına** sürüklemek, o sekmenin
`WebContentsView`'ını **yeni** bir `BrowserWindow`'a taşır; sayfa **yeniden yüklenmez**:

1. Görünüm Novus penceresinden alınır (`contentView.removeChildView`),
2. yeni pencerenin `contentView`'ına eklenir ve **iç alan kutusuna** göre boyutlanır
   (`resize` olayı da aynı `#fitTo`'yu çağırır),
3. odak komşu sekmeye geçer, `snapshot().tabs[].detached` kabuğa akar ve şeritte rozet
   belirir (beş yapının hepsinde),
4. `reattachToMain()` görünümü geri taşır, ayrı pencereyi kapatır ve `view.setBounds()`
   ile Novus'un sayfa alanına oturtur.

- **Çok ekranlı çalışma**: yeni pencere, bırakma anındaki **ekran koordinatına**
  (`screenX/screenY`) en yakın monitörde açılır; menüden ayrılırken imlecin altı kullanılır.
- Ayrı pencere **kendi kısayollarını** (`Ctrl W`, `F5`, `Alt ←/→`) ve **kendi sağ tık
  menüsünü** taşır — Novus'un DOM şeridi o pencerede çizilmediği için.
- **Tuzak (geri alma sekmeyi kapatıyordu)**: `reattachToMain()` kendi penceresini
  kapattığında `closed` olayı tetiklenir ve o olay normalde "sekme kapatıldı" demektir.
  Ayırma haritasındaki kayıt **önce silinir** ve olayda `detached.get(id) !== child` kimlik
  kontrolü yapılır; bu olmazsa sekmeyi geri almak onu hemen silerdi.
- **Tuzak (bırakma alanı hiç çalışmıyordu)**: `WebContentsView` DOM'un üstünde çizildiği
  için sürükleme olaylarını o yutar. Alan bu yüzden sağ tık menüsüyle **aynı overlay
  kaydını** (`useOverlay(…, 'tab-menu')`) kullanır: sürükleme başladığında görünüm ayırlır,
  alan görünür ve tıklanabilir olur.
- Simgedeki rozet ayrı pencereyi gösterir; sağ tık menüsü "Yeni pencereye ayır" / "Novus'a
  geri al" satırını duruma göre değiştirir, komut paletinde *Aktif sekmeyi yeni pencereye
  ayır* bulunur.
- `--selftest` ve `--shot=` altında ayrı pencere **gizli** açılır (`isQuiet()`): kanıtlar
  pencere sayısından ve `view.getBounds()` ↔ `child.getContentBounds()` karşılaştırmasından
  okunur, ekranda pencere titremesi olmaz.

### Otomatik haftalık rapor

`schedule.runScheduled()` temizlik ve `.reg` yedeği adımlarından sonra aynı işin ikinci
yarısını yapar: `exportWeeklyReport()`.

- `settings.weeklyReport` kapalıysa `{ skipped: true }` döner ve **hiçbir dosya yazılmaz**;
  anahtar Zamanlanmış temizlik kartındadır (`data-weekly-toggle`).
- Rapor `userData/reports/novus-rapor-YYYYMMDD-HHMM.md` adıyla yazılır. Ad **sabit
  genişlikte damga** taşıdığı için sözel sıralama kronolojik sıralamayla aynıdır ve sürgü
  (`REPORT_KEEP = 6`) eskileri budar — 0.7.0'daki `imported-…` yedek hatasının tersine.
- Rapor **bonustur**: yazılamazsa `reportError` günlük satırına işlenir, temizlik çalışması
  yine `ok` kalır. Günlük satırında rapor dosyası rozet olarak görünür.
- Aynı eylem tepsi menüsünden ve komut paletinden (*Sistem raporu oluştur*) `report.auto()`
  ile tek tıkla çalışır; bildirim dosyaya tıklayınca klasörde gösterilir.

## Arayüz dili, güncelleme akışı, klavyeyle ayırma (0.9.0)

### Arayüz dili (i18n)

- Sözlük `src/shared/locales/{tr,en}.json`: **1643 anahtar**, iki dilde aynı anahtar kümesi ve
  aynı `{yerTutucu}` adları. Aynı dosya **hem ana süreçte** (`require`) **hem arayüzde**
  (`@shared` alias → Vite) okunduğu için çevirinin iki yere yazılması — yani sapması — mümkün
  değil; `--selftest` anahtar ve yer tutucu eşitliğini zaten bu yüzden tarıyor.
- Ana sürecin sözlüğü `src/main/lang.js`, arayüzünki `src/renderer/lib/i18n.js`. Arayüz,
  modül düzeyindeki dil işaretine `useSyncExternalStore` ile abone olur; `lib/store.jsx`'i
  çağırsaydı ikisi arasında ESM döngüsü oluşurdu.
- `t()` **çizildiği dilde** kalır (React kapanışı), bu yüzden dil değişim bildirimi `tNow()` ile
  yazılır — aksi halde "Arayüz dili: English" cümlesi Türkçe çıkıyordu.
- İlk açılışta `LanguageGate` sorar ve cevap `settings.langAsked` ile kalıcılaşır. Sistem yeri
  yalnızca **öneri** olarak gösterilir (`lang.systemDetected`); varsayılan hep Türkçe'dir.
- `settings.lang` yazıldığında kabuk React üzerinden yeniden çizilir, **yerel menü ve tepsi
  menüsü çizilmez**: onların canlı bağlayıcısı olmadığı için `settings:set` kolu
  `refreshAppMenu()` + `refreshTrayMenu()` çağırır.

### Güncelleme akışı

- `src/main/update.js` tek bir kaynak sırasıyla çalışır: **manifest adresi** → **GitHub deposu**
  → **yerel klasör**. Üçü de boşken hiçbir ağ isteği yapılmaz (`reason: 'not-configured'`);
  boş sayılan değer kırpıldıktan sonra belirlenir, yani tek bir boşluk karakteri kaynağı
  "dolu" yapmaz.
- Depo alanının **varsayımı `Efe113/NovusPC`** olarak paketlenir (`store.js`), çünkü kartın
  bakacağı yer ürünün kendi public release beslemesidir. İstek `Authorization` başlığı **taşımaz**,
  yani özel (private) bir depo `404 → reason: 'http'` verir; kimlik doğrulamalı okuma bilinçli olarak
  desteklenmez. Adlandırılmamış bir kaynak hiçbir isteği tetiklemez: denetim yalnızca karttaki
  "Yenilikleri denetle" ile yapılır.
- Yerel klasör ağı hiç denemez: `latest.yml / latest-mac.yml / manifest.json / update.json`
  aranır, yoksa klasördeki en yeni `exe|msi|zip|dmg|AppImage` adındaki sürüm numarasından
  okunur — ağsız denetimin yolu budur.
- **Bildirilen sağlamanın biçimi iki kaynakta farklıdır**: electron-builder `latest.yml` içine **etiketsiz
  base64 sha512** yazar, GitHub Releases ise asset başına **`sha256:<hex>`** bildirir (algoritma
  adı ve iki nokta ile). `readDigest()` etiketi ayırır, `hashAlgo()` hangi algoritmanın
  hesaplanacağını söyler ve indirme sırasında iki hash birlikte koşar. Etiket yok sayılıp
  GitHub'ın özetini sha512 ile kıyaslarsan (bu düzeltmeye kadar olan hata buydu) GitHub üzerinden
  inen **sağlam** bir kurulum paketi sağlama hatasıyla reddedilir. Bilinmeyen bir algoritma sha512'ye
  düşer ve
  tutmaz — yani doğrulanamayan paket **geçmez**, "digest yok" sayılmaz.
  `digestMatches()` üç biçimi de (hex, base64, dolgusuz base64) kabul eder. Bildirilen sağlama
  boşsa doğrulama `true` döner (kaynak hiç digest vermemiş olabilir).
- İndirme `userData/downloads/` altına yazar ve `update:progress` ile
  `start → progress → done` olayları yayar (`progress` gerçek bayt sayacıdır: `received/total/percent`).
  Sağlama tutmazsa `checksum` fazı gelir, paket **indirilmiş sayılmaz** ve kurulum açılmaz.
- Kurulum **iki hareket ister**: önce onay kutusu (`settings.updateArmed`), sonra
  "Kurulumu başlat". `install({ confirm: true })` dışındaki her çağrı `unconfirmed` döner;
  paket `.exe/.msi` değilse `not-executable`, hiç indirilmemişse `not-downloaded`. Onay anahtarı
  her kurulumdan sonra söner, böylece bir sonraki sürüm tekrar sorar.
- **Tuzak (bozuk paket ana süreci çökertiyordu)**: `spawn()` başarısız olduğunda hata
  `child`'ın `error` olayıyla gelir ve dinleyici yoksa bu bir yakalanmamış istisnadır.
  Kurulumdan sonra 700 ms'lik bir bekleme penceresi açılır; hata orada
  `{ ok: false, reason: 'spawn' }`e çevrilir.
- Novus **kendi kendini kapatmaz**: kurulum başlatılınca bildirim gelir, uygulama açık kalır ve
  kullanıcı kapatıp paketin açmasını bekler. 1.0.0'da buna **kapanışa alma** yolu eklendi —
  ayrıntısı `## Paketleme, kapanışta kurulum, sekme oturumu, derin çeviri (1.0.0)`.

### Klavyeyle sekme ayırma

- `Ctrl Shift D` aktif sekmeyi ayırır, ikinci basış geri alır (`tabs.toggleDetach`). Aynı eylem
  yerel menü kısayolunda (`menu:toggleDetach`) ve komut paletinde de var: **üç kapı, tek iş**.
- Sürükleme `WebContentsView`'ın DOM'un üstünde çizilmesi nedeniyle her koşulda çalışmaz;
  klavye yolu bu yüzden eşdeğer bir yedek değil, aynı yeteneğin erişilebilir yarısıdır.
- Yön, bildirimiyle söylenir (`detach.done` / `detach.reverted`); ayırılmış sekmenin kendi
  penceresi vardır, geri alınca görünüm Novus'un sayfa alanına `setBounds()` ile oturur.

## Paketleme, kapanışta kurulum, sekme oturumu, derin çeviri (1.0.0)

### Paketleme (`electron-builder`)

- Yapılandırma `package.json` içindeki `build` bloğudur: `appId: com.novus.control`,
  `productName: Novus`, `asar: true`, çıktı klasörü `release/`. İki hedef de **x64**:
  `nsis` (kurulum) ve `portable` (tek dosya).
- `files` listesi bilinçli olarak dar: `src/**/*`, `dist/renderer/**/*`, `build/*.png`,
  `package.json` ve **`!node_modules/**`**. Arayüz bağımlılıkları (Radix, sonner,
  framer-motion) Vite ile `dist/renderer/assets/novus.js` içine derlendiği, ana süreç de
  yalnızca Node/Electron yerleşik modüllerini kullandığı için asar'ın içinde
  `node_modules` yoktur — paket bu haliyle küçüktür ve hiçbir bağımlılık sürücüsü taşımaz.
- **`asarUnpack: ["src/main/win/**"]`**: yükseltilmiş temizleme yardımcısı
  `clean-elevated.ps1` bir dosya yoluyla `powershell -File`'a verilir; asar'ın içindeki bir
  sanal yol PowerShell'e görünmez. Bu satır eksik olursa yönetici adımı paketlenmiş
  sürümde sessizce bozulur.
- NSIS davranışı: `oneClick: false` (klasör seçilebilir), `perMachine: false` (yönetici
  istemez, `%LOCALAPPDATA%`'a kurar), `createDesktopShortcut` + `createStartMenuShortcut`
  ve ikisinde de `shortcutName: Novus`. Kaldırma listesi de `Novus` adını görür
  (`uninstallDisplayName`). Paket adları sabitlenmiştir: `Novus-Setup-${version}.${ext}` ve
  `Novus-Portable-${version}.${ext}` — güncelleme akışı sürüm numarasını dosya adından da okur.
- **İmza**: `win.signtoolOptions` zaman damgası sunucusunu sabitler
  (`timestamp.digicert.com`), böylece imza sertifika süresi dolunca da doğrulanabilir kalır.
  Sertifikanın kendisi **depolanmaz**: `CSC_LINK` / `CSC_KEY_PASSWORD` ortamda varsa
  `npm run dist` imzalar, yoksa imzasız çıkar.
- `dist` / `dist:portable` / `dist:dir` satırlarının üçü de önce `build:renderer`, sonra
  `check:dist` çalıştırır. **`check:dist` var olma sebebi**: bir kullanıcı paketlenmiş
  uygulamayı açtığında `A JavaScript error occurred in the main process … SyntaxError:
  Unexpected token ':'` gördü — `app.asar` yazımı yarıda kalmıştı. "Dosya var" sağlamak
  yeterli değil; denetim asar'ı **gerçekten açar** ve içinden `package.json` ile
  `src/main/index.js` okur, asar içindeki sürümün kaynakla aynı olduğunu doğrular,
  `release/` altındaki kurulum dosyalarının adında sürümün geçtiğini, `MZ` başlığıyla
  başladığını ve 1 MiB'den büyük olduğunu denetler, `latest.yml` sürümünü karşılaştırır ve
  PowerShell `Get-AuthenticodeSignature` ile imza durumunu **bilgi olarak** yazar (imzasız
  olmak bir hata değildir, ama bilinmelidir).
- **Yayın hedefi `build.publish` içinde yazılı** (`provider: github`, `Efe113/NovusPC`), ama
  `dist`, `dist:portable` ve `dist:dir` satırları `--publish never` taşır — yani yerel bir
  paketleme hiçbir şeye dokunmaz. Yükleme bilinçli bir adımdır: `npm run dist:publish`
  (`--publish always`, token `GH_TOKEN`/`GITHUB_TOKEN` ortamdan gelir).
- **`latest.yml` artık üretiliyor**: publish hedefi tanımlı olunca electron-builder kurulumun
  yanına manifesti de yazıyor, `check:dist` de içindeki sürümü paketle karşılaştırıyor.
  Kartın üç kaynağı da çalışmaya devam eder: `updateRepo` doğrudan release'in kendisine,
  `updateUrl` bu manifeste, `updateDir` yerel klasöre bakar.
  Denenen şey: `publish: null` iken `--publish never` config'deki `null`'ı geçersiz
  kılamıyordu ve manifest hiç yazılmıyordu.
- **Yayınlanmış beslemeye karşı doğrulandı**: `v1.0.0` etiketi, `Novus-Setup-1.0.0.exe` ve
  `latest.yml` bu depoda public release olarak yayımlandı. Sıfır profille açılan bir kabukta kartın
  Depo alanı `Efe113/NovusPC` dolu gelir; "Yenilikleri denetle" `available: true` + sürüm notlarını
  getirir. Aynı denetim manifest adresi (`latest.yml`) ile de yapıldı: iki kaynağın bildirdiği
  özetler de makinede üretilen kurulum dosyasının baytlarıyla birebir tuttu.
- **Paketlenmiş haliyle doğrulandı**: `release/win-unpacked/Novus.exe --selftest` **74/74**
  geçiyor (çıkış kodu 0; 1.1.0 ile doğrulama sayısı 99'a çıktı, paket yeniden alınırken aynı
  kontrol tekrar koşar). Paketlenmiş koşuda `packaging` kontrolü depo sözleşmesini değil
  **arşivin kendisini** denetler: asar içindeki manifestin sürümü `app.getVersion()` ile aynı,
  kabuğun sekiz JS dosyası asar'dan okunup **çözümleniyor**, iki sözlük 1000+ anahtarla
  geliyor, `index.html` bundle'ı bağlıyor ve `clean-elevated.ps1` asar **dışında** duruyor.

### Kurulumu Novus kapanırken başlat

- Söz diske verilir: `pendingInstall: { file, version, at }` `novus-data.json` içinde yaşar.
  Kuyruk bellekte dursaydı, kurulumu bekleyen tek şeyin kapanış olduğu bir özelliği
  çökme sıfırlardı.
- `queue({ confirm })` kurulumla **aynı dört kapıyı** kullanır (onay, inen paket, doğrulanmış
  sha512, `.exe`); biri eksikse `unconfirmed` / `not-downloaded` / `unverified` / `not-executable`
  döner ve kuyruğa hiç girilmez.
- `runPending()` `before-quit` içinde çağrılır. Kayıt **spawn'dan önce** silinir: süreç
  child'dan önce yok olabilir, ve bir sonraki açılışta iki kez çalışan kurulum, yeniden
  kuyruğa giren bir kurulumdan çok daha kötüdür. Kalkış başarısız olursa kayıt geri
  konur (`reason: 'spawn'`), yani hiçbir şey yürümediyse kullanıcı onu kaybetmez.
- `runPending({ launch: false })` **doğrular ama başlatmaz** — selftest kapanış yolunu
  gerçek bir program çalıştırmadan yürüyebildiği için bu kolu kullanır.
- Paket aradan çıkarsa (temizleyici silmiş olabilir) `pendingInstall().missing` bildirir ve
  `runPending` `missing` ile kaydı düşürür; olmayan dosyayı denemez.
- Kartta üç yeni durum var: onay panelinde **"Şimdi / Novus kapanırken"** seçimi
  (`data-update-when`), kuyruktaki paketin satırı (`data-update-queued`, dosya adı + "kapatınca
  kendiliğinden başlatılır") ve **"Sıradan çıkar"**. Paketlenmiş sürümde kartın varsayılan
  modu `quit`'tur ve düğme "Kurulumu kapanışta başlat" der. `quitAndInstall` tek hamlede
  kuyruğa alıp kapatır; **kuyrukta bekleyen bir paket asla selftest/shot koşularında
  çalıştırılmaz**, çünkü o yollar `launch: false` kullanır.

### Sekme oturumu

- Kaydedilen şey şeridin kendisidir, ekran görüntüsü değil: `{ tabs: [{url, title}], active, at }`
  + pencere dikdörtgeni. `title` saklanır ki şerit sayfa açılmadan önce de okunabilsin.
  `detached` **bilinçli olarak geri gelmez**: açılışta kendiliğinden beliren ikinci pencere
  sürprizdir; sekme zaten şeride düşer.
- Yazma **biriktirilerek** yapılır (`#scheduleSession`, 1200 ms): tek bir gezinme başlık +
  favicon + url + yükleme olayları yayar, her biri tüm dosyayı yeniden yazmaya kalksa
  disk sesi olurdu. `before-quit` ve kapatma yolu `saveSessionNow()` ile bekleyen yazmayı
  boşaltır — ve bu, `closeDetached()`ten **önce** yapılır, çünkü o çağrı `disposed` koyar ve
  her kayıt yolunu kapatır.
- Yalnızca `http(s)://` ve `about:blank` geri yüklenir (`RESTORABLE`); `file://` ve özel
  şemalar kendi kendine geri gelmez. Şerit `TAB_LIMIT` (12) ile sınırlıdır.
- `active` bir **sırayı anlatan sayıdır** ve sürüklenmiş sırayı takip eder: sekmeleri yeniden
  sıralayıp kapatmak, açılışta aynı şeridi ve aynı etkin sekmeyi verir.
- Geri yükleme **ucuzdur**: her sekme `{ defer: true }` ile açılır ve `restoring` bayrağı
  son etkinleştirmeye kadar kalkar, yani adres çubukta durur ama sayfa **ilk bakışta**
  yüklenir. Sekiz sekme açılışta sekiz istek değil, bir istek demektir.
- `savedWindowBounds()` kaydı iki açıdan savunur: 1000×640'ın altına **sıkıştırır** (Novus'un
  o küçüklükte çizemediği bir yerleşime uyanmamak) ve ekranın dışında kalan dikdörtgeni
  **tamamen reddeder** (çıkartılan monitör), böylece pencere hiç görünmeden açılmaz.
- Ayarlar'daki anahtar (`settings.restoreSession`, varsayılan açık) sadece yazmayı kesmez:
  **kapatınca kaydı da düşürür** (`ipc.js` → `clearSession()`), yani "hatırlama" gerçekten
  unutturur. Kart, kayıtlı sekme sayısını, son kayıt zamanını ve geri yüklenecek pencere
  boyutunu söyler; ayrıca **"Kaydı temizle"** düğmesi vardır.
- **Korumalar**: `isQuiet()` (`--selftest` ve `--shot=`) kayıt yolunu tamamen kapatır,
  `createWindow()` de geri yüklemeyi hiç denemez. Bir doğrulama koşusu, operatörün gerçek
  sekmelerini ne yazabilir ne de okuyabilir.

### Çevirinin derinleşmesi

- **Rapor başlıkları**: `report.js` bölüm adlarını (`rpt.section.*`) ve tarihleri
  `lang.t()` + `localeTag()` ile üretir; `%APPDATA%\Novus\reports\` altına düşen `.md`
  dosyası artık arayüz dilindedir. Selftest aynı demeti iki dilde de çizdirip
  başlıkların gerçekten değiştiğini (ve öteki dilde kalmadığını) okur.
- **Tepsi**: menü etiketleri ve **bilgi bildirimleri**nin tamamı `tray.*` anahtarlarından
  gelir; `settings:set` dil değişince `refreshTrayMenu()` ile menüyü yeniden çizer. 14
  `tray.*` anahtarının ikide de dolu ve **birbirinden farklı** olduğu doğrulanır —
  çevrilmemiş bir satır "İngilizce modda Türkçe kalan bildirim" olarak geri dönerdi.
- **Arayüzün kendi kelimesi kalmadı**: `src/renderer` ve `src/preload` taranır ve yeni bir
  sabit metin **kontrolü kırar**. Bilinçli istisna dört dosyadır: `lib/nav.js` (sözlükte anahtar
  eksik kalırsa son çare rota adları), `lib/i18n.js` (endonim — "Türkçe"yi Türkçe "Türkçe"
  diye yazarsın), `lib/fuzzy.js` (Türkçe→ASCII katlam tablosu, aranan **veridir**) ve
  `main.jsx` (dil mağazası kurulmadan önceki açılış günlüğü).
- **Kancalar metne değil işarete bağlı**: doğrulama ve ekran görüntüsü kancaları
  `data-hub-mode`, `data-select="layout"`, `data-sidebar-expand` gibi kararlı nitelikleri
  okur. Etiketler çeviridir; testin İngilizce modda da aynı düğmeyi bulması gerekir.
- 1.1.0'da kapandı: ana sürecin **katalog verisi** de sözlüğe taşındı (`rd.mainTexts`) — çöp
  hedefi adları, süreç etiketleri ve ikon seti başlıkları artık `src/shared/locales/*.json`
  içinde yaşıyor. Bunlar arayüz süsü değil **aranan veri**, bu yüzden ayrı bir adım olarak
  bırakılmıştı.

## İki hata: sekme adresi ve tam ekran ölçüsü (1.1.0)

- **Yeni sekme kendi adresiyle açılır**: `src/main/tabs.js → createTab` adresi tek bir yerde
  çözer (`resolveAddress`) ve sekmenin kendi hesabına yüklediği ilk şey bu çözülmüş adrestir.
  Şeritteki yansıtılmış adres çubuğunun ya da o an görünen sayfanın adresi, yeni atanan sekmenin
  adresinin yerine geçemez; `activate: false` artık sekmeyi gerçekten arka planda açar. Şemasız
  yazılan hedef (`github.com/x`) `https://` alır, çünkü `loadURL` şemasız hedefi reddedip sekme
  ilk açılan adresle kalıyordu.
- **Tam ekrandan çıkış eski ölçüyü geri verir**: `setFullScreen(false)` bu Electron yapısında
  yalnızca bayrağı temizler, pencere gerilmiş olduğu ekran boyutunda kalır; sekme geçişlerinde kabuk
  görünümü güncel ölçüye göre yeniden ölçtüğü için "çıktığımda pencere devasa kaldı" davranışı
  doğardı. `src/main/window-fullscreen.js` pencere normal durumdayken ölçüyü
  (`x, y, width, height` + `maximized`) sürekli not eder ve çıkışta geri uygular. Bu yapı
  `enter-fullscreen`/`leave-fullscreen` olaylarını hiç yayınlamadığından durum pencerenin kendinden
  okunur; `resize` güvenilir sinyaldir (yerel `Esc` ve F11 menü kısayolu istek yollarını baypas
  eder). Büyütülmüş pencere büyütülmüş döner.

## Yol haritasının kapatılması (1.1.0)

Başlatıcıdaki yol haritası kartının dört maddesi artık işaretli değil, çalışıyor:

- **`rd.mainTexts`**: çöp hedefleri, süreç adları ve ikon seti etiketleri sözlüğe taşındı
  (`src/shared/locales/*.json` → `junk.*`, `proc.*`, `iconGroup.*`); ana süreç ile arayüz aynı
  dosyayı okur.
- **`rd.autostart`**: `settings.launchOnBoot` + `trayOnStart` Windows oturum açma kaydını
  birlikte yazar (`app.setLoginItemSettings`, argüman olarak `TRAY_LAUNCH_ARG`); Novus açılışta
  tepsiye küçülüp sessizce bekler. Anahtar kapatıldığında kayıt da silinir.
- **`rd.backupDiff`**: `src/main/backup.js → diff` iki yedeği ya da bir yedeği canlı profilyle
  karşılaştırır; Ayarlar → Yedek kartı `backup:diff` üzerinden eklenen/çıkan/değişen anahtarları
  sayımla gösterir.
- **`rd.narrowLayout`**: `narrowOn` + `narrowAt` (Tasarım Stüdyosu) — pencere eşiğin altına inince
  sayfalar tek sütuna geçer.

## Tasarım Stüdyosu (1.1.0)

Ayarlar → **Tasarım Stüdyosu**: koyu/açık tema seçiminin ötesinde arayüzü ölçüleriyle değiştiren
**80 ayar**, sekiz grupta. Tek tanım kaynağı `src/shared/design-tokens.json`; ayar kontrolleri bu
tablodan üretilir, yani yeni bir token eklemek arayüze kod yazmayı gerektirmez.

| Grup | Adet | Token örnekleri |
| --- | --- | --- |
| Renk | 16 | `accent`, `accentText`, `brandA/B/C`, `canvas`, `surface`, `ink`, `line`, `focus`, `danger/good/warn` |
| Arka plan | 11 | `bgMode` (renk · gradyan · görsel · desen), `bgSolid`, `bgGradA/B` + `bgGradAngle`, `bgImage` + `bgImageFit`, `bgPattern` + `bgPatternSize`, `bgWash`, `bgDim` |
| Biçim | 10 | `radius`, `chipRadius`, `buttonRadius`, `borderWidth/Style`, `showBorders`, `ringWidth/Style/Offset`, `cardRing` |
| Yazı | 8 | `textScale`, `uiFont`, `monoFont`, `tracking`, `leading`, `headingWeight`, `numberStyle`, `uppercaseLabels` |
| Ölçü | 13 | `density`, `cardPad`, `cardGap`, `gridGap`, `rowGap`, `sidebarWidth`, `railWidth`, `topbarHeight`, `controlScale`, `iconScale`, `iconStroke`, `pagePad` |
| Hareket | 6 | **`motionOff`** (animasyonlar tamamen kapalı), `motionMs`, `motionEase`, `routeFade`, `hoverLift`, `staggerStep` |
| Efekt | 10 | `shadowDensity`, `shadowColor`, `glassBlur` (saydamlık), `surfaceAlpha`, `glow`, `saturation`, `contrast`, `grain`, `softShadow`, `clearChrome` |
| Sayfa | 6 | `narrowOn` + `narrowAt`, `scrollbars`, `maxWidth`, `dialogWidth`, `dialogRadius`, `toastPosition` |

- **Kalıcı ve anında**: değerler `store.js → settings.design` içinde yaşar;
  `src/renderer/lib/design.js` token'ları CSS değişkenine çevirir ve tema değişiminde olduğu gibi
  hiçbir yeniden yükleme gerekmeden ekrana yansır.
- **Güvenlik kapısı**: `src/main/design.js → sanitize / resolve` elle düzenlenmiş bir
  `novus-data.json`'ın ya da içe aktarılan yedeğin stil özelliğine rastgele metin sızdırmasını
  engeller (renk ve serbest metin kalıpları, sayı kenarları). Varsayılanla aynı değer **saklanmaz**;
  dokunulmamış stüdyo profil şişirmez. "Değiştirilenleri geri al" tek tuşla tabloya döner.

## Yerleşik reklam engelleyici (1.1.0)

`src/main/adblock.js`: gömülü sekmelerin paylaştığı ağ yığınına (`session.webRequest.onBeforeRequest`)
bağlı, **AdBlock Plus sözdiziminde** bir filtre listesi motoru. Ağdan hiçbir şey indirilmez; hazır
kural seti `src/shared/adblock-rules.txt` içindedir (173 kural) ve gerçek EasyList/EasyPrivacy
dosyasını isteyen Ayarlar kartından kendisi içe aktarır.

- **Desteklenen sözdizim**: `||domain^` (alan adı ve alt alanları), `|https://…` (başlangıç
  çapası), düz alt dize, `/regex/`, `@@istisna` (blokladığı kuralı yener), `$script,image,xmlhttprequest…`
  tür kısıtı, `$third-party`, `##.seçici` kozmetik kural. `$domain=…` **bilinçli olarak
  desteklenmez**: kural tahmin edilmez, atılır ve `dropped` sayacında görünür.
- **Sayım**: oturum sayacı bellekte, ömür boyu toplam `adBlock.total` en fazla birkaç saniyede bir
  yazılır; kart en çok takılan üst alan adlarını da listeler.
- **Kozmetik**: `dom-ready` her yeni belgede `applyCosmetics` çağırır, böylece engellenen reklamın
  bıraktığı boş çerçeve de gizlenir; liste sonradan içe aktarılsa bile sekme bir sonraki yüklemede
  yakalar.
- Ayarlar → Reklam Engelleyici: ana anahtar, elle tek kural ekleme/silme, liste içe aktarma,
  sayaç sıfırlama. `--selftest` hem kural derlemesini hem `window.novus.adBlock` köprüsünü doğrular.

## Yerleşik ses yükseltici (1.1.0)

`src/main/audio.js`: gömülü sekmedeki `<audio>` / `<video>` öğelerini **Web Audio GainNode** üzerinden
geçiren, %100 tavanını aşan yükseltici. Sayfanın kendi ses düğmesi olmayan sitelerde de çalışır, çünkü
düğme ses grafiğine dokunur.

- **Sekme başına düzey** (%100–%400) ve **genel anahtar + ana düzey** (%100–%200); taşma
  yapmasın diye gain'in arkasında sınırlayıcı (limiter) var.
- **Dürüst sınırlar** (dördü de Chromium'un, hepsi sekme bazında arayüze bildirilir): betik üst
  çerçevede çalışır, reklam iframe'inin kendi sesi kalır; `createMediaElementSource` tek yönlüdür —
  %100'e dönmek o öğe için gain'i baypas eder, kesin çıkış yeniden yükleme; `crossOrigin` olmadan
  gelen çapraz-kök akısı **karartılmış (tainted)** sayılır ve Web Audio böyle bir öğeyi sessiz
  çizer — bu öğeler saptanıp atlanır, yükseltme asla sayfayı susturmaz; AudioContext kullanıcı
  etkileşimi ister, izin vermeyen belge düzeyi tutup ilk tıklamada uygular.
- **Kalıcılık**: `audio: { enabled, master, remember }` — açık bir sekmeyin canlı düzeyi yazılmaz,
  sekme yaşadığı sürece bellekte yaşar; **alan adı başına** düzey `store.js`'e gecikmeli (600 ms)
  yazılır. Ayarlar → Ses Yükseltici kartında ana anahtar, ana düzey, her açık sekmenin kaydırıcısı,
  "bu site için hatırlanan" listesi ve %100'e dön düğmesi var.

## Performans bilgi paneli ve Onar sayfası (1.1.0)

- **Performans artık salt bilgi**: `src/renderer/pages/BoostPage.jsx` yalnızca sistemin şu anki
  durumunu söyler — CPU, RAM, disk, ağ, GPU, güç planı ve `boost.js`'ün ürettiği ölçümler. Üstünde
  hiçbir işlem düğmesi yok; hiçbir düğme bir şeyi silmez, kapatmaz, yeniden başlatmaz.
- **Onar sayfası** (`src/renderer/pages/RepairPage.jsx`, kenar çubuğunda `repair`): Performans'tan
  taşınan dört blok — çöp temizleyici, görev yöneticisi (sonlandırma + öncelik), oyun güçlendirme
  ve başlangıç yöneticisi — artı **28 onarım**.
- Katalog `src/shared/repair-catalog.json` içinde yaşar: yedi grup (ağ 5, güncelleme 3, sistem 5,
  hizmetler 3, disk 3, önbellek 7, güvenlik 2), dört tür (`command`, `power`, `inspect`, `files`),
  üç risk düzeyi (düşük 12, orta 12, **yüksek 4**). 19 satır yönetici ister, 6'sı yeniden
  başlatma uyarısı taşır, hepsinde `undo` (geri alma) metni ve iki dilli başlık/açıklama vardır.
  DNS önbelleği, Windows Update bileşenleri, SFC/DISM, Winsock, hosts, chkdsk, dizin yapılandırması,
  önizleme/font/miniatur önbellekleri, BITS, sürücü deposu, hizmet başlangıç türleri bu 28'in
  bir kısmı.
- **Dört kilit** (`src/main/repair.js → gate`, sıra `cleaner.js` ile aynı): ① **yalnızca kimlik** —
  arayüz katalog kimliği gönderir, yürütülebilir/defter yolu/klasör adını asla kendisi söylemez;
  ② **onay** — her satır `confirm: true` ister, `risk: high` satırları ek olarak diyaloktaki
  "anladım" kutusunun `ack: true`'sunu ister; ③ **yönetici** — `admin` satırları yükseltme
  denetimi başarısızsa reddeder ve **yükseltme burada hiç istenmez** (UAC yolu tek yerde,
  `cleaner.js`'te yaşar); ④ **deneme modu** — `--selftest` altında yalnız `probe` işaretli
  (salt okunur) satırlar çalışabilir, doğrulama geçen bir kullanıcı güvenlik duvarını sıfırlayamaz.
- **Sonuç raporu**: her çalıştırma (retler dahil) `store.repairLog`'a tek satır düşer; ham komut
  çıktısı yalnız yanıtta bulunur, diske hiç yazılmaz (`sfc /scannow` yüzlerce kB üretebilir ve
  veri dosyası her yazımda baştan yazılır). Kart, çıkış kodu, bulunanlar ve `undo` metniyle
  birlikte ekranda rapor olarak okunur.

## Güvenlik Taraması (1.1.0)

Onar sayfasının altındaki `src/renderer/components/repair/SecurityScan.jsx` bloğu,
altı katmanı sırayla çalıştıran tek bir tarama akışıdır (`src/main/security.js`). Hiçbir şey
indirmez: imza seti uygulamayla gelen `src/shared/security-signatures.json`'dır.

| Katman | Sorduğu soru |
| --- | --- |
| **posture** | Makinenin kendi koruması açık mı: Defender anlık denetimi ve tanı yaşı, davranış
  izleme, kayıtlı antivirüs, üç güvenlik duvarı profili, UAC, otomatik güncelleme, WDigest, LSA
  koruması, gizli uzantılar, RDP, konuk hesabı, SMBv1 |
| **signatures** | Bilinen zararlı adları: 15 kılık değiştirme (sistem ikiliği olamayacağı yerde
  koşuyor), 15 harf hatası (typo) adı, 27 yaygın risk aracı, 18 fidye notu adı + kullanıcının
  yapıştırdığı her SHA-256. Bir dosya "sistem ikili" iddia ediyorsa hash'i System32'deki
  örnekle kıyaslanır — çevrimdışı çalışan doğrulanabilir test |
| **startup** | Oturum açmada okunan kalıcılık noktaları: Run anahtarları ve Başlangıç
  klasörlerinden IFEO Debugger, AppInit_DLLs, yazıcı monitörleri ve LSA paketlerine kadar —
  Görev Yöneticisi'nin hiç göstermediği anahtarlar |
| **processes** | Koşan her sürecin imaj yolu, yayımcısı ve Authenticode durumu; eşleşmeyen,
  diskte bulunmayan, düşük güvenliler ve dinleyen süreçler ayrı bildirilir |
| **hosts** | hosts dosyası tutarlılığı: boş Microsoft dosyasından farklar, banka/arama/posta
  adlarının sinkhole dışında bir yere dönmesi, boyut, nitelikler ve yanındaki services dosyası |
| **files** | Düşük güven klasörlerde bütçeli gezinme: şüpheli uzantılar (exe, dll, sys, scr,
  vbs, js, ps1, hta …) ve imzaları/entropy'si denetlenir |

- **Salt okur**: modül hiçbir şeyi silmez, taşımaz, sonlandırmaz; tek yazdığı
  `store.securityLog` ve `store.securityRules` (yapıştırılan hash'ler + "bir daha gösterme"
  listesi). Buluntuyu Explorer'da göstermek kullanıcının tıkladığı `sys:revealPath` üzerinden gider.
- **Arayüzden yol gelmez**: katmanlar kimlikle çağrılır, dosya yolları yalnız ana süreçten arayüze
  metin olarak akar. PowerShell'e verilen aday listesi rastgele dosya adlarını tırnak içinde
  taşıyamayacağı için geçici dosyaya yazılır ve geri okunur.
- Süreç imzası, `pathTrust` (klasör güveni), `entropy`/`looksRandom` (rastgele ad sezgisi) ve
  `postureState` gibi ham ayrıştırıcılar `--selftest`'te ayrı ayrı doğrulanır; tarama akışının
  kendisi de canlı arayüz kontrolünden geçer.

## Disk haritasının yeniden tasarımı (1.1.0)

Sayfa baştan çizildi (`src/renderer/pages/DiskPage.jsx` +
`src/renderer/components/disk/{DiskMap,Analyses,SystemCards}.jsx`), motor `src/main/disk.js` içinde
bütçeli, **salt okur** yardımcı işlevlerle doldu. Aynı tarama üç biçimde çizilir, üç renkle
boyarır, dört sıraya dizilir: **treemap · halka (rings) · çubuk (bars)** / **sıra · tür · yaş** /
**boyut · ad · yaş · tür**. Halka görünümü, bir klasörün gerisine oranla *ne kadar küçük* olduğunu
gösteren tek biçimdir; alanı kare büyüyen treemap bunu saklar. Halkada dış yayı ~3 px'in altında
kalan dilim çizilmez, "Diğer" kutusuna katılır.

1. **Akan tarama**: `scanFolder({ onProgress })` her kalem bitince `disk:progress` ile bir bildirim
   yollar; harita tarama sürerken dolar, `data-disk-busy` arayüzün dürüst "çalışıyor" işaretidir.
2. **Bütçe düğmesi** (4 sn / 9 sn / 20 sn): hem taramanın hem her analizin süresi; aşımda kalem
   `partial`, tarama `truncated` kalır ve `~` rozetiyle söylenir.
3. **Eşik (min %)** ve **dosya gizleme**: yalnızca çizimi etkiler, ölçülen toplam hiç kıpırdamaz.
4. **Tür dağılımı**: uzantı tablosundan 11 kova (video, ses, görsel, arşiv, program, belge, kod,
   yazı tipi, günlük, diğer, klasör); kovaya tıklayınca arkasındaki dosyalar listelenir.
5. **En büyük dosyalar**: klasör mü dosya mı ayrımıyla, tam yolla.
6. **Kopya avı**: boyut → baş+son hash → tam hash (yalnızca eşleşen boyutlarda), "boşa giden alan"
   toplamı; emniyet için hiçbir dosyayı silmez.
7. **Boş klasörler**: treemap'in asla çizemeyeceği 0 B dizinler, ebeveyn yoluyla.
8. **Son yazılanlar**: gün penceresi 1–365 arasına kırpılır; "saat önce" etiketiyle listelenir.
9. **Sistem yiyenler**: 20 kalem (hiberfil/pagefile/swapfile, MEMORY.DMP, WinSxS, Installer, WU
   indirme/DataStore, Delivery Optimization, Temp, sürücü deposu, geri dönüşüm kutusu...); her satır
   kendi girdi ve zaman payını alır — tek bir dev WinSxS yürüyüşü gerideki
   her satırı "0 B / yok" yalanına düşüremez. Ölçülemeyen satır `locked`/`partial` der, ve
   onarılabilir satır doğrudan **Onar** sayfasındaki eş kimliğe bağlanır.
10. **Kullanıcı toplamları**: `C:\Users` altında hesap başına işgal (Default/Public elenir).
11. **Anlık görüntü + fark**: her tam tarama `store.diskSnapshots`'a kök başına tek satır olarak
    yazılır; "bu klasör ne büyüdü" sorusu önceki kayıtla karşılaştırılır, silinen/ilk kez görülen
    kalemler işaretlenir.
12. **Dışa aktarma**: `disk:export` CSV (Excel) ya da JSON (hata raporu) dosyasını *kaydet
    diyaloğunun verdiği yola* yazar — motor asla kendi klasörünü uydurmaz, yazamadığında sesiz
    kalmaz.
13. **Doğrudan bağlantı**: `#/disk?path=<klasör>` sayfası o klasörde açar (bir klasörün
    bağlantısını paylaşma ve doğrulama senaryoları için); tek seferlik okunur, yeniden çizim
    taramayı yeniden başlatmaz.

## Arama motoru ikonları: resmî markalar (1.1.0)

- Her yerleşik motorun kendi dosyası var: `assets/engines/<motor>.svg` (30 dosya). Dosyalar
  **gerçek marka vektörleridir**: `simple-icons` paketinden alınır, marka renk plakasıyla 24×24
  karoya yerleştirilir; vektörü çevrimdışı bulunamayan birkaç marka marka renginde harf plakası alır.
- `npm run logos:engines` (`scripts/engine-logos.cjs`) dosyaları yazar; **ağa çıkmaz**, yalnızca kurulu
  paketi okur, bu yüzden tekrarlanabilir.
- `src/renderer/components/icons/engine-logos.js` bu dosyaları içe aktarır ve `EngineLogo`
  artık SVG'yi satır içi çizmek yerine `<img src>` ile **dosyanın kendisini** çizer. Elle eklenen
  motorlar hostname'in markasına, o da yoksa harf karosuna düşer.
- `vite.config.mjs → assetsInlineLimit` `engines/*.svg` dosyalarını gömme dışı tutar: karolar
  `dist/renderer/assets/` içinde gerçek dosya olarak durur ve kullanıcı
  `assets/engines/bing.svg`'yi Microsoft'un yayımladığı logoyla değiştirip **derleme yapmadan**
  sonucu görür. CSP `img-src app://*` ile zaten izinli; `app://` şeması dosyayı servis eder.
- Doğrulama: `engine logos: one brand file per built-in engine…` kontrolü dosya başına boyut
  bildirimini (`width="24" height="24"` — yalnızca `viewBox` içeren SVG `<img>`'de 0×0 çözülür),
  marka adını taşıyan `<title>`'ı, betik/dış bağlantı yasağını ve iki motorun aynı logoyu
  paylaşmadığını denetler; arayüz kontrolü ise 30 logonun gerçekten çizildiğini (decode olduğunu),
  her motorun kendi dosyasına bağlandığını ve üst çip şeridinde harfli plaka kalmadığını doğrular.

## 1.2.0: indirmeler, sayfada bul, sabit sekmeler, güvenlik ve tasarım profilleri

- **İndirme yöneticisi** (`src/main/downloads.js`): Paylaşılan oturuma tek bir `will-download`
  kancası takılır; gömülü sekmelerde başlayan her indirme kullanıcının **İndirilenler** klasörüne
  iner. Dosya adı Windows kurallarına göre temizlenir (`<>:"|?*` → `_`), çakışan adlar
  `dosya (1).ext` olarak benzersizleştirilir. Araç çubuğundaki indirme düğmesi canlı ilerleme
  rozetiyle paneli açar: dosya adı, hız, yüzde, **duraklat / sürdür / iptal**, bitenler için
  **aç** ve **klasörde göster**. Son 40 kayıt `novus-data.json` içinde saklanır; tamamlanan ya da
  bozulan indirme toast ile bildirilir. Panel açıkken gömülü sayfa overlay sayacıyla kenara alınır.
- **Sayfada bul (`Ctrl F`)**: gerçek `findInPage` üzerinden eşleşme sayacı (`3/17`), önceki ve
  sonraki eşleşme düğmeleri, `Enter` / `Shift Enter` ile adımlama, `Esc` ile kapatma.
- **Sabitlenen + sessize alınan sekmeler**: Sekme menüsünden **sabitle**; sabit sekme şeridin
  soluna taşınır, kapatma düğmesi gizlenir ve orta tıkla kapatma reddedilir (sabitlemeyi
  kaldırınca eski davranışa döner). **Sessize al** `setAudioMuted` ile sekme başına çalışır ve
  diğer sekmelerin sesini etkilemez. Sabitleme oturumla birlikte saklanır; sessize alma geçicidir.
- **Site başına reklam engeli**: Şeritteki kalkan düğmesi bulunduğun siteyi `allowlist`'e ekler
  ya da çıkarır; sekme başına **engellenen istek sayacı** canlı güncellenir.
- **Onarım öncesi geri yükleme noktası**: Yüksek riskli onarım satırlarının onay diyaloğunda
  **önceden işaretli** "Önce geri yükleme noktası oluştur" kutusu çıkar. Yönetici yetkisi ve
  Sistem Koruması açıkken işlemden hemen önce `Checkpoint-Computer` çağrılır (açıklama düz
  ASCII). Başarısız olsa bile onarım denenir; sonuç raporda ve geçmişte görünür. `--selftest`
  altında gerçek nokta hiç oluşturulmaz.
- **Zamanlanmış güvenlik nabzı**: Haftalık çalışma üç hızlı katmanı (`posture`, `startup`,
  `hosts`) tarar; özet günlük satırına işlenir ve bulgu varsa tepsi bildirimi çıkar. Güvenlik
  kartı yeni taramanın bir öncekine göre **yeni** ve **kalkan** bulgularını rozetler.
- **Haftalık disk anlık görüntüsü**: Aynı çalıştırma sabit sürücülerin doluluk oranını tek bir
  CIM sorgusuyla (klasör taraması yok) kaydeder — sürücü, toplam/boş ve yüzde. Karttaki
  anahtarla açılıp kapanır; günlük satırında `disk: C: %76` çipi olarak görünür.
- **Tasarım Stüdyosu profilleri**: Altı hazır profil (`midnight`, `paper`, `glass`, `neon`,
  `dense`, `calm`) tüm ölçüleri tek tıkla değiştirir. **Dışa aktar** bir `novus-design` JSON
  dosyası yazar; **İçe aktar** dosyayı token tablosuna göre süzer, bilinmeyen/geçersiz satırları
  sayıp atlar (`{count} geçersiz satır atlandı`). Dosya yolu kuralı yedekle aynıdır.
- **Markdown sürüm notları**: Güncelleme kartındaki notlar artık düz metin değil, güvenli bir
  React Markdown çiziciyle gösterilir (başlık, madde/numaralı liste, kalın, italik, satır içi kod,
  kod bloğu, alıntı, ayraç, `http(s)` bağlantıları). Ham HTML asla işlenmez; `http/https`
  dışındaki bağlantılar düz metin kalır. `latest.yml` içindeki `notes: |` bloğu Markdown
  başlıklarını (`##`) ve paragraf aralarını korur — bu satırlar önce YAML yorumu sayılıp
  düşürülüyordu.

## 1.3.0: geçmiş, çalışma alanları, uyuyan sekmeler ve yeni araçlar

- **Göz atma geçmişi** (`src/main/history.js`): Gömülü sekmelerde yapılan her ana çerçeve gezintisi
  `novus-data.json` içindeki `history` dizisine düşer — en yeni üstte, en fazla 500 satır; aynı
  adres arka arkaya gelince yeni satır açılmaz, zamanı tazelenir. (1.4.0'daki **gizli sekmeler**
  bu diziye hiçbir satır yazmaz.) Başlık `did-navigate` anında
  gelmediği için `page-title-updated` olayıyla `retitle` tamamlar. Araç çubuğundaki saat düğmesi
  ya da `Ctrl H` **Geçmiş** panelini açar: satırlar güne göre gruplanır (bugün, dün, tarih),
  adres/başlıkla aranır (`history:list` süzgeci main'de çalışır), tek satır ya da tümü silinir,
  satıra tıklamak onu sekmeye açar. Panel overlay sayacına kaydolur, gömülü sayfa kenara çekilir.
  `--shot` koşusu gerçek profile hiç satır yazmaz.
- **Çalışma alanları** (`src/main/workspaces.js`): Açık şerit bir adla kümelenir (en fazla 20 küme
  × 12 sekme, ad 80 karakter); aynı ad (harf duyarsız) yeni satır açmaz, kümeyi günceller.
  Tarayıcıdaki panelden **Kaydet** açık şeridi saklar; **Aç** kümeyle değiştirir (`replace`;
  sabitler solda, ilk normal sekme etkin), **Ekle** var olanın sonuna katar. Açılamayan satır
  atlanır ve sayısı toast'ta söylenir. Kayıtlı kümeler komut paletinde `Çalışma alanları`
  grubunda da listelenir.
- **Uyuyan sekmeler** (`src/main/tabs.js`): Boşta kalan arka plan sekmesi `settings.sleepAfter`
  dakika sonra (seçenekler 0 / 15 / 30 / 60; varsayılan 30, 0 kapalı) uyutulur — `WebContentsView`
  kapanır, adres/başlık şeritte kalır ve bir **uyku çipi** belirir; sekme yeniden seçilince yeni
  görünüm adresi yeniden yükler. Süpürme dakikada bir çalışır ve etkin sekmeyi, sabitlenenleri,
  ses çalanları, bul çubuğu açık olanları, indirmesi sürenleri (`downloads.isTabBusy`) ve ayrı
  penceredekileri muaf tutar. Sekme menüsündeki **Bu sekmeyi uyut** elle uyutur (etkin ve ayrı
  penceredeki sekme reddedilir). Ses yükseltici kaydı uyurken bırakılır.
- **`Ctrl Shift T` — son kapanan sekmeyi geri aç**: Kapanan her gezilebilir adres 25'lik bir
  yığına düşer (`closedStack`); menü hızlandırıcısı (`menu:reopenTab`) ve tarayıcı sayfası aynı
  yığını kullanır; boş yığın bilgi, sınır hatası uyarı toast'ı verir.
- **Ayarlar araması**: Ayarlar sayfasının üstündeki kutu 14 kartı sözlük anahtarları + iki dilli
  eş anlamlılarla süzer (`src/renderer/lib/settings-search.js`); sayaç `1/14` gibi güncellenir,
  `Esc` temizler, eşleşme yoksa boş durum çıkar. Elenen kart DOM'dan kalkmaz, yalnızca satır içi
  `display:none` alır — kartların durumu korunur.
- **F1 kısayol penceresi** (`ShortcutsDialog`): Üç grupta (genel, tarayıcı, hub) on dokuz satır;
  `F1`, komut paletindeki **Klavye kısayolları** satırı ve menü hızlandırıcısı aynı pencereyi açar;
  `Esc` ile kapanır, overlay sayacına kaydolur.
- **Reklam listelerini yenile** (`adblock.refreshLists`): Ayarlar → reklam engelleyici kartındaki
  **Yenile** düğmesi içe aktarılan liste dosyalarını diskten yeniden okur; hiçbir şey indirilmez.
  Dosya değiştiyse kural anında yürürlüğe girer; diskten silinen dosya satırıyla **kayıp**
  işaretlenir ama ayarlardan düşmez ve kuralı yürürlükten kalkar. Yanıt bütün `status()` alanlarını
  taşır; liste sayısı `listTotal` alanındadır, kartın toplam engelleme sayacı (`total`) bozulmaz.
- **Kurulu uygulamalar** (`src/main/installed.js`): Onar sayfasındaki kart üç Uninstall kayıt
  kökünü (makine 64/32 bit, kullanıcı) okur, güncelleme (`ParentKeyName`, `ReleaseType`) ve
  `SystemComponent=1` bileşen satırlarını eler; ad, sürüm, yayıncı, kurulum tarihi, boyut ve
  kaldırılabilirlik gösterir. Arama ve **Yenile** vardır (60 saniyelik önbellek). **Kaldır**,
  kayıttaki `UninstallString` / `QuietUninstallString` komutunu (MSI `/I` → `/X`) onay
  diyaloğundan sonra ayrı süreç olarak başlatır; id yalnızca taramada bellekte tutulan tablodan
  gelir, renderer komut gönderemez, penceresi kendi onayını da sorar.
- **Bağlantı noktaları** (`src/main/ports.js`): Performans sayfasındaki kart TCP `Listen` /
  `Established` uçlarını ve UDP dinleyicilerini PowerShell enum adlarıyla (sistem dilinden
  bağımsız) listeler; süreç adı PID'den `Get-Process` ile eşlenir. **Sonlandır** düğmesi onay
  diyaloğundan sonra mevcut `procs.kill` kapısına gider — kritik süreç, sistem PID'i ve Novus'un
  kendisi tek yerde korunur.
- **Defender hızlı tarama** (`src/main/defender.js`): Güvenlik kartındaki düğme onaydan (`confirm`)
  sonra `Start-MpScan -ScanType QuickScan` dener, cmdlet yoksa
  `MpCmdRun.exe -Scan -ScanType 2` çalıştırır (üst sınır 20 dakika) ve süreyi ölçer. Sonuç güvenlik
  geçmişine `kind: 'defender'` satırı olarak yazılır; "geçmişi sil" onu da temizler. Kart boşta
  `idle` kalır; hiçbir tarama kendiliğinden başlamaz.

## 1.4.0: sekme sansürü, günlük süre, gizli sekmeler, notlar ve tek JSON paket

- **Sekme sansürü** (`src/main/censor.js`): Sekme menüsündeki **Bu sekmeyi sansürle**,
  komut paletindeki aynı adlı satır veya `Ctrl Shift X` açık sekmenin adresini listeye
  yazar ve sekme anında uyarıya döner: şerit satırında başlık/adres yerine **Bu sekme
  sansürlenmiştir**, adres satırında boş kutu + rozet, sayfa alanında ise **Sansürü kaldır**,
  **Sekmeyi kapat** ve **Ayarlar** düğmelerini taşıyan uyarı kartı durur. Kartın ana fikri
  gizlilikte: main, sansürlü sekmenin `title`/`url`/`favicon` alanlarını boş gönderir; adres
  hiçbir arayüz yüzeyine ulaşmadığı için kartın kaldırma düğmesi de sekmeyi **kimliği** üzerinden
  serbest bırakır (`tabs:uncensor` → kural listeden düşer, sayfa yeniden kurulur).
- **Kural bir etki alanıdır**: `example.com` satırı `www.example.com` ve `a.b.example.com`
  adreslerini kapatır, `notexample.com` adresini kapatmaz. Listelenmiş bir üst alanın altına
  yeni satır eklenmez ("zaten kapsanıyor" yanıtı döner); tam tersi olup üst alan eklenince
  kalan dar satırlar otomatik silinir. Liste `novus-data.json` içinde `censor.rules` olarak
  durur (en fazla 200 satır, ad 63 karakter) ve aynı adres bir daha açılan her sekmede
  sansürlüdür. Ayarlar → **Sansür** kartından elle alan eklenebilir, tek satır ya da tümü
  kaldırılabilir; ana anahtar listeyi askıya alır ama satırları silmez.
- **Sansürlü sekme bir sayfa değildir**: `WebContentsView` hiç kurulmaz, sekme kapanan sekme
  yığına (`Ctrl Shift T`) girmez, ayrı pencereye ayrılamaz ve uyku süpürmesinden muaftır —
  oturum kaydı ise adresi main'de bildiği için sekmeyi bir daha ki açılışta geri getirir.
- **Günlük süre limiti** (`censor.budgets`): Her kayıtlı alan için 5 / 10 / 15 / 30 / 60 dakika
  (0 = sınırsız). On beş saniyelik düğüm yalnızca **odaktaki pencerenin etkin sekmesini** sayar;
  arka planda açık kalmak süre yakmaz. Limit dolan sekme aynı turda perde arkasına geçer ve
  kart bu kez "günlük süre" gerekçesini yazar (`censoredBy: 'time'`); böyle bir sekme kaldırma
  düğmesiyle açılmaz — ya ertesi gün beklenir ya Ayarlar'daki sınır düşürülür. Sayım yerel
  güne bağlıdır (`usage.day`), gece yarısı kendiliğinden sıfırlanır.
- **Sansür PIN'i** (`scrypt`, `pinHash` + `pinSalt`): 4–8 haneli kod listeyi korur; kural
  *koymak* her zaman serbest, *kaldırmak* (satır, tümü, sınır, süre limiti, ana anahtar) PIN
  ister. Kilit yalnızca bellekte çözülür — uygulama yeniden başlayınca liste yine kilitlidir.
  Yanlış PIN hiçbir satırı düşürmez; kart girdi alanını gerekçeyle birlikte gösterir.
- **Gizli sekmeler** (`Ctrl Shift P`, araç çubuğundaki göz düğmesi, sekme menüsündeki **Gizli
  kopya**): Aynı adresi üç yere hiç yazmadan açar — göz atma geçmişine, kapanan sekme yığına ve
  kayıtlı oturuma. Şerit satırı gizli çipiyle işaretlenir; sekmeler normal sayfa gibi çalışır.
- **Notlar** (`src/main/notes.js`): Araç çubuğundaki defter düğmesi, sekme menüsündeki **Not ekle**
  veya komut paleti **Notlar** satırı paneli açar; yazılan metin etkin sekmenin adresine
  iliştirilir (en fazla 200 satır × 2000 karakter). Kayıt adresin *etki alanını* da taşır, böylece
  şerit rozeti sitenin herhangi bir sayfasında yeniden belirir ve sekme kapansa da not kalır.
  Panel tek kutudan adres/başlık/metin arar, satırı düzenler, tek tek veya tümünü siler.
- **Tek JSON paket** (`src/main/datapack.js`): Ayarlar → Sansür kartındaki **Dışa aktar** /
  **İçe aktar** düğmeleri yalnızca çalışma alanları + sansür listesi (sınırlar dâhil) + notları
  `novus-tarayıcı-<tarih>.json` dosyasına taşır — ayar, bağlantı, geçmiş, oturum ve PIN asla
  yazılmaz. İçe aktarma birleştirmedir: aynı adlı küme güncellenir, aynı alan tek satır kalır,
  aynı not yeniden eklenmez; biçimi tanımadığı, bozuk veya liste olmayan her dosya reddedilir.
- **Ayarlar → Sansür kartı**: Ana anahtar, alan ekleme satırı, her satırda günlük sınır seçici ve
  kaldırma düğmesi, PIN kutusu (kur/değiştir/kilidi aç/kaldır) ve paket düğmeleri tek kartta;
  ayarlar araması artık **15 kartı** süzer.
- **F1 penceresi** yirmi bir satıra çıktı (yeni: `Ctrl Shift P`, `Ctrl Shift X`).

## 1.4.5: +18 motorlar, yaş onayı ve tek tıkla gizleme

- **Katalog** (`src/main/engines.js → ADULT_ENGINES`): 19 yetişkin arama motoru — Pornhub (`!hub`),
  XVideos (`!xv`), xHamster (`!xh`), XNXX (`!xx`), RedTube (`!rt`), Eporner (`!ep`), SunPorno (`!sun`),
  HDZog (`!hz`), Xozilla (`!xz`), HClips (`!hc`), Upornia (`!up`), Porn.com (`!pc`), TheGay (`!tg`),
  TNAFlix (`!tnf`), SxyPrn (`!sxy`), Chaturbate (`!cb`), E-Hentai (`!eh`), Gelbooru (`!gb`),
  JAV Database (`!jav`).
  Her satır `adult: true`, `category: 'yetişkin'`, tek tip `https` şablonu (`{q}`) taşır ve
  **hiçbirinin `enabled` değeri `false`**: kapıyı açmak hiçbir sekmeyi kendiliğinden açmaz,
  çoklu aramaya da hiçbir satırı seçili olarak sokmaz. `ALL_ENGINES = DEFAULT_ENGINES + ADULT_ENGINES`
  (30 + 19 = 49); kimlik ve `!kısayol` alanı yerleşiklerle çakışmaz (selftest bunu dener).
- **Boşluk çevirisi: `space` alanı** (SxyPrn ile geldi): sitenin arama adresi sorguyu **yolun
  içine** koyar (`https://www.sxyprn.com/<anahtar>.html`) ve yol içinde `%20` gören WAF'si
  "Access Denied" dönüyor (tarayıcıdan ölçüm, 24.12.2026). Sitenin kendi arama kutusu da
  `latex dress` → `/latex-dress.html` üretiyor. Bu yüzden `buildUrl`, `encodeURIComponent`'in
  ürettiği `%20` baytını **yalnızca** `space: '-'` ya da `space: '+'` yazılmışsa onunla değiştirir;
  `validateEngine` de yalnızca bu iki değeri beyaz listeye alır — yani `space` bir **biçim
  anahtarıdır, ayrıcalık değildir** (kullanıcının eklediği motor `adult` alamaz ama zararsız bir
  tire/artı alabilir). Diğer 48 motor `undefined` ile eskisi gibi `%20` kullanmaya devam eder.
- **Ad doğrulaması (uydurulmadı)**: istekte geçen **sxyporn** da canlı denendi; `sxyporn.com` bugün
  `ww38.sxyporn.com` üstüne park eden, "RELATED SEARCHES / Sponsored" satırları çizen bir reklam
  sayfası — arama motoru değil, eklenecek bir şablonu yok. Markanın canlı adresi `sxyprn.com`
  (sayfa başlığı "SexyPorn - Free Porn Site"); alanın kendi betiği de `sxyprn.(com|net)` kalıbıyla
  aynı iki adresi söylüyor. Katalogdaki satır bu yüzden `sxyprn` id'siyle ve **canlı doğrulanmış**
  şablonla duruyor; park edilmiş domain hiçbir yere yazılmadı.
- **Renk kaynağı dürüstlüğü**: 19 satırın 6’sının plakası sitenin kendi `<meta>` beyanından
  ölçüldü (`#000000` XVideos, `#000063` XNXX, `#AE0000` Eporner, `#DA532C` Upornia, `#212733` TheGay,
  `#9F00A7` JAV Database). Kalan 13 satır uydurma bir marka rengi almaz; Novus’un kendi +18
  plakası `ADULT_PLATE = #7A1F2B` kullanılır (SxyPrn da tarayıcıda ölçüldü: ne `theme-color` ne
  `msapplication-TileColor` beyan ediyor). `simple-icons` paketi (çevrimdışı) bu 19 markanın
  hiçbirinin vektörünü taşımadığı için hepsi harf plakası olarak çizildi.
- **Kapı** (`src/main/adult.js`): tercih `settings.adultEngines` adıyla `novus-data.json`’da durur ve
  **varsayılanı `false`**. Kural bilinçli olarak tek yönlü sıkı: açmak *yalnızca* `confirm === true`
  ile olur (arayüz onay kutusu işaretlenmeden düğme zaten basılamaz; istek doğrudan gönderilse de
  ana süreç reddeder), kapatmak her zaman serbesttir. Modülün `guard()` yanıtı, kapalıyken bir
  +18 satırının `upsert`/`remove` ile düzenlenememesinin de tek kaynağıdır.
- **Sızıntıyı arayüz değil veri engeller** — süzme tek yerde (`visibleEngines`) yapılır ve yedi
  sınırın hepsinde koşulur: `data:get` yığını (`engines` + `adult` durumu), `search:run`,
  `search:preview`, `engines:reset` / `engines:upsert` / `engines:remove` dönüşleri,
  `opener.searchEverywhere` havuzu ve `opener.runQuery` havuzu (`!bang` eşleşmesi dâhil). Üstüne
  `settings:set` genel yaması `adultEngines` alanını **yazmadan önce** düşürür; yani bayrağı
  taşıyan tek meşru yol, onay isteyen `engines:adult` işlemecidir.
- **+18 düğmesi** (`src/renderer/components/shell/AdultControl.jsx`): kapalıyken kalkan simgesiyle
  “{count} motor, onay ister”, açıkken göz-simgesiyle “tek tıkla geri gizle”. Üç yüzeyde durur —
  araç çubuğu, Arama sayfasının kart başlığı, Ayarlar → Arama motorları kartı — ve komut
  paletinde tek satır olarak görünür: kapalıyken **+18 motorları aç**, açıkken **+18 motorları gizle**.
- **Onay perdesi**: başlık, dört uyarı maddesi (içerik Novus dışında, filtrelenmez; seçim
  tüm motorlara dağılır; tercih yalnızca bu cihaz için geçerli; kurumsal/ortak bilgisayarlarda
  erişim engelli olabilir), üç güvence satırı ve **onay kutusu**. Kutu işaretlenmeden “18
  yaşından büyüğüm, aç” düğmesi `disabled` kalır. Basınca 19 satır listeye düşer, her
  satırda kırmızı **+18** rozeti belirir ve kalıcı bir bilgi şeridi (`[data-adult-notice]`)
  “şu an açık” der; şeritteki **Gizle** tek tıkla kapıyı kapatır.
- **Tek diyalog mimarisi**: Üç yüzeyin her birine kendi `Dialog`’unu koydurmak Radix’in
  portalı yüzünden aynı anda üç perdenin açılması demekti. Bu yüzden düğme yalnızca
  `EVENTS.adultAsk` yayınlar, perdeyi taşıyan `<AdultGate />` tek kez `App.jsx`’e asılır
  (1.4.0’daki `addLink` / not paneli düzeniyle aynı bus deseni).
- **Karolar**: `scripts/engine-logos.cjs` artık `ALL_ENGINES` üzerinden koşar →
  `npm run logos:engines` **49 karo** üretir (24 resmî vektör, 1 el yapımı, 24 harf plakası);
  19 yeni dosya `assets/engines/`’e girer ve `engine-logos.js`’taki tabloya eklendi.
- **Sözlük**: `adult.*` (20) + `palette.action.adult*` (4) = 24 anahtar, tr/en paralel; toplam
  **2036 anahtar** ve `npm run check:i18n` PASS. Arayüzde tek bir sabit metin yok (selftest
  bunu tarıyor; düşüş listesindeki kategori adları bu yüzden ana süreçten gelir).
- **Eski veriyle çarpışma**: `reconcileEngines` hem tohumlamada hem yedekten alma sırasında
  +18 satırlarını ve `adult` bayrağını geri koyar — 30 satırlık eski bir yedek kataloğu
  düşürmez, elle silinmiş bir bayrak kapıyı kapatmaz. `validateEngine` bayrağı **yalnızca**
  kayıtlı satırdan taşır: yeni bir motor `adult: true` gönderse bile alamaz, +18 id’sini
  taklit eden bir satır da kapalı kapı arkasında görünmez.
- **Selftest** 136 → **141** çıktı: dört birim kontrolü (katalog 19 satır/çakışma yok + `space`
  `1`/`'yes'`/`{}`/`'TRUE'` gibi kaçak değerleri de rededer, kapı yalnızca harfi harfine onayla
  açılır, bayrak ve `space` düzenleme/yedekleme/doğulamada dayanıklı) ve bir canlı arayüz yürüyüşü:
  kilitli durum → `settings:set` kaçak girişimi → onaysız `engines:adult` reddi → düğmeye gerçek
  tık → `[data-adult-gate]` → basılamaz düğme → onay kutusu → 30 çipten 49 çipe → 19 rozet →
  çipi seçme → şeritten tek tıkla 30’a dönüş → tercihin depoda `false` kaldığı.

## 1.5.0: theporndude'dan 35 yeni +18 motor

- **Kaynak kartları**: satırlar theporndude.com'un kendi kategori sayfalarından alındı, elle
  yazılmış bir siteden değil. Resimde gösterilen kart **"FREE PORN VIDEO SITES"** başlığındaydı ve
  `data-slug="full-porn-movies-sites"` alan → `theporndude.com/full-porn-movies-sites` (101
  `review-card`); ikincisi `theporndude.com/asmr-porn-sites` (33 kart). Sitenin "free premium" diye
  ayrı bir kategorisi yok (`/free-premium-sites`, `/premium-porn-sites`, `/free-porn-sites` hepsi
  404 döndü — ölçüm 24.12.2026); kartın başlığı ile açıklama satırı ("Watch the latest extended
  porn trailers") bu sayfayı anlatıyor, katalog oradan kuruldu.
- **Üç geçişli doğrulama** — hiçbir şablon tahminle yazılmadı:
  1. **Form**: kartın `data-external-link` adresi açıldı, sayfadaki gerçek arama formunun
     `action`/`method`/`input name` değeri okundu. Bu geçişte 112 tekil alan adı incelendi.
  2. **Şablon**: iki ayrı tek kelimelik sorgu (`blonde`, `latina` / `whisper`, `sleep`) ile
     HTTP 200 **ve** sorgunun `<title>` içinde geri dönmesi şarttı → film kategorisinde
     82 alan adında **73**, ASMR'de 19 alan adında **14** şablon doğrulandı.
  3. **Sıkı ikinci geçiş**: aynı iki terimin başlıkta yankılanması + sonucun aynı markada
     kalması → 68 güvenli adayın **55**'i geçti, ASMR'de 12 adaydan **5** kaldı; TPD'nin kendi
     sırasında ilk 30 seçildi (30 + 5 = 35 satır).
- **Elenenler (canlı ölçüm, gerekçeli)**: `?email={q}` üreten formlar (PornHD3x, PornHD8k,
  PornHD4K — arama formu değil e-posta formu), başka markaya geçenler (Bingato → hornyfap.net,
  MyPornerLeak → tv. alt alanı), yola gömülü sabit taşıyanlar (Brazz → `/search/free-brazz-premium-2026/`),
  `?s=` parametresini yok sayıp ana sayfayı döndürenler (PornHoarder, ParadiseHill, FUXNXX,
  YourDailyPornVideos, PornTape, PornBusy, PornVideoBB), sonucu yalnızca JS ile çizenler
  (PandaMovies, BananaMovies, MangoPorn, SpeedPorn — başlık "Loading…"), 404/429 verenler
  (YouPerv, PornMZ). ASMR'de aynı eleme: ASMRHoney, AudioLove, NoodleDude, ASMRX, WildKittys,
  SearchSoundgasm, BuzzPorn ve `simpcity.cr`'in yapma `?_xfClientLoadTime={q}` adresi.
- **Kapsam dışı bırakılan üç satır**: marka adında "leak" geçen **LatestLeaks** (rıza dışı sızıntı
  çağrışımı), marka adında "teen" geçen **TeenagePornX** ve **NetFapX.net** (netfapx.com'un klonu,
  aynı markanın ikinci satırı) — yerleri sıkı geçişte sıradaki doğrulanmış sitelerle dolduruldu
  (PornoFlix, PornVibe, NePorn).
- **Katalog** (`ADULT_ENGINES` 19 → **54**, `ALL_ENGINES` 30 + 54 = **84**): PornGo (`!pg`),
  YesPornVip (`!ypv`), Porn00 (`!p00`), XXXFiles (`!xxf`), XMoviesForYou (`!xmfy`), FullPorner
  (`!fpor`), PornoVideosHub (`!pvh`), PornSlash (`!psl`), TrendyPorn (`!tpn`), PornTrex (`!ptx`),
  XMegaDrive (`!xmd`), HDPorn92 (`!hp92`), Porn4Days (`!p4d`), FreeoMovie (`!fom`), PornoBae
  (`!pbae`), CzechVideo (`!czv`), YesPorn XXX (`!ypx`), WatchPorn (`!wpn`), NetFapX (`!nfx`),
  BestPorn4Free (`!bpf`), LetsJerk (`!ljk`), StreamPorn (`!stpn`), XXVideoss (`!xxv`), FullXXXMovie
  (`!fxx`), IcePornCasting (`!ipc`), SwingerPornFun (`!spf`), LatestPornVideo (`!lpv`), PornoFlix
  (`!pfl`), PornVibe (`!pvb`), NePorn (`!npn`) + EroASMR (`!eas`), Hentai ASMR (`!ham`), Japanese
  ASMR (`!jas`), PMVtube (`!pmv`), NudeVista (`!nvd`). Her satır 1.4.5 deseniyle geldi: `adult:
  true`, `category: 'yetişkin'`, `enabled: false`, tek `{q}` şablonu; kapı ve yedi sınır hiç
  değişmedi — yeni satırlar da onaysız hiçbir yüzeyden görünmez.
- **Ad kanıtı (TPD etiketi değil, sitenin kendi beyanı)**: üç satır markanın kendi
  `<title>`/`og:site_name` değeriyle yazıldı — "YesPornPleaseXXX" değil **YesPorn XXX**
  (og:site_name), "JustFullPorn" değil **BestPorn4Free** (bestporn4free.com, başlık "Best Porn for
  Free"), "FullXXXMovies" değil **FullXXXMovie** (fullxxxmovie.com). CzechVideo için kanıt
  `og:site_name="Czech Sex Video…"` + 93 geçen "czech" izi; NudeVista'nın ana sayfa başlığı
  "NudeVista Free Porn Search Engine".
- **Renk kaynağı dürüstlüğü (35/35 plaka)**: bu 35 siteden hiçbiri marka plakası sayılabilecek bir
  renk ilan etmiyor. Ölçülen ya beyaz/siyah üst çubuğu (`#ffffff`, `#000000`, `#0E0E10`,
  `#0e0e0e`, `#141416`, `#07070d`, `#0b1310`), ya üç ayrı markada aynı çıkan şablon değeri
  (`#da532c` — PornGo, XXXFiles, ThePornArea) ya da Facebook eklentilerinin `#2b5797`'si
  (PornTrex). Bu yüzden 35 satırın hepsi `ADULT_PLATE = #7A1F2B` taşıyor; uydurma marka rengi yok.
  Toplamda 54 satırın 48'i plaka, 6'sı 1.4.5'te ölçülmüş gerçek `<meta>` beyanı.
- **`space` alanı 3 satıra daha yayıldı**: xMegaDrive (`/search/big%20tits` → **403 Forbidden**,
  tireli → 200), NePorn (`%20` → **"Access Denied"**, tireli → "Search Results for big tits") ve
  CzechVideo (`%20` → 200 ama başlık "New Porn Videos", yani sorgu yok sayılıyor; tireli →
  "Big Tits Porn Videos"). Kalan yol-şablonlu satırlar (XXXFiles, PornSlash, WatchPorn, NetFapX,
  Japanese ASMR) `%20` ile de başlıkta yankı veriyor, dokunulmadı. `space` taşıyan satır sayısı
  4 (SxyPrn + 3 yeni) ve selftest bunu kilitliyor.
- **Karolar**: `npm run logos:engines` artık **84 karo** üretiyor (24 resmî vektör, 1 el yapımı,
  **59 harf plakası**); 35 yeni dosya `assets/engines/`'e girdi ve `engine-logos.js`'e import +
  tablo anahtarı olarak bağlandı. `simple-icons` paketi bu 35 markanın hiçbirinin vektörünü
  taşımıyor (çevrimdışı paket), o yüzden hepsi +18 plakasında harf karosu.
- **Sözlük değişmedi**: kapı metinleri sayıyı `{count}` ile ana süreçten aldığı için yeni motor
  başına anahtar gerekmedi — `npm run check:i18n` yine **2036 anahtar / PASS**.
- **Selftest** 141 kontrolde kaldı, ama +18 kontrollerinin sayıları 19 → **54** ve 49 → **84**'e
  çıktı; üç yeni assert eklendi: `space` taşıyan satır sayısı 4, 35 theporndude satırının hepsi
  plaka renginde ve kapalı doğuyor, tireli şablonlarda `%20` kalmıyor. Canlı arayüz yürüyüşü artık
  30 çipten **84 çipe** çıkıyor ve **54** +18 rozeti sayıyor.

## Komut paleti (Ctrl K)

Tek kutudan dört iş yapılır; palet ekranın ortasında, arka plan karartmalı ve
kaydırması panelin içinde kilitlidir:

- **Türkçe uyumlu bulanık eşleştirme**: `gorunum` → "Görünüm", `sekme ac` → "Yeni gömülü
  sekme aç". Katlama 1:1 yapıldığı için vurgulanan harfler orijinal metinde kaymaz.
- **Gruplar**: Sayfalar · İşlemler · Sekme yapısı · Bağlantılar · Son kullanılanlar.
- **Son kullanılanlar** (8 kayıt) ve **son sorgular** (6 kayıt) `novus-data.json`'da saklanır.
- Eşleşmeyen sorgu **adrese veya aramaya** düşer: `!gh` kısayolları, URL algılama,
  `Ctrl Enter` ile gömülü sekmede açma.
- Klavye: `↑ ↓ Tab Home End` gezinme, `Enter` çalıştırma, `Esc` paleti kapatır.

## 5 sekme yapısı

Gömülü tarayıcının sekme şeridi beş farklı okuma dengesinden birini seçer; seçim
`settings.tabLayout` içinde kalıcıdır ve Ayarlar → "Sekme görünümü" kartından,
Tarayıcı sayfasındaki `::: Dikey ▾` düğmesinden, komut paletinden veya
`Alt Shift 1…5` kısayolundan değiştirilebilir (kartların üzerinde canlı CSS önizleme var):

| Yapı | Kısayol | Ne için |
| --- | --- | --- |
| **Pill** | `Alt Shift 1` | Az sekme, en sade görünüm |
| **Bağlı** (chrome) | `Alt Shift 2` | Adres çubuğuna bitişik, alışıldık |
| **Kompakt** | `Alt Shift 3` | Yalnızca simge → sayfaya maksimum yer |
| **Dikey** | `Alt Shift 4` | Sol ray, çok sekme açanlar için |
| **Değiştirici** | `Alt Shift 5` | Şerit yok; arama kutulu geçiş paneli |

Beş yapının hepsinde sekme **aşağıya sürüklenince ayrı pencereye ayrılır** (0.8.0) ve
ayrılmış sekme rozetle işaretlenir; sürükleyemeyen için aynı iş `Ctrl Shift D` tuşundadır (0.9.0).

## Kısayollar

- `Ctrl K` komut paleti · `F1` kısayol penceresi · `Alt 1…9` sayfalar · `Alt B` kenar çubuğunu daralt/genişlet
- `Alt Shift 1…5` sekme yapısı · `Ctrl T` yeni sekme · `Ctrl W` sekmeyi kapat · `Ctrl Shift T` son kapanan sekmeyi geri aç · `F5` yenile
- `Ctrl H` geçmiş paneli · Tarayıcı sayfasında `Ctrl Tab` şeritte dolaş · Link Hub'da `V` kart/liste, `F` filtre
- `F11` tam ekran (her sayfadan; tarayıcıdaysa kabuk da gizlenir) · tam ekranda `Esc` çıkış,
  sol üstteki düğme kenar çubuğunu **geçici** açar
- Sekmeyi sürükleyip **aşağıdaki alana bırak** → ayrı pencere · ayrı pencerede `Ctrl W`
  sekmeyi, `F5` sayfayı yeniler · tepsi simgesine tek tık pencereyi geri getirir
- `Ctrl Shift D` aktif sekmeyi **ayırır / geri alır** (0.9.0) — sürükleme olmadan da aynı iş
- `Ctrl Shift P` **gizli sekme** açar (geçmişe, yığına ve oturuma yazmaz) · `Ctrl Shift X` açık
  sekmeyi **sansürler** — adresin yerini "bu sekme sansürlenmiştir" uyarısı alır (1.4.0)

> `Alt Shift 1…5` `event.code` (Digit1…Digit5) ile eşleşir: Alt+Shift klavye
düzenine göre üretilen karakteri değiştirir, fiziksel tuş sırası değişmez.

## Tasarım sistemi

- Tailwind v4 (CSS-first: `@theme inline`, `@custom-variant dark`, `@utility`) + OKLCH
  shadcn token sözleşmesi; koyu tema varsayılan.
- shadcn/ui primitifleri elle taşındı (dialog, select, tabs, switch, checkbox, progress,
  tooltip, separator, scroll-area, slot) — CVA + `cn`.
- Framer Motion: `layoutId` geçişleri (aktif nav, hedef, tema, sekme yapısı kartı,
  hub görünüm düğmesi), `AnimatePresence mode="wait"` rota animasyonları, kademeli ızgaralar.
- `<MotionConfig reducedMotion="user">` + CSS `prefers-reduced-motion`: sistemde
  "animasyonları azalt" açıksa yaylar ve geçişler devre dışı kalır.
- Erişilebilirlik: `:focus-visible` halkası, `aria-pressed`/`aria-expanded`/`role="combobox"`,
  daraltılmış kenar çubuğunda etiketler `Tooltip` ile geri gelir.
- Çökme güvenliği: `ShellErrorBoundary` React bir hatasında boş pencere yerine
  "Novus arayüzü durdu" kartı gösterir ve tek tıkla arayüzü yeniden yükler.
- Üstteki arama kutusu (omni) öneri paneli açar: son sorgular, URL ise "içte/dışta aç",
  değilse motor başına tek satır + "kayıtlı bağlantılarda ara".
- Marka logoları `simple-icons`'tan ham SVG olarak alınır, path verisi çıkarılır ve
  `EngineLogo` / `SiteLogo` / `BrowserLogo` üzerinden gerçek renkli logo olarak çizilir.
- Novus logosu tek vektörde yaşar: `assets/novus-logo.svg` ile
  `src/renderer/components/icons/brand.jsx` (`NovusMark`) aynı geometriyi kullanır;
  `npm run icon` bunu PNG/ICO'ya çevirir.

### Açılır listeler ve gömülü sayfa

`WebContentsView` bir alt penceredir: Windows'ta her zaman uygulamanın kendi DOM'unun
üstünde çizilir, hiçbir `z-index` onu geçemez. Bu yüzden açılır liste/açılır panel
sekme dikdörtgenine değiyorsa menü sayfanın altında kayboluyordu. Çözüm tarayıcıların
yaptığı: **menü açıkken gömülü sayfa kenara alınır**.

- `src/renderer/lib/overlay.js` açık overlay'leri sayar; `AppShell` sayaç sıfır olduğunda
  görünümü yeniden bağlar, her açıkken ayırır. Bu yalnızca görünürlüğü yönetir —
  seçtiğin sekme yapısı yine `settings.tabLayout` içinde kalıcıdır.
- Radix `Select` kapanınca içeriğini gizli bir `DocumentFragment` içinde **monteli tutar**
  (tetikleyici seçili etiketi çizebilsin diye); bu yüzden kayıt montaj ömrüyle değil,
  `open` durumuyla yapılır — aksi halde her Select bir sızıntı bırakır ve sayfa bir daha
  geri gelmez.
- Giriş animasyonu `data-[state=open]` ile sınırlı: Radix `Presence`, kapanışta
  `animationend` bekleyip beklememeye **kapanan öğenin** hesaplanmış `animation-name`
  değerine bakarak karar verir; her zaman açık bir `animate-[fade]` sınıfı sonsuza kadar
  bekletir (kapalı menü DOM'da kalır, sayfa gizli kalır).
- Panel genişliğini satırlar belirler: en dar hâli tetikleyici genişliği, en geniş hâli
  pencere. Uzun açıklama satırları kırpılmaz; `collisionPadding` + `align="end"` ile
  kenarda taşmaz. Seçili satır `check` göstergesiyle işaretlidir.
- Bildirimler de aynı kısıttan etkilenir: Tarayıcı sayfasında toast **sağ üste** çıkar,
  aksi halde görünmez.
- Hızlı arama (omni) öneri paneli de içerik alanına taştığı için aynı kaydı kullanır;
  ipucu balonları (tooltip) bilinçli olarak kaydolmaz — her gezinmede sayfayı gizlemek
  kırpılan bir tooltip'ten daha kötü olurdu.

## Dosya yapısı

```
src/main/
  index.js      pencere, menü, --selftest / --shot / --server modları
  window-fullscreen.js  tam ekran ölçü bekçisi (1.1.0): normalken x/y/w/h + maximized not eder,
                        çıkışta (F11, Esc, menü, sekme geçişi) geri uygular
  tray.js       sistem tepsisi: saf menü şablonu, kapatma kararı, haftalık rapor kısayolu
  protocol.js   ayrıcalıklı app://novus şeması (derlenmiş ES modulleri yüklemek için)
  browsers.js   tarayıcı keşfi (registry + bilinen yollar)
  opener.js     tarayıcıya URL teslimi, çok motorlu/çok tarayıcılı arama
  links.js      bağlantı kütüphanesi CRUD
  engines.js    harici arama motorları + doğrulama + operatör ayrıştırma + derin arama planı
                + 1.4.5: ADULT_ENGINES (19 satır), ALL_ENGINES, tek süzgeç `visibleEngines`
                ve `reconcileEngines` + 1.5.0: aynı dizi theporndude satırlarıyla 54'e çıktı
  tabs.js       WebContentsView sekme yönetimi (sıralama + ayrı pencereye ayırma + 1.0.0 oturum
                + 1.3.0: uyuyan sekmeler, çalışma alanı uygulama, kapanan sekme yığını
                + 1.4.0: sansürlü/gizli sekme yürütmesi, adres sızdırmayan anlık görüntü)
  cleaner.js    çöp hedefleri + güvenli silme motoru (altı kilit, yönetici adımı, geçmiş)
  startup.js    başlangıç yöneticisi (StartupApproved baytları, .reg/JSON yedekleri)
  procs.js      süreç listesi, öncelik, korumalı sonlandırma, oyun anahtarları
  apps.js       Başlat menüsü + Steam taraması, kimlikle açma
  disk.js       disk alanı haritası (sürücüler, bütçeli klasör taraması, junction atlama)
                + 1.1.0: akan ilerleme, on analiz, sistem yiyenler, anlık görüntü/fark, CSV/JSON
  design.js     Tasarım Stüdyosu kapısı: 80 token'ı sanitize edip çözer, varsayılanı saklamaz (1.1.0)
  adblock.js    AdBlock Plus sözdizimli filtre listesi motoru + sayaç + kozmetik (1.1.0)
  audio.js      Web Audio GainNode yükselticisini gömülü sekmeye enjekte eder (1.1.0)
  repair.js     onar kataloğunun yürütme motoru + dört kilit + repairLog (1.1.0)
  security.js   altı katmanlı, salt okur güvenlik taraması + securityLog/securityRules (1.1.0)
  history.js    göz atma geçmişi: 500 satır, tekrar birleştirme, başlık tamamlama, süzgeç (1.3.0)
  workspaces.js adlandırılmış sekme kümeleri: 20 küme × 12 sekme, harf duyarsız ad (1.3.0)
  installed.js  üç Uninstall kökünü okur, bileşen/güncelleme satırlarını eler, onaylı kaldırma (1.3.0)
  ports.js      TCP Listen/Established + UDP dinleyicileri (PowerShell enum), salt okur (1.3.0)
  defender.js   Defender hızlı tarama: Start-MpScan → MpCmdRun, securityLog'a 'defender' satırı (1.3.0)
  censor.js     sansür listesi: etki alanı kuralları, alt alan kapsama, günlük süre limiti + 15
                saniyelik sayım, scrypt PIN kapısı (1.4.0)
  notes.js      sekme notları: 200 satır × 2000 karakter, etki alanı eşleşmesi, arama (1.4.0)
  datapack.js   tek JSON tarayıcı paketi: çalışma alanları + sansür + notlar, birleştirmeli
                içe aktarma, ayar/geçmiş/PIN taşımaz (1.4.0)
  adult.js      +18 kapısı: yalnızca harfi harfine onayla açılır, kapatmak serbest; yedi
                sınırın hepsinde aynı süzgeci koşar (1.4.5)
  downloads.js  will-download kancası, hız/ilerleme, duraklat/sürdür/iptal + 40 kayıt (1.2.0)
                + 1.3.0: `isTabBusy` ile uyuyan sekme denetimi
  gpu.js        grafik adaptörü + sürücü sürümü/durumu algılama + çevrimiçi denetim
  profiles.js   oyun profilleri: izleyici, otomatik öncelik, geçici Game DVR kuralı, aday sınıflandırıcı
  schedule.js   haftalık görev XML'i, .reg yedekleri, güvenli zamanlanmış temizlik
  netdiag.js    ping/tracert sarmalayıcısı + yerelden bağımsız çıktı ayrıştırma
  health.js     batarya yıpranması + disk durumu/SSD-HDD/TRIM (salt okur CIM)
  backup.js     ayarlar + profiller + .reg yedeklerini tek dosyada taşıma
  report.js     Markdown sistem raporu üretimi ve güvenli dosya yazımı
  update.js     güncelleme akışı: üç kaynak, manifest ayrıştırma, sha512, indirme, onaylı kurulum
                + 1.0.0: kurulumu kapanışa kuyruklama (pendingInstall / runPending)
  lang.js       ana sürecin sözlüğü (settings.lang → tr/en, `t()` ve `{yer tutucu}` doldurma)
  boost.js      salt okunur sistem teşhisi (tarama için cleaner.js'i yeniden dışa aktarır)
  novus-stream.js  kurulum tespiti, sürüm okuma, başlatma/odaklama
  store.js      %APPDATA%\Novus\novus-data.json (atomik yazım, eski veriyi taşır; 1.0.0'da
                `session` ve `pendingInstall` alanları da burada yaşar)
  ipc.js        tüm IPC uçları
  selftest.js   141 doğrulama (main + canlı arayüz probe'ları; `--launch` ile +2)
  win/registry.js  `reg export` tabanlı, UTF-16 güvenli registry okuyucu (REG_EXPAND_SZ dahil)
  win/clean-elevated.ps1  yönetici adımı yardımcısı (id → yol tablosu, UAC, sonuç/ilerleme)
src/shared/         locales/tr.json + locales/en.json (2036 anahtar; ana süreç ve arayüz aynı
                    dosyayı okur) · design-tokens.json (80 token, sekiz grup) ·
                    adblock-rules.txt (173 hazır kural) · repair-catalog.json (28 onarım, iki dilli)
                    · security-signatures.json (uygulamayla gelen imza seti)
src/preload/    contextBridge → window.novus
src/renderer/   React arayüzü (App.jsx, main.jsx)
  components/   shell/ (Sidebar, TopBar, CommandPalette, AppShell, ShortcutsDialog — 1.3.0,
                AdultControl — 1.4.5: +18 çipi + tek onay perdesi + bilgi şeridi + rozet),
                browser/ (TabStrip: 5 sekme yapısı + LayoutPreview + sürükle-bırak + sağ tık menüsü
                + uyku çipi — 1.3.0), boost/ (JunkCleaner, StartupManager, GameBoost, ProcessList,
                GpuDrivers, ScheduledClean, GameProfiles, NetDiag, PortsList — 1.3.0),
                disk/ (DiskMap: treemap · halka · çubuk; Analyses, SystemCards, HealthCard),
                repair/ (RepairCatalog, SecurityScan, InstalledApps — 1.3.0),
                AppLauncher, GamesLibrary, ui/, hub/, icons/ (+ engine-logos.js: 84 marka
                karosunu içe aktarır — 1.4.5'te 19, 1.5.0'da 35 +18 plakası eklendi), UpdateCard (güncelleme
                kartı) + LanguageGate (ilk açılış sorusu) — 0.9.0
  lib/          store, router (hash), omni, actions, api, nav, format, bus, cn, treemap, fuzzy,
                overlay (açık popup sayacı), fullscreen (0.7.0 tam ekran durumu), markdown (1.2.0:
                güvenli sürüm notu çizici), i18n (0.9.0: useT / tNow / setLang, sözlük aboneliği),
                design (1.1.0: tokenları CSS değişkenine çevirir, <html> üstüne anında yazar),
                shortcuts (1.3.0: F1 penceresinin üç grubu, paletle aynı satırlar),
                settings-search (1.3.0: 14 kartın anahtar + eş anlamlı arama tablosu)
  pages/        Hub, Browser, Search, Stream, Boost, Repair, Disk, Launcher, Icons, Settings
                (Settings'te 1.0.0: SessionCard — kayıtlı şerit + anahtar + "Kaydı temizle";
                1.1.0: DesignStudioCard, reklam engelleyici, ses yükseltici ve yedek karşılaştırma
                kartları · Repair: Performans'tan taşınan dört blok + 28 onarım + Güvenlik Taraması)
  styles/       globals.css (Tailwind v4 tema + utility'ler)
scripts/        shots.cjs, make-icon.cjs, check-icons.cjs, check-i18n.cjs, check-dist.cjs,
                engine-logos.cjs (1.1.0: marka karolarını üretir, ağa çıkmaz),
                probe-stream.js, inspect-browsers.js
assets/         novus-logo.svg · brand/ (Novus Stream işareti) · engines/ (1.1.0'da 30, 1.4.5 ile
                49, 1.5.0 ile 84 marka karosu — bundle'a gömülmez, `app://` üzerinden dosyanın kendisi
                servis edilir)
build/          icon.png / icon-<size>.png / icon.ico (electron-builder için hazır)
dist/renderer/  vite çıktısı (index.html + assets/novus.js + novus.css) — üretilir, commit'lenmez
release/        electron-builder çıktısı (Setup/Portable .exe + latest.yml + win-unpacked)
shots/          npm run shot çıktısı
```

Renderer `file://` üzerinden çalışamaz (Chromium, `file:` altında `type="module"`
kabul etmez), bu yüzden uygulama kendi `app://novus` şemasını kaydeder ve
`dist/renderer` içeriğini oradan servis eder. Çıktı yoksa açılışta ne yapılması
gerektiğini anlatan bir uyarı sayfası gösterilir.

## Veri ve yeniden adlandırma

Novus, `%APPDATA%\Novus\novus-data.json` kullanır. İlk açılışta o dosya yoksa ve
eski `%APPDATA%\PCperform\pcperform-data.json` varsa bağlantılar/motorlar/ayarlar
**bir kez** kopyalanır (orijinal dosya silinmez). `app.setName('Novus')` çağrısı
`store` yüklenmeden **önce** yapılır; `%APPDATA%` klasör adını `app.name` belirler.

## Doğrulama

```powershell
npm run selftest    # === 141/141 passed ===
npm run shot        # shots/{hub,browser,search,stream,boost,disk,launcher,icons,settings,palette}.png
                    # + browser-{pills,chrome,compact,vertical,switcher}.png
npm run shot dropdown  # sekme yapısı menüsü: gömülü sayfa açıkken menüyü yutuyor mu
npm run shot boost    # 1.1.0'dan itibaren salt bilgi paneli (işlem düğmesi yok)
npm run shot repair   # Onar sayfası: onar kataloğu, çöp kartı, başlangıç yöneticisi
npm run shot junk     # onay diyaloğu (silme düğmesine asla basılmadan çekilir)
npm run shot uac      # yönetici adımı diyaloğu (UAC hiç tetiklenmeden)
npm run shot diskmap gpu profiles engines  # 0.6.0: harita, sürücü kartı, profiller, motor tablosu
npm run shot 'search launcher'  # derin arama ve uygulama başlatıcı sayfaları
npm run shot hub stream   # istenen sayfaları tek tek yeniden üret
npm run shot fullscreen tabmenu  # tam ekran kabuğu + sekme sağ tık menüsü
npm run shot peek     # tam ekranda gizli kenar çubuğu: sayfa ayrılıyor mu
npm run shot netdiag detect health backup games  # ağ, otomatik algılama, sağlık, yedek, kütüphane
npm run shot tray weekly detached  # 0.8.0: tepsi kartı, haftalık rapor anahtarı, ayırma rozeti
npm run shot update lang langgate  # 0.9.0: güncelleme kartı, dil kartı, ilk açılış sorusu
npm run shot session updatequeued  # 1.0.0: sekme oturumu kartı, kurulum sırası
npm run shot repair design adblock audio repairdialog  # 1.1.0: Onar sayfası, stüdyo, engelleyici, yükseltici, onay diyaloğu
npm run shot diskring diskbars eaters security  # 1.1.0: halka/çubuk haritası, sistem yiyenler, tarama kartı
npm run shot downloads  # 1.2.0: indirme paneli (tarayıcı sayfası; geçmiş satırları bellekte tohumlanır)
npm run shot shortcuts setsearch  # 1.3.0: F1 kısayol penceresi, Ayarlar araması (1/15 süzgeci)
npm run shot installed ports      # 1.3.0: kurulu uygulamalar kartı + bağlantı noktaları (canlı tarama)
npm run shot censor censormenu private notes censorcard  # 1.4.0: uyarı kartı, sekme menüsü, gizli şerit, not paneli, Ayarlar sansür kartı
npm run shot adultgate adult  # 1.4.5: +18 onay perdesi (düğmeye basılır, onay işaretlenmez) ve açılmış liste + bilgi şeridi
```

**Çizilen sayfa denetlenir** (1.1.0): `--page=` değeri `src/main/index.js → SHOT_PAGES` listesinde
yoksa kabuk sessizce `#/hub`'a düşüyor ve ekran görüntüsü **yazılıyordu** — yani yanlış sayfayı
doğru diye belgeleyen bir tuzak. Onar sayfası eklendiğinde tam olarak bu oldu. Artık kare
alınmadan önce çizilen rota (`[data-page]`) istenenle karşılaştırılır; tutmazsa dosya hiç
yazılmaz ve `shots.cjs` koşuyu FAILED sayar.

Selftest mağazayı, URL çözümlemeyi, 30 + 54 motorluk kataloğu (+18 kapısının yedi sınırını da),
operatör ayrıştırma + zaman
penceresi + derin arama planını, motor argv'lerini, tarayıcı keşfini, Novus Stream
kaydını ve sürüm karşılaştırmayı, derlenmiş bundle'ı, `app://` üzerinden React kabuğunun
ayağa kalktığını, 10 rotanın gerçekten render olduğunu ve sekme yaşam döngüsünü kontrol eder.
Kabuk kontrolleri: paletin **gerçekten ortada** açıldığı + filtre/vurgu çalıştığı,
beş sekme yapısının da çizildiği ve kalıcı olduğu, üç sekme varken her yapının
sekmeleri gerçekten boyadığı, **sürükle-bırak sıralamanın ve orta tıkla kapatmanın**
ana sürece yansıdığı, kenar çubuğu daraltma / hub görünüm / kısayol listesi
bağlantıları, açılır listelerin gömülü sayfanın **üstünde** çizildiği (ve kapanınca
görünümün geri geldiği, kayıt bırakmadığı) ve **yakalanmamış renderer hatası olmadığı**
doğrulanır.

**Zamanlayıcı bütçeleri (1.5.0):** `Zamanlanmış temizlik` kartındaki çalışma düğmesi günlüğe satırı
iş **bitince** yazıyor (`.reg` yedekleri + temizlik + haftalık rapor + güvenlik taraması + disk nabzı).
Aynı makinede art arda iki koşunun satırları ölçüldü: toplam **44 s** ve **69 s**. UI denetlemesi
45 s beklediği için ikinci koşulda satıra yetişemiyor ve kart denetlemesi `sched-run` adımında
düşüyordu; bütçe ölçülen en kötü sürenin yaklaşık iki katına (**150 s**) çıkarıldı — beklenti yine
`data-sched-at` değerinin gerçekten değişmesidir, koşul gevşetilmedi. Bu uzama `--selftest` zorunlu
çıkış bekçisinin 10 dakikalık tavanına dayandığı için bekçi **15 dakikaya** alındı.

Aynı kartın profil adımı da sessiz bir tuzağı ortaya çıkardı: "Şimdi uygula" bir PowerShell süreç
sorgusu çalıştırıp 1–3 saniye boyunca kartın meşgul anahtarını tutuyor, satır silme işlevi ise ilk
satırda meşgulse tıklamayı **hiçbir hata vermeden yutuyor**. Denetleme sabit 900 ms beklediği için
makine yüklenince silme hiç olmuyor ve satır DOM'da kalıyordu. Artık önce düğmenin gerçekten
tıklanabilir olması bekleniyor, sonra silme satır düşene kadar yineleniyor; beklenti yine aynı
(satır DOM'dan gidecek ve depoda iz kalmayacak). Üç düzeltmenin ardından soğuk koşu **141/141**.

Çöp temizleyici kontrolleri ayrı bir sınıf: koruyucu birim testleri (içerme,
kök sağlamlığı, onay/biçim/id redleri, `--selftest` id kısıtı) ve **kum havuzunda**
gerçek silme — alt klasörler gider, kök klasör kalır, junction'un gösterdiği yer
dokunulmaz kalır, başka bir sürecin kilitlediği dosya "atlandı" olur. Arayüz akışı
seçim → diyalog → **Escape ile iptal** (hiçbir şey silinmez) → "anladım" kutusu →
ilerleme olayının renderer'a ulaşması → sonuç paneli → geçmiş kaydı üzerinden
doğrulanır; tüm bunlar boyunca tek bir gerçek kullanıcı klasörüne dokunulmaz.
Yönetici adımı ayrıca doğrulanır: `cleanElevated()` onay/id redleri, yardımcının
`-SelfTest` ile kum havuzunu UAC'siz temizlemesi (freed/deleted, ilerleme olayı,
`elevated` geçmiş kaydı) ve yönetici diyaloğu akışı (onay kilidi → "Yönetici
olarak sil" → sonuç → `yönetici` rozeti); gerçek bir UAC istemi hiç açılmaz.

0.5.0 kontrolleri: başlangıç onay baytları + `HKCU\...\Run` altında gerçek bir kum
girdisinin kapatılıp geri açılması (`.reg` + JSON yedeği dahil, Run değeri silinmeden),
`REG_EXPAND_SZ` (`hex(2)`) çözümlemesi, süreç yöneticisinin gerçek bir PowerShell
çocuğuna öncelik atayıp onaysız/kendi/PID 4 sonlandırmayı reddetmesi ve çocuğu
`confirm: true` ile kapatması, oyun anahtarı idempotent redleri + kum DWORD yazımı,
Steam VDF ayrıştırıcıları + gerçek Başlat menüsü taraması + bilinmeyen id reddi,
sekme sürükle-bırak/orta tık arayüz probe'u, derin arama arayüzü (operatör rozetleri,
`tbs=qdr:w`, akademik + tam ifade satırları, yerel bağlantı eşleşmesi) ve Performans /
Hızlı Başlat kartlarının canlı veriyle çizilmesi (favori aç-kapa dahil).
0.6.0 kontrolleri: `validateEngine` ekle/düzenle/kısayol-kimlik çakışma kuralları;
kum havuzunda disk taraması (gerçek boyutlar, junction atlanması, dosya sayısı, göreli/dosya/
olmayan yol redleri) ve disk sayfasının canlı arayüzü (sürücü düğmeleri, ilk sürücünün
taranması, treemap kutularının kapsayıcı içinde kalması, en büyük kalemler, taşma yok);
GPU üretici/sürüm/tarih/durum ayrıştırıcıları + canlı algılama; oyun profilleri
(doğrulama, özel adlı yardımcı sürece watcher `tick`'i ile öncelik atama, tekrar
uygulamama, çıkışta temizlenme, "Şimdi uygula" redleri); zamanlanmış temizlik
(Task Scheduler XML gidiş-dönüşü, geçersiz gün/saat, selftest görev kurma reddi,
`safeTargets` süzgeci, kum havuzu temizliği + gerçek `.reg` yedekleri + `scheduleLog`);
motor arayüzü (diyalogdan ekleme, önizleme, ad düzenleme, varsayılan aç/kapat, kaldırma);
GPU / zamanlanmış temizlik / oyun profili kartları ("Şimdi çalıştır" ile kum havuzu
hedefinin silinmesi, profil ekle-düzenle-sil, taşma kontrolleri).
0.7.0 kontrolleri: **tam ekran gidiş-dönüşü** — düğmeye gerçekten tıklanır, kabukta
`data-fullscreen="1"` görülür, kenar çubuğunun DOM'dan kalktığı (10 rota korunarak), sekme
şeridinin ve geçici aç düğmesinin kaldığı, rayın dışına tıklayıp kapandığı ve pencerenin
eski boyutuna döndüğü doğrulanır; ayrıca ray açıkken **görünümün gerçekten ayrıldığı**
(`tabs.list().attached === false`) ve katman kapanınca geri bağlandığı ana süreçten
okunarak doğrulanır; **sağ tık menüsü** yerleşimi; **ağ ayrıştırıcısı**
Türkçe/İngilizce `Packets: Sent =`, `time<1ms` / `zaman<1ms` ve ondalık virgüllü gerçek
çıktılarla, hedeflenemeyen adres reddi; **sağlık** kartı ortam türü (SSD/HDD) regresyonu —
`Win32_DiskDrive.MediaType` "Fixed hard disk media" SSD'yi HDD saymaz, `Get-PhysicalDisk`
modeliyle eşleştirilir; **yedek** dışa → içe aktarma gidiş-dönüşü (ayarlar + profiller +
`.reg` şeması, bozuk/şemasız dosya redleri); **yedek klasör ayrımı** — geri yüklenen setler
`backups/imported` altına yazılır ve `backups/scheduled` budaması yalnızca kendi sayısal
damgasını tanır (adlandırma nedeniyle az önce yazılan anlık görüntünün silinmesi böyle
engellenir); **sistem raporu** dosya yolu kısıtı (yalnızca
`userData` altı, `..` redi); **oyun adayı sınıflandırıcısı** (arka plan yardımcılarının
elenmesi, bilinen oyun eşleşmesi, çalışmayan aday redi).
0.8.0 kontrolleri: **tepsi** — menü şablonunun satır sırası, onay kutusunun tıklama
öncesindeki durumu, her satığın tıklanabilir olduğu, hata fırlatan eylemin ana süreci
çökertmediği, `shouldHideOnClose` doğruluk tablosunun dört satırı, `status()` alanları
(`reportsDir` gerçekten `report.reportRoot()`), 16 px'lik simge ve `closeToTray`
gidiş-dönüşü; **sekme ayırma** — ayırma sonrası pencere sayısının arttığı, görünümün
`getBounds()` ile ayrı pencerenin **iç alan kutusunun** birebir örtüştüğü (≤1 px),
`snapshot().tabs[].detached` + şeritteki rozet, ikinci sekme dururken **sayfanın yeniden
yüklenmediği** (görünüm nesne kimliği değişmiyor), aynı sekmeyi ikinci kez ayırma reddi,
geri alınca sekmenin etkin kaldığı / şerit genişliğine döndüğü / pencere sayısının
eski değerine indiği ve ayrıyken kapatmanın sızıntı bırakmadığı; **haftalık rapor** —
`weeklyReport` kapalıyken hiç dosya yazılmaması, açıkken `reports/novus-rapor-….md`
üretmesi ve günlük satırına işlenmesi, sürgünün en eski üç raporu silmesi.
0.9.0 kontrolleri: **i18n eşitliği** — iki sözlüğün anahtar kümeleri ve `{yer tutucu}` adları
birebir aynıdır (≥260 anahtar), ve `src/` altında `t('…')` ile çağrılan **her anahtar**
sözlükte vardır; kalıp (`t(\`update.reason.${x}\`)`) kullanan yerler önek olarak taranır, böylece
bir çevirinin eksik kalması kod derlenirken değil kontrollerde yakalanır. Ayrıca ana sürecin
`lang.t()` çağrısı kaydedilen dili izler ve bozuk girdiyi normale çevirir. **Klavyeyle ayırma**
— `Ctrl Shift D` basılınca sekmenin gerçekten kendi penceresine geçtiği
(`snapshot().tabs[].detached` + `detachedWindow(id)`), bildirimin geldiği, ikinci basışın (ve
`menu:toggleDetach` menü kısayolunun) sekmeyi geri aldığı, geri alınca görünümün tekrar kabuğa
bağlı olduğu doğrulanır. **Dil kartı** — Türkçe → İngilizce geçişinde kenar çubuğu etiketinin,
omni yer tutucusunun ve **yerel menünün** gerçekten çevrildiği, `document.documentElement.lang`
değerinin değiştiği, kartın yatay taşmadığı ve geri dönüşte her şeyin Türkçe olduğu okunur.
**Güncelleme kartı** — bu süreçte ayağa kalkan bir `127.0.0.1` beslemesine karşı: manifest
çözülür, `data-update-download` belirir, tıklanınca `start/progress/done` olaylarının geldiği,
bayt sayacının doğru olduğu (`total` = paket boyutu), `sağlama doğrulandı` yazısının kartta göründüğü,
kurulum butonunun onay işaretlenmeden **pasif** kaldığı ve son adım hiç tıklanmadan bırakılır;
aynı sunucunun `sha256:<hex>` **etiketli** ikinci manifesti de indirilir — böylece GitHub'ın gerçek
biçimi ağ üzerinden değil, yerel bir soket üzerinden de doğrulanmış olur (iki hash birlikte koşar).
Ana düzeydeki kontrol ise yerel klasör kaynağıyla ağsız denetimi, yanlış digest reddini, etiketli
sha256 bildiriminin **doğru algoritmayla** doğrulandığını, `md5:` gibi bilinmeyen bir etiketin
geçmediğini, arşivin `not-executable` sayılmasını ve bozuk `.exe`nin `spawn` reason ile düşüşünü
sınar. Gerçek bir GitHub indirmesi ve gerçek bir kurulum paketi **hiç çalıştırılmaz** — selftest
ağdan bağımsız kalır; yayınlanmış beslemeye karşı denetim ayrı ve tek seferlik yapılır.
1.0.0 kontrolleri: **paketleme sözleşmesi** — sürümün semver olduğu, derlenmiş arayüzün
`dist/renderer/**/*` ile pakete girdiği, yükseltilmiş PowerShell betiğinin asar **dışında**
bırakıldığı, çıktının `release/` klasörüne yazıldığı ve `.gitignore`'un `dist/`, `release/`,
`.tmp/` ürettiklerini dışarıda tuttuğu okunur; NSIS'in tek tıklama yerine klasör sordurduğu,
masaüstü + başlat menüsü kısayollarının ve kaldırma listesindeki adın `Novus` olduğu,
paket adlarının `Novus-Setup-…` / `Novus-Portable-…` biçiminde sabitlendiği, otomatik
yayınlamanın kapalı olduğu, imza zaman damgasının (standart + RFC3161) ayarlı olup ayarlara
**hiçbir sertifikanın gömülmediği**, dört simge dosyasının gerçekten var olduğu doğrulanır.
`dist`, `dist:portable` ve `dist:dir` betiklerinin üçü de doğru hedefi üretmeli **ve** arayüzü
derlemeden / paketi açıp denetlemeden geçemez; asar'ın gerçekten okunması `npm run
check:dist`'e bırakılmıştır. **Kapanışa kurulum** — gevşek onay (`confirm: 'yes'`) reddedilir,
kuyruğa alma diske `pendingInstall` yazar, kart `status().pending` üzerinden sırayı görür,
kapanışın kuyruğu gerçekten tüketmesi `before-quit` bağlayıcısı okunarak denenir, kuru
yürütme (`launch: false`) sırayı **silmez**, gerçek yürütme kaydı spawn'dan önce temizler ve bozuk
paketin `spawn` hatası **sıraya geri konur**, `cancelQueue` ve aradan silinmiş dosyanın
`missing` düşüşü ayrı ayrı doğrulanır; arayüzde "Novus kapatıldığında" tıklanır, rozet
`update.queued` yazısına döner, satır paket adını taşır ve "Sıradan çıkar" geri alır.
**Sekme oturumu** — şerit *sırasıyla* ve etkin indeksiyle yazılır, pencere kutusu diske geçer,
ekran dışı konum reddedilir, çok küçük genişlik sınıra çekilir, geri yükleme üç sekmeyi doğru
konuma açar ama **hiçbirini yüklemeye başlamaz**, `restoreSession: false` yazmayı kapatır,
`clearSession` geri yüklemeyi `empty`'ye döndürür, kapanışta `saveSessionNow` çağrıldığı yine
kaynaktan okunur; Ayarlar'daki kart kabuk **yeniden yüklendikten sonra** gerçek sayılarla
(1440×900, 3 sekme) ve anahtar kapatınca şeridin silindiği biçimde denenir.
**Çevirinin derinliği** — `src/renderer` ve `src/preload` altında sözlük dışında kalmış tek bir
Türkçe karakterli satır bile kontrolü düşürür; tepsi menüsünün altı satırı ve rapor başlıkları
aynı fixture'dan **iki dilde** çizilip *öteki* dilin başlıklarının çıktıda hiç olmadığı aranır.
Ekran görüntüsü yakalayıcısı, verinin oturması için `html[data-novus-ready]` bayrağını ve
iskeletlerin bitmesini bekler. Kumanda penceresi hiç ekrana alınmadığı için Chromium'un
arka plan kısıtlaması kapatılır (`setBackgroundThrottling(false)`); aksi halde animasyonla
montelenen kartlar probe'ların beklediği son duruma hiç ulaşamaz ve kontroller soğuk
başlatmada dalgalanır. `--selftest` ayrıca `%TEMP%\novus-selftest` profilini işe
başlamadan **önce** siler: Electron kapanırken klasörü yeniden yarattığı için önceki
çalıştırmanın rapor/yedek artıkları orada kalıyor.

1.3.0 kontrolleri: **geçmiş deposu** — yalnızca http(s) kaydedilir, aynı adresin tekrarı satır açmaz
zamanı tazeler (referans için `second.at` önce kopyalanır — `record` canlı satırı döndürür),
`retitle` başlığı tamamlar, süzgeç ve 500 satır tavanı çalışır. **Geçmiş paneli** — `Ctrl H` açar,
tohum kayıtlar en yeni önce gelir, arama kutusu süzer, tek satır silinir, satır sekmeye açılır,
`Esc` kapatır ve overlay sayacı gömülü sayfayı kenara alır. **Çalışma alanları** — ad doğrulama ve
harf duyarsız güncelleme, 20 küme × 12 sekme tavanı; `applyWorkspace` `replace` ile şeridi kurar
(sabitler solda, ilk normal sekme etkin, kapananlar `Ctrl Shift T` yığına düşer), `append` yalnız
kalan yere ekler, boş küme reddedilir; panelden "Set UI" kaydedilip "Aç" ile geri kurulur.
**Uyuyan sekmeler** — `sleepAfter` 0 iken süpürme hiçbir şey yapmaz, süre dolunca yalnızca boşta
arka plan sekmesi uyur (etkin, sabit, ayrılmış, ses çalan, indirmesi süren ve bul çubuğu açık
olanlar muaf), şerit `sleeping` bayrağını görür ve uyandırmak adresi yeniden yükler; menüdeki
**Bu sekmeyi uyut** ve uyku çipi arayüzden okunur. **`Ctrl Shift T` yığını** — yalnızca gezilebilir
adresler düşer, yığın 25'te kırpılır, boşken `empty` döner. **Ayarlar araması** — "reklam" yalnızca
reklam kartını bırakır, sayaç `1/14` olur, `Esc` temizler ve elenen kart DOM'da `display:none` ile
kalır (iç durumu korunur). **F1 penceresi** — üç grup (`general`, `browser`, `hub`), on dokuz satır
ve `F1 / Ctrl K / Ctrl T / Ctrl W / Ctrl Shift T / Ctrl H / Ctrl F / Ctrl Shift D` girişleri;
açıkken `dialog:1` overlay olur, `Esc` kapatır, sayaç `0`'a döner. **Reklam listelerini yenileme**
— ikinci çağrı değişimi bildirir, silinen dosya `missing` olur ama `listFiles`'te kalır ve kuralı
yürürlükten kalkar; karttaki **Yenile** kayıp satırı `data-adblock-list-missing="1"` ile gösterir.
**Kurulu uygulamalar** — güncelleme/bileşen eleme ve MSI `/I` → `/X` dönüşümü saf sınanır; kart satır
çizer, **Kaldır** onay diyaloğunu açar ve kapatılır — hiçbir uygulama kaldırmaya girişilmez.
**Bağlantı noktaları** — geçici TCP durumları elenir, UDP dinleyici sayılır, dinleyiciler önce
sıralanır; kart canlı soketleri çizer, **Sonlandır** onay ister ve kapı `procs.kill`'in tek
korumasını kullanır — hiçbir süreç öldürülmez. **Defender** — sentinel/exit ayrıştırma, log satırı
biçimi ve diff atlaması; `quickScan` onaysız reddedilir, kart boşta `idle` kalır (tarama
başlatılmaz). Bu kontrollerin ek yükü yüzünden `--selftest` bekçi süresi 5 → 10 dakikaya çıktı.

## Sonraki sürümler

0.3.0 **çöp temizleyiciyi** (seçim + boyut önizleme + onay + ilerleme + geçmiş, altı
koruma kilidiyle), 0.4.0 **yönetici adımını** (bloklanan hedefler için tek onayla UAC),
0.5.0 **başlangıç yöneticisi**, **oyun güçlendirme**, **RAM / süreç yöneticisi**,
**uygulama ve oyun başlatıcı**, **sekme sürükle-bırak + orta tıkla kapatma**, 500 ikonluk
set, 10 yeni motor (30 toplam) ve derin aramayı ekledi. 0.6.0 **motor ekleme / düzenleme /
kaldırma** yönetimini, **disk alanı haritasını**, **grafik sürücüsü algılamayı**, **oyun
profillerini** ve **zamanlanmış temizliği** ekledi. 0.7.0 ise **tarayıcı tam ekranını**
(sekmelerle birlikte, geçici aç düğmesiyle), **grafik sürücüsü çevrimiçi denetimini**,
**oyun profili otomatik algılamayı**, **yedek içe/dışa aktarmayı**, **donanım sağlığını**,
**ağ teşhisini**, **oyun kütüphanesini**, **sekme sağ tık menüsünü**, **Markdown sistem
raporunu** ve **Hızlı Başlat denetimini** getirdi. 0.8.0 **sistem tepsisini** (kapatınca
tepside bekleme, tek tıkla hızlandırma / yeni sekme / sistem raporu), **sekme ayırmayı**
(sekmeyi aşağıdaki bırakma alanına sürükleyip yeniden yüklemeden ayrı pencereye alma,
rozet ve geri alma) ve **otomatik haftalık raporu** (zamanlanmış temizlik görevine bağlı
`reports/` dışa aktarımı, 6 raporluk sürgü) getirdi. 0.9.0 **arayüz dilini** (Türkçe +
İngilizce; ilk açılışta soru, Ayarlar'dan değişim, yerel menü ve tepsinin anında yeniden
çizilmesi), **güncelleme akışını** (manifest/GitHub/yerel klasör denetimi, sha512 doğrulamalı
indirme, iki adımlı onaylı kurulum) ve **klavyeyle sekme ayırmayı** (`Ctrl Shift D`) getirdi.
1.0.0 **paketlemeyi** (electron-builder: NSIS kurulumu + tek dosyalık taşınabilir sürüm,
`Novus` kısayolları, imza zaman damgası, paketi açıp denetlemeden geçmeyen `dist` betikleri),
**kapanışa kurulumu** (doğrulanan paket sıraya alınır ve Novus kapanırken kendiliğinden
başlar), **sekme oturumunu** (şerit sırasıyla, etkin sekmesi ve pencere konumuyla bir sonraki
açılışa taşınır; Ayarlar'dan kapatılır ya da temizlenir) ve **derin çeviriyi** (tepsi
bildirimleri, rapor başlıkları ve tüm arayüz metni sözlükte) getirdi. 1.1.0 **iki hatayı**
(yeni sekme kendi adresiyle açılır, tam ekrandan çıkış eski pencere ölçüsünü geri verir),
**Tasarım Stüdyosu'nu** (80 kalıcı arayüz ölçüsü), **yerleşik reklam engelleyiciyi** (AdBlock Plus
sözdizimi + sayaç), **%100 üstü ses yükselticiyi** (sekme başına + ana düzey), **Onar sayfasını**
(Performans salt bilgi paneline indi; çöp/görev/oyun/başlangıç blokları + 28 onarım), **altı
katmanlı Güvenlik Taraması'nı**, **yeniden çizilen disk haritasını** (üç görünüm, on analiz,
anlık görüntü farkı, dışa aktarma) ve **30 resmî arama motoru karosunu** getirdi; yol haritasının
dört maddesi (katalog metinleri, açılışta tepsi, yedek karşılaştırma, dar pencere) kapandı.
1.2.0 **indirme yöneticisini** (paylaşılan oturuma tek kanca, duraklat/sürdür/iptal, 40
kayıtlık geçmiş), **sayfada bul** şeridini (`Ctrl F`), **sabitlenen ve sessize alınan
sekmeleri**, **site başına reklam engeli** anahtarını + sekme sayacını, **onarım öncesi geri
yükleme noktasını**, **zamanlanmış güvenlik nabzını** (haftalık üç katman) ve **diff rozetlerini**,
**haftalık disk anlık görüntüsünü**, **Tasarım Stüdyosu'nun altı hazır profilini** + dışa/içe
aktarmayı ve güvenli çiziciyle **Markdown sürüm notlarını** getirdi. 1.3.0 **göz atma geçmişini**
(`Ctrl H` paneli, 500 satır, tekrar birleştirme), **çalışma alanlarını** (adlı sekme kümeleri;
panel + komut paleti), **uyuyan sekmeleri** (`sleepAfter` 15/30/60 dk + elle uyutma), **`Ctrl Shift T`
ile son kapanan sekmeyi**, **Ayarlar aramasını** (14 kart, iki dilli eş anlamlılar), **F1 kısayol
penceresini**, **reklam listelerini diskten yenilemeyi**, **kurulu uygulamalar yöneticisini**
(kayıt defteri + onaylı kaldırma), **bağlantı noktaları kartını** (onaylı sonlandırma) ve
**Defender hızlı taramayı** getirdi. 1.4.0 ise **sekme sansürünü** (adres yerine uyarı kartı,
etki alanı kuralları, `Ctrl Shift X`), **günlük site süre limitini** (on beş saniyelik sayım;
dolunca perde iner), **sansür PIN'ini** (yalnızca kaldırma kapısı, kilit bellekte çözülür),
**gizli sekmeleri** (`Ctrl Shift P`; geçmişe, kapanan sekme yığına ve oturuma yazmaz), **sekme
notlarını** (etki alanı rozeti, panelden arama/düzenleme/silme) ve **tek JSON tarayıcı paketini**
(çalışma alanları + sansür listesi + notlar; ayar, geçmiş ve PIN asla taşınmaz) getirdi. 1.4.5
**+18 arama motoru kapısını** (kataloga eklenen 19 yetişkin motor; kapalıyken yedi sınırın
hiçbirinden geçmez, araç çubuğu/arama/Ayarlar/paletteki **+18** düğmesi dört uyarılı + onay
kutulu perdeden sonra açılır, tek tıkla geri gizlenir), **kalıcı bilgi şeridi ile satır
rozetlerini** ve **19 marka karosunu** (karo sayısı 49'a, doğrulama sayısı 141'e, sözlük 2036
anahtara çıktı) getirdi. 1.5.0 aynı kapının arkasındaki kataloğu **theporndude.com'un "Free Porn
Video Sites" ve "ASMR Porn Sites" kategorilerinden** 35 canlı doğrulanmış satırla büyüttü (+18
motor 19 → 54, karo 49 → 84); kapı, yedi sınır, `{count}`'lu şerit ve sözlük (2036) değişmedi.

Sırada (Başlatıcı'daki yol haritası kartı 1.1.0 ile yalnız imza maddesini gösteriyor; kalanlar depo
tarafı plan):

1. **Kod imzalama sertifikası**: zaman damgası ayarı hazır; `CSC_LINK` bağlanınca çıkan
   paketler imzalı olur.
2. **Paketi yeniden almak**: `build.files` tüm `src/**/*`'i aldığı için 1.4.0 ile gelen
   modüller (`censor`, `notes`, `datapack`) ve 1.4.5'in `adult` kapısı asar'a girer;
   `npm run dist` koşulduktan sonra `release/win-unpacked/Novus.exe --selftest` ile 141
   doğrulamanın paketlenmiş hali de yeniden denetlenmelidir.
3. **Reklam listelerini otomatik tazeleme**: hazır kural seti uygulamayla gelir; 1.3.0 kullanıcının
   kendi indirdiği EasyList yedeğini diskten yenilemesi için **Yenile** düğmesini getirdi, ama
   periyodik/otomatik yenileme bilinçli olarak yok — uygulama ağa çıkıp kural indirmiyor.
