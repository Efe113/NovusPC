# Novus — Yol Haritası Taslağı (5 major özellik)

> **Durum: TASLAK — onay bekliyor.** Bu dosyadaki hiçbir madde uygulanmadı; kod değişikliği
> yok. Onay verildikten sonra maddeler tek tek sürüme alınır, her biri kendi kapısını
> (`node --check`, `npm run build:renderer`, `npm run check:i18n`, `npm run check:icons`,
> `npm run selftest`, `npm run shot`) geçmeden bir sonrakine geçilmez.
>
> Referans noktaları (bugünkü depo durumu): 141 doğrulama, 2036 sözlük anahtarı, 500 ikon,
> 84 arama motoru karosu (30 doğrudan + 54 +18 kapılı), 10 renderer sayfası, 42 `src/main` modülü.
>
> **Ortak kural:** aşağıdaki beş maddenin her biri yeni bir ana süreç yeteneği eklediği için dört
> halkanın hepsine birlikte dokunur — `src/main` modülü → `src/main/ipc.js` kaydı → `src/preload/index.js`
> köprüsü → `src/renderer/lib/api.js` stub'ı — ve kalıcı verisini `src/main/store.js`'in
> `defaults()` bloğuna yeni anahtar olarak yazar. Yeni bir **sayfa** eklenirse buna dört yer daha
> zorunlu: `nav.js` girişi, `App.jsx` rota haritası, `AppShell.jsx`'teki `Alt+Rakam` yuvası ve
> `selftest.js`'teki sabit rota sayısı doğrulamaları. Aşağıdaki "Dokunulan yerler" satırları bu
> dört halkayı "`ipc.js`" sözcüğüyle özetler; eksik halka sessiz başarısızlık üretir, o yüzden
> her madde ayrı ayrı doğrulanacak.

## Öncelik sırası

| # | Özellik | Karmaşıklık | Tahmini iş | Neden bu sırada |
|---|---------|-------------|------------|-----------------|
| 1 | Kök neden raporu: "Neden yavaş?" | M | 2–3 gün | Ölçülen veriyi yalnız toplar, yeni tehlikeli yüzey eklemez |
| 2 | Uygulama güncelleme merkezi (winget) | M | 2–3 gün | `installed.js` zaten hazır; tek yeni dış bağımlılık |
| 3 | Palet içi anlık yerel arama | L | 4–5 gün | En yüksek günlük kullanım kazancı, en büyük indeks riski |
| 4 | Otomasyon kural motoru | L | 5–6 gün | Üç eski motoru (procs/profiles/cleaner) birbirine bağlar |
| 5 | Canlı performans katmanı (overlay) | L | 4–5 gün | Çok pencereli + DPI işi; en sona bırakılmalı |

---

## 1 — "Neden yavaş?" kök neden raporu

**Ne?** Onar sayfasının üstüne tek düğmeli bir **puanlı teşhis** kartı: bellek, disk, başlangıç,
çalışan süreçler, ağ ve sürücü ölçümlerini `boost.js` / `disk.js` / `startup.js` / `procs.js` /
`netdiag.js` / `gpu.js` üzerinden tek geçişte toplar, Windows olay günlüğünün (System + Application)
son 24 saatlik hata satırlarıyla birleştirir ve her bulguya **ağırlık + sayfa bağlantısı** verir.

**Kullanıcı kazancı?** "Bilgisayar yavaş" dediğinde hangi maddenin gerçekten sorumlu olduğunu
(en üstteki başlangıç girişi mi, dolu C diski mi, %93 bellek mi, sürücü hatası mı) sıralı ve tek tıkla
ilgili sayfaya taşıyan bir liste görür; bugün aynı bilgi altı ayrı sayfada dağınık.

**Dokunulan yerler:** yeni `src/main/diagnose.js`; `ipc.js` (tek kanal), `Onar`/`BoostPage.jsx`
(kart), `report.js` (Markdown dışa aktarma), `locales/tr.json` + `en.json`, `selftest.js`
(sahte girdiyle sıralama/puanlama denetimi).

**Karmaşıklık:** **M** — yeni ölçüm yok, yalnızca birleştirme + puanlama. Salt bilgi paneli
kalır; hiçbir düğme kendi kendine onarım yapmaz, her eylem ilgili sayfanın kendi onayına bırakılır.

---

## 2 — Uygulama güncelleme merkezi (winget)

**Ne?** Mevcut **Kurulu Uygulamalar** yöneticisine güncelleme katmanı: `winget upgrade --list-outdated`
çıktısı ayrıştırılır, her satıra "geçerli → yeni sürüm" yazılır, kullanıcı seçim yapıp **onay verdikten
sonra** `winget upgrade --id <id> --accept-source-agreements` tek tek çalışır ve komut günlüğü karta düşer.
Bu makinede `winget.exe` doğrulandı (`%LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe`); bulunmayan
kurulumlarda kart **kullanılamıyor** durumuna geçer ve hiçbir komut denemez.

**Kullanıcı kazancı?** Yüzlerce uygulamayı tek tek sitesinden indirmek yerine tek listeden
güncelleyebilir; "hangisi eski" sorusu ölçülü cevaplanır.

**Dokunulan yerler:** `installed.js` (ayrıştırıcı + sürüm karşılaştırma), `ipc.js`,
`components/repair/InstalledApps.jsx`, `store.js` (atlanan uygulama listesi), `selftest.js`
(pili girdiyle ayrıştırma + onaysız çalıştırma reddi), sözlük.

**Karmaşıklık:** **M** — dış aracın çıktısına bağımlı; sessiz kurulum yapılmaz, yönetici
gerektiren durumda 0.4.0'daki tek-onaylı UAC akışı yeniden kullanılır.

---

## 3 — Palet içi anlık yerel arama (dosya / klasör / uygulama)

**Ne?** `Ctrl K` komut paletine üçüncü bir grup: **bu makinedeki dosyalar**. NTFS USN
günlüğü (C: üzerinde var olduğu doğrulandı) ile hızlı indeks, masaüstü/indirilenler/belgeler
kapsamı; NTFS olmayan sürücülerde `fs` ile sığ tarama. Sonuç seçilince dosya işletim sistemiyle,
klasör gömülü sekmede ya da Gezginde açılır.

**Kullanıcı kazancı?** Uygulama/ayar aramanın yanına tek kutudan dosya erişimi gelir;
"şu rapor neredeydi" arama dizisi 1–2 saniyeye iner.

**Dokunulan yerler:** yeni `src/main/fileindex.js` (indeks + LRU önbellek + bozulma/izin atlaması),
`components/shell/CommandPalette.jsx` (gruplar), `ipc.js`, `store.js` (kapsam tercihi + açık/kapalı),
`SettingsPage.jsx` (kart), `selftest.js` (tohumlanmış indeksle sıralama + kapsam dışı dizin yasağı),
sözlük.

**Karmaşıklık:** **L** — ilk indeks uzun sürebilir; arka planda parçalı çalışır, ilerleme
gösterir, ağa çıkmaz. İndeks diske yazılmaz (yalnızca özet sayaçlar `store.js`'te).

---

## 4 — Otomasyon kural motoru: "Olunca → Yap"

**Ne?** Kullanıcının kendi kurallarını yazdığı bir panel: **koşul** (süreç açıldı/kapandı,
bellek veya CPU eşiği, pil yüzdesi, şarj durumu, saat, belirli oyunun çalışması) + **eylem**
(oyun profili uygula, uyuyan sekmeleri uyut/uyanık tut, bildirim göster, haftalık raporu
yenile, çöp temizliği önizlemesi aç). Kurallar `store.js`'te saklanır, çalışan motor
`schedule.js`'in zamanlayıcısıyla tek bir tik paylaşır.

**Kullanıcı kazancı?** "Halo açılınca oyun profilini uygula + bildirim düş" ya da "bellek %90'ı
geçerse en çok RAM yiyen sekmeyi uyut" gibi tekrarları elle yapmaktan kurtulur; her kuralın son
10 çalışması panelde görünür.

**Dokunulan yerler:** yeni `src/main/automation.js` (koşul değerlendirmesi, eylem yönlendirme,
kural günlüğü), `ipc.js`, `store.js`, yeni `components/boost/AutomationPanel.jsx`, `Sidebar.jsx`
(veya `BoostPage.jsx` kartı), `tray.js` (bildirim), `selftest.js` (sahte koşullarla tetikleme +
tek tetikleme/soğuma süresi), sözlük.

**Karmaşıklık:** **L** — güvenlik sınırı net: kurallar **yönetici adımı, onarım, kaldırma veya
+18 kapısı gibi hiçbir onaylı eylemi sessizce çalıştıramaz**; yalnızca onaysız/geri alınabilir
eylemler ve "önizleme aç" davranışları izinlidir.

---

## 5 — Canlı performans katmanı (overlay) + oturum özeti

**Ne?** Oyun içi küçültülmüş, üstte duran, saydam bir **katman penceresi**: seçili oyun
sürecinin CPU/RAM kullanımını, genel bellek/disk aktivitesini ve kare süresi tahminini
yarım saniyelik tiklerle gösterir; kapatılınca oturumun "ne yedi" özeti haftalık rapor
dosyalarının yanına tek Markdown kartı olarak eklenir.

**Kullanıcı kazancı?** Oyunun üstünde tek bakışla darboğazı (CPU mu, GPU mu, RAM mi) görür;
oyun sonrası hangi profilin işe yaradığı ölçülü olarak geri döner.

**Dokunulan yerler:** yeni `src/main/overlay.js` (çerçevesiz `alwaysOnTop` pencere, tıklama
geçirmezlik, sürükleme), `index.js` (pencere yaşam döngüsü), `boost.js` (ölçüm), `procs.js`
(oyun süreci eşleme), `profiles.js` (otomatik algılama ile bağ), `window-fullscreen.js`
(örüntülenecek pencere kalıbı), `SettingsPage.jsx` (aç/kapa + konum), `report.js` (oturum özeti),
`selftest.js` (pencere oluşturulur, `--selftest`te görünmez, tik sınırlaması), sözlük.

**Karmaşıklık:** **L** — çok pencereli durum ve ekran ölçeği (DPI) işi; varsayılan **kapalı**
doğar, hiçbir kısayolu çalmaz.

---

## Kapsam dışı (bilinçli olarak bu beşine alınmadı)

- **Bulut hesabı / cihazlar arası senkron:** kimlik, şifreli taşıma ve sunucu tarafı ister;
  1.4.0'daki tek JSON tarayıcı paketi + 0.7.0 yedek içe/dışa aktarma şu anki ihtiyacı karşılıyor.
- **Reklam listelerinin otomatik indirilmesi:** uygulama ağa çıkıp kural indirmiyor; bu tercih
  README'de de yazılı, değiştirmek ayrı bir onay ister.
- **Eklenti/betik altyapısı (üçüncü taraf kod çalıştırma):** yüzey alanını büyütür, imza ve
  denetim yükü getirir.
- **Parola / kimlik yöneticisi:** Novus'un kapsamı dışı.
- **Klavye makroları:** sahte pozitif riski ve oyun anti-cheat etkileşimi nedeniyle ertelendi.

## Maddelerin ortak bitiş kapısı

Her madde için sırayla: `node --check` (dokunan her `src/main` dosyası) → `npm run build:renderer`
→ `npm run check:i18n` (yeni anahtarlar iki dilde de) → `npm run check:icons` (yeni ikon/rozet
satırı varsa sayaç birlikte yükseltilir) → `npm run selftest` (yeni doğrulama eklenir, sayı
README ve bu dosyada güncellenir) → `npm run shot <sahne>` (yeni kart/sayfa için ekran görüntüsü)
→ `npm run dist` + `npm run check:dist` + paketlenmiş `Novus.exe --selftest`. Kapı geçmeden
sonraki maddeye geçilmez; commit, sürüm numarası, tag ve push ayrı onay ister.

## Onay soruları

1. Sıra tablodaki gibi mi olsun, yoksa önce yalnız bir madde mi (öneri: **1 → 2**)?
2. Her madde kendi sürümünde mi (1.6.0, 1.7.0 …) yoksa tek bir büyük sürümde mi (2.0.0) toplansın?
3. Otomasyon kural motoru ve overlay için varsayılan **kapalı** doğma kabul mü?
