# Novus

Windows için kişisel bilgisayar kontrol merkezi: kayıtlı bağlantılar, gerçek tarayıcı
seçimi, 30 motorlu **derin arama**, **motor ekle / düzenle / kaldır**, gömülü sekmeler +
**tam ekran gezinme**, performans teşhisi, **onaylı çöp temizliği** (tek onayla **yönetici adımı** dahil),
**başlangıç yöneticisi**, **süreç / oyun güçlendirme**, **uygulama ve oyun başlatıcı** +
**oyun kütüphanesi**, **disk alanı haritası**, **donanım sağlığı**, **ağ teşhisi**,
**grafik sürücüsü algılama + çevrimiçi denetim**, **oyun profilleri (otomatik algılama)**,
**zamanlanmış temizlik + otomatik haftalık rapor**, **yedek içe/dışa aktarma**,
**sistem raporu**, **sistem tepsisi**, **sekme ayırma** (sürükleme veya `Ctrl Shift D`),
**Türkçe/İngilizce arayüz**, **Novus içinden güncelleme + kapanışta kurulum**, **açık sekmeleri
bir sonraki açılışa taşıma**, **tek `.exe` kurulum paketi** ve **Novus Stream** entegrasyonu.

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
npm run selftest         # başsız doğrulama (74 kontrol)
npm run shot             # sayfaların + 5 sekme yapısının ekran görüntüsünü shots/'e yaz
npm run shot tabs        # yalnızca browser-pills/chrome/compact/vertical/switcher.png
npm run shot omni list   # öneri paneli ve liste görünümü varyantları
npm run icon             # assets/novus-logo.svg → build/icon.png + icon.ico
npm run check:icons      # ikon paketinin tam 500 anahtar olduğunu doğrula
npm run check:i18n       # tr/en anahtar setlerinin ve yer tutucularının eşitliğini doğrula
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
`## Sistem tepsisi, sekme ayırma, haftalık rapor (0.8.0)` altında.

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

**Performans** — Teşhis, çöp temizliği, başlangıç yöneticisi, süreç yöneticisi, GPU, profiller:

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
- Bellek, çekirdek, enerji planı (`powercfg`), çalışma süresi üstteki dört kartta.

> Silme yalnızca çöp klasörlerindedir ve iki kilit olmadan başlamaz: diyaloğun
> kendisi **ve** "anladım" kutusu; yönetici adımında buna Windows'un UAC onayı
> eklenir. 0.5.0'dan itibaren başlangıç girdileri ve oyun anahtarları yalnızca önce
> `.reg`/JSON yedeği yazılarak değiştirilir; `Run` değeri ve girdiler asla silinmez.
> Süreç kapatma ayrıca onay diyaloğu + `confirm` bayrağı + kritik süreç listesiyle
> korunur.

**Disk Haritası** (0.6.0) — Sabit disklerin doluluk kartları; bir sürücüye ya da
seçilen klasöre tıklayınca çocuk klasörler ölçülür ve **treemap** (alan = boyut) +
"En büyük kalemler" listesi çizilir. Kutuya tıklayıp içine inilir, kırıntı yolu ile
geri dönülür; dosyalar gezginde gösterilir. Tarama salt okurdur, süre/öğe bütçesi
dolunca sonuçlar `~` / "kısmi tarama" rozetiyle işaretlenir.

**Donanım sağlığı** (0.7.0) — Aynı sayfada batarya yıpranması (tasarım / dolu kapasite),
sürücü bazında durum + SSD/HDD ayrımı ve SSD TRIM anahtarı. `## Donanım sağlığı (0.7.0)`.

**Hızlı Başlat** — 13 tek tıkla işlem, **uygulama ve oyun başlatıcı** (Başlat menüsü +
Steam; arama, favori, tek tıkla aç), **oyun kütüphanesi** (0.7.0), **uygulama güncelleme
kartı** (0.9.0; 1.0.0'da kurulumu **kapanışa** alabiliyor), klavye haritası ve sıradaki sürüm kartları.
**İkon Kütüphanesi** — 500 anahtarlık Novus ikon seti (12 grup) ve gerçek marka logoları.
**Ayarlar** — Tema, açılış davranışı, **arayüz dili** (0.9.0), **sekme oturumu** (1.0.0),
hedef tarayıcı, **sekme yapısı seçici**, kısayol listesi, **arama motoru yönetimi**
(ekle / düzenle / kaldır / geri al / sıfırla), **yedekleme & sistem raporu** (0.7.0),
**sistem tepsisi** (0.8.0), sistem bilgisi.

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

Arama laboratuvarı (`Çoklu Arama`) tek sorguyu 30 motorluk katalogdan seçilenlerde açar;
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

Ayarlar → **Arama motorları** kartı 30 motorluk kataloğu düzenlenebilir kılar:

- **Ekle**: `Motor ekle` diyaloğu kimlik, görünen ad, şablon (`{q}` imleci ya da otomatik
  `?q=` eki), kısayol, kategori ve renk alır; yazarken örnek sorguyla **hedef URL önizlemesi**
  gösterir. Yeni motor oturum seçimine de eklenir.
- **Düzenle**: her satırda ad, şablon, kategori, kısayol ve renk (renk seçici) yerinde
  değiştirilir; satır değişince ✓ düğmesi marka rengine döner ve yalnızca değişiklik
  kaydedilir. `preset` gibi gizli alanlar korunur.
- **Aç / kapat**: satırdaki anahtar motorun **varsayılan açık** durumunu (`enabled`)
  kalıcı olarak değiştirir; "kapalı" rozeti Pasif motorları işaretler.
- **Kaldır + geri al**: satır silinince toast'taki **Geri al** motoru aynı alanlarıyla geri
  yükler. **Varsayılan** düğmesi onay diyaloğu ardından 30 yerleşik motoru geri getirir.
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

- Sözlük `src/shared/locales/{tr,en}.json`: **1220 anahtar**, iki dilde aynı anahtar kümesi ve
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
  geçiyor (çıkış kodu 0). Paketlenmiş koşuda `packaging` kontrolü depo sözleşmesini değil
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
- Sırada (yol haritası `rd.mainTexts`): ana sürecin **katalog verisi** — çöp hedefi
  adları, süreç etiketleri, motor kategorileri ve 500 satırlık ikon sözlüğü. Bunlar
  arayüz süsü değil **aranan veri**, bu yüzden ayrı bir adım olarak bırakıldı.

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

- `Ctrl K` komut paleti · `Alt 1…9` sayfalar · `Alt B` kenar çubuğunu daralt/genişlet
- `Alt Shift 1…5` sekme yapısı · `Ctrl T` yeni sekme · `Ctrl W` sekmeyi kapat · `F5` yenile
- Tarayıcı sayfasında `Ctrl Tab` şeritte dolaş · Link Hub'da `V` kart/liste, `F` filtre
- `F11` tam ekran (her sayfadan; tarayıcıdaysa kabuk da gizlenir) · tam ekranda `Esc` çıkış,
  sol üstteki düğme kenar çubuğunu **geçici** açar
- Sekmeyi sürükleyip **aşağıdaki alana bırak** → ayrı pencere · ayrı pencerede `Ctrl W`
  sekmeyi, `F5` sayfayı yeniler · tepsi simgesine tek tık pencereyi geri getirir
- `Ctrl Shift D` aktif sekmeyi **ayırır / geri alır** (0.9.0) — sürükleme olmadan da aynı iş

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
  tray.js       sistem tepsisi: saf menü şablonu, kapatma kararı, haftalık rapor kısayolu
  protocol.js   ayrıcalıklı app://novus şeması (derlenmiş ES modulleri yüklemek için)
  browsers.js   tarayıcı keşfi (registry + bilinen yollar)
  opener.js     tarayıcıya URL teslimi, çok motorlu/çok tarayıcılı arama
  links.js      bağlantı kütüphanesi CRUD
  engines.js    harici arama motorları + doğrulama + operatör ayrıştırma + derin arama planı
  tabs.js       WebContentsView sekme yönetimi (sıralama + ayrı pencereye ayırma + 1.0.0 oturum)
  cleaner.js    çöp hedefleri + güvenli silme motoru (altı kilit, yönetici adımı, geçmiş)
  startup.js    başlangıç yöneticisi (StartupApproved baytları, .reg/JSON yedekleri)
  procs.js      süreç listesi, öncelik, korumalı sonlandırma, oyun anahtarları
  apps.js       Başlat menüsü + Steam taraması, kimlikle açma
  disk.js       disk alanı haritası (sürücüler, bütçeli klasör taraması, junction atlama)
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
  selftest.js   74 doğrulama (main + canlı arayüz probe'ları)
  win/registry.js  `reg export` tabanlı, UTF-16 güvenli registry okuyucu (REG_EXPAND_SZ dahil)
  win/clean-elevated.ps1  yönetici adımı yardımcısı (id → yol tablosu, UAC, sonuç/ilerleme)
src/shared/locales/  tr.json + en.json (1220 anahtar; ana süreç ve arayüz aynı dosyayı okur)
src/preload/    contextBridge → window.novus
src/renderer/   React arayüzü (App.jsx, main.jsx)
  components/   shell/ (Sidebar, TopBar, CommandPalette, AppShell), browser/ (TabStrip:
                5 sekme yapısı + LayoutPreview + sürükle-bırak + sağ tık menüsü), boost/
                (JunkCleaner, StartupManager, GameBoost, ProcessList, GpuDrivers,
                ScheduledClean, GameProfiles, NetDiag), AppLauncher, GamesLibrary, ui/, hub/, icons/,
                UpdateCard (güncelleme kartı) + LanguageGate (ilk açılış sorusu) — 0.9.0
  lib/          store, router (hash), omni, actions, api, nav, format, bus, cn, treemap,
                overlay (açık popup sayacı), fullscreen (0.7.0 tam ekran durumu),
                i18n (0.9.0: useT / tNow / setLang, sözlük aboneliği)
  pages/        Hub, Browser, Search, Stream, Boost, Disk, Launcher, Icons, Settings
                (Settings'te 1.0.0: SessionCard — kayıtlı şerit + anahtar + "Kaydı temizle")
  styles/       globals.css (Tailwind v4 tema + utility'ler)
scripts/        shots.cjs, make-icon.cjs, check-icons.cjs, check-i18n.cjs, check-dist.cjs,
                probe-stream.js, inspect-browsers.js
assets/         novus-logo.svg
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
npm run selftest    # === 74/74 passed ===
npm run shot        # shots/{hub,browser,search,stream,boost,disk,launcher,icons,settings,palette}.png
                    # + browser-{pills,chrome,compact,vertical,switcher}.png
npm run shot dropdown  # sekme yapısı menüsü: gömülü sayfa açıkken menüyü yutuyor mu
npm run shot boost    # çöp kartı + başlangıç yöneticisi + oyun güçlendirme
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
```

Selftest mağazayı, URL çözümlemeyi, 30 motorluk kataloğu, operatör ayrıştırma + zaman
penceresi + derin arama planını, motor argv'lerini, tarayıcı keşfini, Novus Stream
kaydını ve sürüm karşılaştırmayı, derlenmiş bundle'ı, `app://` üzerinden React kabuğunun
ayağa kalktığını, 9 rotanın gerçekten render olduğunu ve sekme yaşam döngüsünü kontrol eder.
Kabuk kontrolleri: paletin **gerçekten ortada** açıldığı + filtre/vurgu çalıştığı,
beş sekme yapısının da çizildiği ve kalıcı olduğu, üç sekme varken her yapının
sekmeleri gerçekten boyadığı, **sürükle-bırak sıralamanın ve orta tıkla kapatmanın**
ana sürece yansıdığı, kenar çubuğu daraltma / hub görünüm / kısayol listesi
bağlantıları, açılır listelerin gömülü sayfanın **üstünde** çizildiği (ve kapanınca
görünümün geri geldiği, kayıt bırakmadığı) ve **yakalanmamış renderer hatası olmadığı**
doğrulanır.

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
`data-fullscreen="1"` görülür, kenar çubuğunun DOM'dan kalktığı (9 rota korunarak), sekme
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
bildirimleri, rapor başlıkları ve tüm arayüz metni sözlükte) getirdi.
Sırada (Başlatıcı sayfasındaki yol haritası kartıyla aynı liste):

1. **Kod imzalama sertifikası**: zaman damgası ayarı hazır; `CSC_LINK` bağlanınca çıkan
   paketler imzalı olur.
2. **Katalog verisini de sözlüğe taşımak**: kabuk, rapor başlıkları ve tepsinin ardından çöp
   hedefleri, süreç adları ve ikon seti etiketleri.
3. **Sistemde başlat**: Windows açılırken Novus'un simge durumunda beklemesi.
4. **Yedek karşılaştırma**: iki yedeği yan yana koyup değişen anahtarları göstermek.
5. **Dar pencere düzeni**: küçük pencerede tek sütuna inen sayfa yerleşimi.
