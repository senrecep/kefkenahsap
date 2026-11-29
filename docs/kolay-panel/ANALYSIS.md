# Kefken Ahşap admin paneli: analiz ve plan

> Bu doküman planlama girdisidir. Aşağıdaki sorular sahip tarafından cevaplandı; cevaplar `docs/legacy/decisions.md` karar 67–91'de, uygulama planı `docs/PLAN.md` §15'te ve GitHub epic'inde. Çelişki olursa karar dosyası geçerlidir.

Tüm yollar `/Users/recepsen/Documents/projects/recep/kefkenahsap` köküne göre verildi. [doğrulanmadı] işareti, okuyucu raporlarında çıkarım olarak kalan ya da benim kontrol etmediğim noktaları gösteriyor. "karar #N" `docs/legacy/decisions.md` içindeki maddeler (#1–#66 arası). "issue #N" GitHub issue'ları.

## A) Mevcut durum özeti

**Fotoğraflar (Galeri ve Görseller)**
- "Galeri", aynı `media` koleksiyonunun üzerine kurulmuş özel bir view. Ayrı bir tablo değil (`src/payload.config.ts:71-73`, `src/components/admin/GaleriClient.tsx`, 743 satır).
- **Galeri'de silme yok.** `GaleriClient.tsx` içinde hiçbir DELETE çağrısı geçmiyor; bunu grep ile ben de doğruladım. Kart eylemleri şunlar: AI tekrar dene, Onayla, Gizle, Düzenle, İndir, ↑ ve ↓ (`GaleriClient.tsx:594-643`).
- Görünüm tek bir kategoriye bağlı ve en fazla 200 kayıt gösteriyor (`GaleriClient.tsx:141-145`, `src/lib/media/galeri.ts:69`). Kategorisi olmayan fotoğraf hiç görünmüyor. Arama yok.
- Görseller listesi (`src/collections/Media.ts:313-322`) editörden yalnızca CSS ile gizli (`src/components/admin/GaleriNavLink.tsx:6-8,15`). Editör buraya Galeri'deki "Düzenle" üzerinden düşüyor.
  - Tek fotoğraf silmek: Düzenle → ⋯ menüsü → Sil → onay. İki ekranda 4-5 tık.
  - Toplu silme yalnızca bu listede, Payload'ın standart seçimiyle yapılabiliyor [UI doğrulanmadı].
- Editör her şeyi silebiliyor: içerik koleksiyonlarının hepsinde `access.delete: isStaff` (`Media.ts:325`).

**Silmenin sonuçları**
- Çöp kutusu ya da geri alma yok. Temiz orijinal tutulmuyor (karar #8, issue #204). Silme S3'teki tüm boyutları da kaldırıyor (`payload.config.ts:199-219`) ve CDN purge ediliyor (`Media.ts:129-180`).
- Kullanım kontrolü yok, `beforeDelete` tanımlı değil (`Media.ts:326-332`). Foreign key'lerin etkisi:
  - Kapak ve OG alanları `ON DELETE set null`, yani sessizce boşalıyor.
  - Proje galerisi ve ana sayfa slaytları `cascade`, yani fotoğraf oradan sessizce düşüyor (`src/migrations/20261014_015435_core_collections.ts:99-124`, `20261016_235956_hero_slides.ts:21-24`).
  - Ana sayfa hero `image` alanı `required` (`src/globals/Homepage.ts:21`), ama FK bu alanı null yapıyor. Etkisi doğrulanmadı.
  - Rich-text içindeki upload id'leri ölü kalıyor; renderer bunu nasıl ele alıyor, doğrulanmadı.
- "Bu fotoğraf nerede kullanılıyor" sorusunu cevaplayan `mediaRefs` fonksiyonu zaten var (`src/lib/media/taxonomy.ts:101-113`). Şu an yalnızca seed script'i kullanıyor.
- Eski WordPress URL'leri image içine gömülü bir JSON'dan çözülüyor (`src/proxy.ts:7,15,35`). Silinen bir seed fotoğrafının eski adresi, `scripts/seed/legacy-maps.ts` elle çalıştırılana kadar 301 ile 404'e gidiyor (`src/lib/legacy/retarget.ts:1-37`).

**Yükleme ve AI hattı**
- Yüklemeler tarayıcıda 2560 px'e küçültülüp WebP'ye çevriliyor ve sırayla, tek tek gidiyor (`GaleriClient.tsx:58-77,176-203`).
- Sunucu sırasıyla şunları yapıyor:
  - filigran basıyor (`Media.ts:49-89`);
  - LQIP üretiyor (`Media.ts:183-200`);
  - 8 boyut üretiyor (`Media.ts:32-40,421-446`);
  - ardından `tagImage` işini kuyruğa koyuyor (`Media.ts:237-249`).
- Job'lar dakikada bir cron ile çalışıyor (`payload.config.ts:152-166`). Bir işin başlaması 60 saniyeye kadar bekleyebiliyor.
- `tagImage` (`src/jobs/tagImage.ts`):
  - w960 boyutunu modele görsel olarak gönderiyor;
  - model zinciri Gemini Flash, ardından Haiku (`src/ai/models.ts:10`);
  - 5 dilde başlık, alt metin ve açıklama ile etiketler üretiyor (`src/ai/prompts/tagImage.ts:18-36`);
  - yalnızca boş alanları dolduruyor; durum `pending` kalıyor.
- **Galeri sunucuyu yeniden sorgulamıyor.** 60 saniyelik interval yalnızca `now` değerini güncelliyor (`GaleriClient.tsx:88-93`). Sonuç:
  - Kart, sayfa yenilenene kadar "AI hazırlıyor…" olarak kalıyor.
  - 15 dakika sonra iş başarılı olmuş olsa bile "AI önerisi alınamadı" gösteriyor (`galeri.ts:16,25-41`).
- Onay elle veriliyor. Türkçe alt metin zorunlu (`src/lib/media/publish.ts:8-15`, `Media.ts:203-218`). Onaylanınca yalnızca zaten var olan etiketler ekleniyor (`Media.ts:221-234`, issue #183).

**AI ile içerik**
- Dört görev var: `tagImage`, `translate`, `draftGuide`, `draftProjectStory` (`src/ai/models.ts:5-14`).
- Taslak endpoint'i `POST /api/ai/draft` (`src/endpoints/ai.ts:97-121`, `src/ai/draft/run.ts`). Sınırları:
  - kayıt önceden kaydedilmiş olmalı ve body boş olmalı (`Draft.NotEmpty`, `run.ts:34-36`);
  - not alanı en fazla 40 satır ve 4000 karakter (`src/ai/draft/draft.ts:14-27`);
  - modele yalnızca onaylı fotoğrafların açıklama metni gidiyor, görselin kendisi gitmiyor (`run.ts:39-44`);
  - çıktı yalnızca H2, paragraf ve madde listesi (`draft.ts:61-74`, `src/ai/prompts/draft.ts:7-11`). Tablo, görsel, SSS, SEO, kapak ya da ilişki üretmiyor.
- Taslak butonu yalnızca Guides ve Projects'te var (`src/collections/aiFields.ts`). Kategoride ve Etiket'te AI yok.
- İstek senkron çalışıyor, streaming yok. İş bitince sayfa yeniden yükleniyor (`AiDraftButton.tsx:53,59`).
- Kayıtlar her zaman `draft: true` ile kaydediliyor ve `_status` siliniyor (`draft.ts:89-92`, `src/ai/fake.ts:49-55`).
- Korumalar (`src/ai/guard.ts:16-29`):
  - kullanıcı başına 10 dakikada 10 çağrı, bellekte tutuluyor;
  - aylık bütçe varsayılanı 10 $ (`src/globals/AiSettings.ts`);
  - bütçe kontrolü ile harcama atomik değil (`src/ai/budget.ts`);
  - maliyet tahmini sabit bir Sonnet fiyatıyla yapılıyor (`src/ai/run.ts:33-37`);
  - PLAN §8'deki JSON repair adımı kodda yok.

**İçerik modeli ve roller**
- Yalnızca iki rol var: admin ve editor (`src/access/index.ts:3`). `hiddenFromEditor` yalnızca arayüzü gizliyor (`access/index.ts:21-22`).
- Etiketler editörden gizli (`src/collections/Tags.ts:10`, doğruladım).
- Projeler'de 3 sekme ve yaklaşık 24 alan var; yalnızca Künye sekmesinde 15 alan (`src/collections/Projects.ts:80-104`).
- Proje ile fotoğraf arasında birbirinden bağımsız iki bağ var: `projects.gallery` (`Projects.ts:73-74`) ve `media.project` (`Media.ts:365`).
- Kategori alanları: 300-600 kelimelik body, SSS, fiyat ve SEO (`src/collections/Categories.ts:29-103`).
- Editör ana sayfası tek bir Galeri kutusu ve bekleyen fotoğraf sayısından ibaret (`src/components/admin/EditorHome.tsx:5-19`).

**Veri güvenliği**
- Migration'lar uygulama açılırken otomatik çalışıyor (`payload.config.ts:174-178`, `Dockerfile:34-35`). Deploy'dan önce yedek alınmıyor (`.github/workflows/ci.yml:186-230`).
- Gece yedeği `kefken-backup` servisiyle alınıyor (`docker-compose.dokploy.yml:178-261`, `docs/RUNBOOK.md:290-324`). Prod R2 token'ının "pending" notu açık [doğrulanmadı]. Medya dosyaları bu yedeğin kapsamında değil.
- Önceki 33 migration'ın hepsi ekleme yönlü: kolon ekle, ardından aynı `up` içinde backfill (`20261016_095824_media_watermark.ts:6-8`). Hiçbirinde RENAME yok.
- Payload 3.90.2 `trash: true` destekliyor: `deletedAt` ekleniyor, silinenler varsayılan olarak hariç tutuluyor (paket kaynağı: `collections/config/sanitize.js:113-153`). Repoda bunu açan koleksiyon yok.
- Bir çelişki var: içerik raporu trash için "doğrulanmadı" diyor, veri raporu paketi açıp doğruladı. Ben veri raporunu esas aldım.

## B) 60 yaşındaki, ortaokul mezunu kullanıcı için en büyük 10 sürtünme

1. **Galeri'de "Sil" yok.** Silmek için başka, kalabalık bir ekrana geçip gizli ⋯ menüsünü bulmak gerekiyor (`GaleriClient.tsx:594-643`). Sahibin "en önemli" dediği madde bu.
2. **Silme geri alınamıyor ve sonuçları görünmüyor.** Kapak boşalıyor, fotoğraf slayttan ve proje galerisinden düşüyor, hero boş kalabiliyor, eski adres 404 veriyor. Hiçbir uyarı yok. Yanlış bir dokunuş kalıcı (issue #204).
3. **"Galeri" ve "Görseller" iki ayrı ekran.** "Düzenle" kullanıcıyı Payload formuna atıyor. "Galeri" kelimesi üç ayrı şey için kullanılıyor: admin view'u, proje alanı (`Projects.ts:74`) ve sitedeki `/galeri` sayfası.
4. **Galeri'de toplu işlem yok.** Çoklu seçim, toplu onay, toplu gizleme, toplu silme ya da kategori taşıma yapılamıyor.
5. **AI durumu bayat kalıyor.** Polling olmadığı için "AI hazırlıyor…" takılı kalıyor, 15 dakika sonra da yanlış hata çıkıyor. Kullanıcı "hazır" sinyali almıyor. Üstüne 60 saniyeye kadar cron gecikmesi ekleniyor.
6. **Uzun yazı yazmak zorunda kalıyor.** Kategori metni (300-600 kelime), SSS ve SEO tamamen elle giriliyor. Yazılarda AI taslak için önce kaydetmek gerekiyor, body boş olmalı ve sayfa yeniden yükleniyor. Çıktıda tablo, görsel ve SSS yok.
7. **Proje oluşturmak 15-30 tık sürüyor.** 3 sekme ve 15 künye alanı var. Fotoğraflar drawer'dan tek tek seçiliyor. Fotoğrafların önceden yüklenmiş olması gerekiyor. İki ayrı proje-fotoğraf bağı karışıklık yaratıyor.
8. **Etiket oluşturamıyor.** Etiketler editörden gizli, onay akışı da yeni etiket yaratmıyor (issue #183).
9. **Teknik dil ve kalabalık kartlar.** "Alt metin", "AI güveni", "Diğer dillere yeniden çevir", "Filigran" gibi ifadeler ve 7'ye kadar buton var. Onay, anlamadığı bir alt metin kuralı yüzünden hata verip editörü açıyor (`GaleriClient.tsx:210-230`).
10. **Kategori zorunluluğu ve yavaş yükleme.**
    - Önce kategori seçmek gerekiyor; "tümü" seçeneği ya da arama yok.
    - Kategorisiz fotoğraflar kayboluyor; liste 200 ile sınırlı.
    - Yükleme sıralı; toplam ilerleme ya da kalan süre gösterilmiyor.
    - Ana sayfada "ne yapacağım" eylemleri yok.

## C) Hedef deneyim: alternatifler

**Yaklaşım 1: Mevcut Payload admin'i sadeleştirmek ve AI butonları eklemek**
- **Kapsam:**
  - Galeri'ye Sil, toplu işlemler ve polling eklenir.
  - Editör için gelişmiş alanlar gizlenir ya da "Gelişmiş" bölümüne alınır.
  - Taslak şeması genişletilir; kategoriye taslak butonu eklenir.
  - Ana sayfaya eylem kartları konur.
- **Artısı:** Efor düşük-orta, risk düşük, şema neredeyse hiç değişmiyor. Mevcut e2e testlerinin çoğu korunuyor.
- **Eksisi:** Proje ve yazı oluşturma hâlâ Payload'ın çok sekmeli formunda kalıyor. "Önce kaydet, sonra AI" akışı tam çözülmüyor. 60 yaş için yeterince basit olmayabilir.
- **Risk:** düşük. **Efor:** yaklaşık 2-3 hafta [tahmin].

**Yaklaşım 2: Payload'ın önünde ayrı bir "Basit Panel"**
- **Kapsam:**
  - Payload custom admin view'ları (`/admin/basit/...`): büyük butonlar, adım adım sihirbazlar ve "Ne yapmak istiyorsunuz?" komut kutusu.
  - Editör Payload formlarını hiç görmez. Veri katmanı aynı kalır, Local API ve REST kullanılır.
- **Artısı:** Deneyim tamamen kullanıcıya göre kurulur. Sihirbaz kaydı tek adımda oluşturur. AI akışları baştan tasarlanır.
- **Eksisi:**
  - İki arayüzün bakımı gerekir.
  - Payload'ın hazır verdiği doğrulama, versiyon, live preview ve dil yönetimi yeniden yazılır.
  - E2E yükü büyük.
  - Karar #45 ve #46'nın tasarımını tamamen yeniden açar.
- **Risk:**
  - Kapsam büyür.
  - Payload hook'ları atlanırsa kurallar delinir: publishGate, alt metin, filigran.
  - Tam bir sohbet ajanı silme gibi yıkıcı işlemlerde tehlikeli.
- **Efor:** yaklaşık 6-10 hafta [tahmin].

**Yaklaşım 3: Hibrit (önerilen)**
- **Kapsam:**
  - Galeri, tek fotoğraf merkezi olan "Fotoğraflar" ekranına dönüşür: sil, çöp kutusu, toplu işlem, arama, canlı durum.
  - Editör ana sayfası büyük eylem kartlarıyla yeniden yapılır.
  - Üç sihirbaz custom view olarak eklenir: "Yeni yazı", "Fotoğraflardan proje", "Kategori metni". Her biri taslak kaydı oluşturur ve kullanıcıyı Payload formuna değil sade bir önizlemeye götürür.
  - İnce ayar için Payload formu kalır; editörde gelişmiş alanlar gizlenir.
  - Komut kutusu, en son ve yalnızca yönlendirici olarak gelir: niyeti anlar, ilgili sihirbazı açar.
- **Artısı:**
  - En sık işler basitleşir, Payload'ın güvenlik ve versiyon katmanı korunur.
  - Mevcut parçalar yeniden kullanılır: `runStructured`, `draftUpdateArgs`, `siteFacts`, `mediaRefs`, `MediaLocalesSync` polling deseni.
  - Fazlara bölünüp her faz ayrı yayına alınabilir.
- **Eksisi:** İki tür ekran bir arada yaşar; sihirbazdan forma geçişin net olması gerekir. Sihirbazlar yeni AI şemaları ve job'lar istiyor.
- **Risk:** orta. AI maliyeti ve rate limit sınırına takılma riski var. Trash'in raw SQL filtreleri unutulursa silinen fotoğraf yayına sızabilir.
- **Efor:** yaklaşık 4-6 hafta, fazlara yayılmış [tahmin].

## D) Önerilen yol: Hibrit, fazlı plan

Ortak kurallar:
- Her faz ayrı bir epic alt issue'su, ayrı PR ve ayrı deploy olur. Merge, production deploy anlamına geliyor.
- Şema değişiklikleri expand → doğrula → contract sırasıyla, ayrı PR'larda yapılır.
- AI çıktısı her zaman taslak olarak kalır.
- TDD ve fake provider kullanılır.

**Faz 0: Güvenlik ve süreç (özellikten önce)**
- **Kapsam:**
  - Migration içeren deploy'lardan önce CI'da `pre-<sha>` adlı dump alınır: `touch /backups/.run-now` ya da `pg_dump`, ardından `wrote …` beklenir.
  - Prod R2 yedek token'ı ve medya bucket versioning doğrulanır.
  - Prova script'i: son dump `kefken_restore_test`'e geri yüklenir (`RUNBOOK.md:304-324`), `bun run migrate` çalıştırılır ve satır sayıları karşılaştırılır.
  - PLAN §13 "Açık noktalar"a ve yeni epic/issue'lara işlenir; CLAUDE.md plan dışı özelliği yasaklıyor.
  - Babanın hesabının rolü kontrol edilir.
  - Issue #100'deki 15 dakikalık gözlem, mevcut hal için başlangıç ölçümü olarak yapılır.
- **Veri:** şema değişmez. **AI:** yok.
- **Test:** CI adımının dry-run'ı; prova script'i bir kez gerçek dump üzerinde çalıştırılır.

**Faz 1: Fotoğraf merkezi (silme, toplu işlem, canlı durum)**
- **Kapsam:**
  - Galeri'ye "Sil" ve çöp kutusu eklenir. Payload `trash: true` önce yalnızca `media` için açılır.
  - Silmeden önce `mediaRefs` ile "Bu fotoğraf şu sayfalarda kullanılıyor" uyarısı gösterilir. Ana sayfa hero'su ise silme engellenir.
  - Çoklu seçimle toplu Onayla, Gizle, Sil ve Kategoriye taşı.
  - "Tümü", "Kategorisiz" ve "Onay bekleyenler" filtreleri ile arama eklenir; 200 sınırı yerine sayfalama gelir.
  - `MediaLocalesSync` desenindeki polling eklenir: bekleyen kart varken 5-10 saniyede bir yenilenir.
  - 2-3 paralel yükleme ve toplam ilerleme çubuğu eklenir.
  - Kartta 2 büyük buton kalır (Onayla, Sil), diğerleri "Daha fazla" menüsüne taşınır.
  - Galeri içindeki editör genişler: kategori, proje ve etiket.
  - Editörün Görseller listesine erişimi kapatılır.
  - Çöp kutusu N gün sonra job ile boşaltılır. Kalıcı silmede seed fotoğrafının eski adresi yeniden hedeflenir (410 ya da kategori sayfası, F'deki soru 9).
- **Veri:** additive migration (`media.deleted_at` ve index). Trash bir `update` olduğu için `afterChange` revalidate'in onu kaldırma olarak işlemesi gerekir. Raw SQL'e `deleted_at IS NULL` eklenir: `src/lib/data/seo.ts:108-115` ve `src/lib/search/search.ts:72-80`. Erişim fonksiyonları da kontrol edilir.
- **AI:** yalnızca durum görünürlüğü. İsteğe bağlı olarak `tagImage` işi upload'dan sonra hemen tetiklenir [cron dışı tetikleme fizibilitesi doğrulanmadı].
- **Test:**
  - int: trash'teki fotoğraf sitemap, arama, galeri ve kategori sayfasında görünmez; çöp kutusu job'u; `mediaRefs` uyarısı.
  - e2e: tekli ve toplu silme, geri alma, polling ile rozetin değişmesi, 48 px dokunma hedefleri.

**Faz 2: Editör ana sayfası ve menü**
- **Kapsam:**
  - `EditorHome` büyük kartlara dönüşür: Fotoğraf ekle, Onay bekleyenler (N), Yeni proje, Yeni yazı, Yeni talepler, AI'da takılanlar.
  - Editör menüsü PLAN.md:115'e göre gerçekten sadeleştirilir (bugün yalnızca CSS ile gizli).
  - Projelerde mapPin, alan birimi, referans ve süre; tüm slug ve SEO sekmeleri; `showAuthor` gibi alanlar editörde "Gelişmiş" bölümüne alınır ya da gizlenir.
- **Veri:** yok. **AI:** yok.
- **Test:** e2e ile editör menüsü, admin-menu int ve görsel regresyon.

**Faz 3: "Yeni yazı" sihirbazı**
- **Kapsam:**
  - Kullanıcı başlık, birkaç cümle prompt ve isteğe bağlı fotoğraf seçimi girer.
  - Tek adımda yeni bir Guide taslağı oluşur: excerpt, body (H2, paragraf, liste, `EXPERIMENTAL_TableFeature` tablo node'ları, onaylı fotoğraflardan upload node'ları), `faq[]`, `seo.title` / `seo.description`, kapak önerisi ve `relatedCategories` önerisi.
  - Arka planda job olarak çalışır; "Hazırlanıyor" ekranı polling yapar, sayfa yeniden yüklenmez.
  - "Yeniden üret" eklenir: dolu body'nin üzerine taslak olarak yazılır, önceki sürüm versions'tan geri alınabilir.
- **Veri:** şema değişmez; mevcut `faq` ve `seo` alanları kullanılır.
- **AI:**
  - Yeni prompt `draft@2` ve genişletilmiş Zod şeması.
  - `siteFacts` ve `TURKISH_RULES` korunur.
  - Repair adımı eklenir (PLAN §8 ile tutarlı hale gelir).
  - Rate limit'te sihirbaz başına 1 sayılır; maliyet modele göre hesaplanır.
- **Test:**
  - unit: şema, Lexical builder (tablo ve upload node).
  - int: fake provider ile kayıt `_status: draft` olarak oluşur, otomatik yayına giden yol yoktur (mevcut testin genişletilmesi), bütçe yetmezse AI çağrılmaz.
  - e2e: sihirbaz uçtan uca.

**Faz 4: "Fotoğraflardan proje" sihirbazı**
- **Kapsam:**
  - Fotoğraflar ekranında çoklu seçim yapılır, "Bu fotoğraflardan proje oluştur" denir, kısa bir prompt yazılır.
  - Taslak projede title, story, cover, gallery ve `media.project` dolar. Kategori `media.category`'den, etiketler `media.tags` birleşiminden gelir.
  - Künye bilgileri (il/ilçe, yıl, ahşap türü) yalnızca kullanıcının yazdıklarından ya da cevaplarından gelir; AI uydurmaz.
  - Onaysız fotoğraflar seçilmişse sihirbaz sonunda tek ekranda onaya sunulur.
- **Veri:** kısa vadede iki bağ senkron yazılır. `projects.gallery` ile `media.project`'in birleştirilmesi Faz 7'deki contract adımına kalır.
- **AI:** yeni görev `draftProject`. Vision ile en fazla N fotoğraf gönderilir (soru 24); bütçe kontrolü yapılır.
- **Test:** int (taslak kayıt, bağların senkron olması, uydurma künye olmaması), e2e.

**Faz 5: Kategori metni ve etiketler**
- **Kapsam:**
  - Kategoriye `draftCategory` eklenir: shortDesc, 300-600 kelimelik body ve SSS. Fiyat asla AI'dan gelmez. Bu, issue #61'i hızlandırır.
  - Etiket hızlı oluşturma: fotoğraf ve proje ekranlarında satır içi "yeni etiket". AI eksen önerir; yeni etiket kullanıcının tek dokunuşuyla oluşturulur (issue #183'ü açar).
- **Veri:** yok. Etiket koleksiyonunun editöre açılması yalnızca arayüz değişikliği.
- **Test:** int (kelime aralığı ve SSS doluluğu, fiyat alanına dokunulmaması), e2e.

**Faz 6 (opsiyonel): Komut kutusu**
- **Kapsam:** Ana sayfada tek bir kutu: "Ne yapmak istiyorsunuz?" Niyet sınıflandırılır ve ilgili sihirbaz, alanlar önceden doldurulmuş olarak açılır. Silme ya da yayınlama gibi yıkıcı ve kalıcı işlemler bu kutudan yapılmaz.
- **Veri:** yok. **AI:** ucuz bir sınıflandırma görevi.
- **Test:** fake provider ile niyet tablosu.

**Faz 7: Contract ve temizlik**
- **Kapsam:**
  - Gerekirse `projects.gallery` / `media.project` tek modele indirilir. Önce expand ve backfill (watermark migration deseni), prod'da doğrulama, taze `pre-*` dump, ardından ayrı bir PR'da eski kolon kaldırılır.
  - Gerekirse trash projeler ve yazılara da açılır.
- **Test:** migration'ın prod dump kopyasında provası ve satır sayısı karşılaştırması.

## E) Çatışan mevcut kararlar ve yeniden açılması gerekenler

- **Karar #7** (onay bekliyor) ve PLAN risk tablosu ("yayın için onay şart"): toplu onay çatışmıyor. Yüksek güvenli fotoğrafların otomatik onayı ise bu kararı açar.
- **Karar #8 ve issue #204** (temiz orijinal yok): kalıcı silme geri alınamıyor. Çöp kutusu bu yüzden gerekli.
- **Karar #18 ve PLAN.md:115** (editöre sade menü): kod plandan sapmış durumda; Media ve Categories editörden yalnızca CSS ile gizli. Yeni menünün tanımlanması gerekiyor.
- **Karar #22 ve issue #56** (AI taslak, otomatik yayın yok, yalnızca boş body):
  - Prompt'tan kayıt oluşturmak ve dolu içeriği yeniden üretmek bu kararın kapsamını genişletir.
  - Otomatik yayın yasağı korunur.
- **Karar #23** (sade Lexical toolbar): tablo şu an yalnızca Guides'ta açık. AI'ın kategori ya da proje metnine tablo yazması bu kararı etkiler.
- **Karar #24 ve issue #61** (kategori metni 300-600 kelime ve SSS): plan bu metnin insan tarafından yazılacağını varsayıyor. AI taslağı yeni bir görev.
- **Karar #25** (bölge sayfaları elle yazılır): bu kapsamda AI'a açılmaması önerilir.
- **Karar #39 ve issue #183** (etiket eksenleri; onay yeni etiket yaratmaz): kolay ve AI destekli etiket oluşturma bu kuralı açar. 8 görselin altındaki etiket sayfalarının noindex olduğu (PLAN.md:96,224) hatırda tutulmalı; ince sayfa riski var.
- **Karar #44** (Dokploy yedeği): gerçek durum `kefken-backup` servisi ve prod token'ı "pending" [doğrulanmadı]. Medya dosyaları yedek kapsamında değil.
- **Karar #45 ve #46** (Galeri view'unun tasarımı ve mobil öncelik): Fotoğraf merkezi ve sihirbazlar bu tasarımı yeniden açar. impeccable Operate mode pass'i gerekir; DESIGN.md'de admin bölümü yok.
- **Karar #47** (aylık limit ve maliyet kaydı): vision kullanan sihirbazlar 10 $ varsayılanını zorlar. Maliyet tahmini de yanlış (sabit Sonnet fiyatı).
- **Karar #48** (`clusterProjects` yalnızca seed'de): "fotoğraftan proje" runtime'da yeni bir özellik.
- **Karar #50** (Review schema yalnızca gerçek yorum için): AI asla testimonial yazmamalı.
- **Karar #56 ve issue #190** (301/410 ayrımı; harita image'a gömülü): kalıcı silme eski adresi 404'e çeviriyor. Otomatik yeniden hedefleme gerekiyor.
- **Karar #58** (runtime AI yalnızca yeni yüklemelerde): sihirbazın seed fotoğraflarını vision ile yeniden analiz etmesi bu kararı esnetir.
- **Karar #33 ve #63** ile CLAUDE.md'deki "iddia uydurma" kuralı: künye, m², yıl ve deneyim bilgisi yalnızca kullanıcıdan ya da siteSettings'ten gelir.
- **Süreç kuralları:**
  - CLAUDE.md plan dışı özelliği yasaklıyor; PLAN §13'e eklenip issue açılmalı.
  - Yeni bağımlılık için onay gerekiyor. PLAN.md:36'ya göre shadcn/ui yalnızca admin custom view'larda serbest.
  - CLAUDE.md'de "#1-#59" yazıyor ama dosyada #66'ya kadar karar var; düzeltilmeli.
  - `.omc/ultragoal/` ledger'ı yok.

## F) Sahibine sorulacak sorular

**1. Kullanıcı ve bağlam**
1. Babanın hesabının rolü ne?
   - a) editor
   - b) admin
   - c) bilmiyorum, kontrol edilsin

   Öneri: c, ardından tasarım editöre göre yapılsın.
2. Paneli en çok hangi cihazda kullanıyor?
   - a) telefon
   - b) tablet
   - c) bilgisayar
   - d) karışık

   Öneri: a, telefon öncelikli tasarım.
3. "Yayınla" tuşuna kim basacak?
   - a) baba
   - b) yalnızca sen, inceledikten sonra
   - c) baba basar, sana bildirim gider

   Öneri: c.
4. Issue #100'deki kullanılabilirlik gözlemi ne zaman yapılsın?
   - a) şimdi, başlangıç ölçümü olarak
   - b) yeni tasarımdan sonra
   - c) ikisi de

   Öneri: c.
5. Metin girişi nasıl olsun?
   - a) telefon klavyesinin dikte özelliği yeterli
   - b) prompt kutularına mikrofon butonu eklensin (Web Speech API, bağımlılık yok, Türkçe kalitesi doğrulanmadı)

   Öneri: a ile başlansın.

**2. Silme**

6. Silme modeli ne olsun?
   - a) çöp kutusu (Payload trash), N gün sonra kalıcı silinir
   - b) "Gizle" "Sil" olarak adlandırılsın, gerçek silmeyi yalnızca admin yapsın
   - c) kalıcı silme ve kullanım uyarısı

   Öneri: a.
7. Çöp kutusu kaç gün tutsun?
   - a) 7
   - b) 30
   - c) 90
   - d) elle boşaltılsın

   Öneri: b, yedeklerin 30 günlük saklama süresiyle uyumlu.
8. Kullanılan bir fotoğraf silinirken ne olsun?
   - a) uyarı verilir, izin verilir
   - b) önce kullanıldığı yerden kaldırılması istenir
   - c) uyarı verilir; kapaksa yerine başka fotoğraf önerilir

   Öneri: a, ama ana sayfa hero'su ise b.
9. Kalıcı silinen eski WordPress fotoğrafının eski adresi ne olsun?
   - a) otomatik 410
   - b) fotoğrafın kategori sayfasına 301
   - c) bugünkü gibi, script elle çalıştırılır

   Öneri: b. Kullanıcıyı ve SEO değerini korur; karar #56 ile birlikte değerlendirilmeli.
10. Çöp kutusu hangi koleksiyonlarda olsun?
    - a) yalnızca fotoğraflar
    - b) fotoğraflar, projeler ve yazılar
    - c) hepsi

    Öneri: önce a, Faz 7'de b.

**3. Fotoğraf ekranı**

11. Galeri ve Görseller ne olsun?
    - a) tek bir "Fotoğraflar" ekranı, Görseller editörden tamamen kapanır
    - b) ikisi de kalsın, isimleri netleşsin
    - c) Payload'ın Görseller listesi özelleştirilsin, Galeri kaldırılsın

    Öneri: a.
12. Ekran açılınca ilk ne görünsün?
    - a) onay bekleyenler
    - b) tüm fotoğraflar, en yeni önce
    - c) kategori seçimi (bugünkü gibi)

    Öneri: a; bekleyen yoksa b.
13. Onay nasıl hızlansın?
    - a) tek tek (bugünkü gibi)
    - b) alt metni hazır olanlar için "Tümünü onayla"
    - c) AI güveni yüksek olanlar otomatik onaylansın (karar #7'yi açar)

    Öneri: b.
14. Kart düzeni nasıl olsun?
    - a) 2 büyük buton (Onayla, Sil) ve "Daha fazla" menüsü
    - b) tüm butonlar görünür kalsın

    Öneri: a.
15. Teknik terimler sadeleşsin mi ("Alt metin" yerine "Fotoğrafın tarifi" gibi)?
    - a) evet, editörde sade dil
    - b) hayır

    Öneri: a.

**4. AI ile yazı ve kategori**

16. Yazı sihirbazı neler üretsin?
    - a) metin, SSS ve SEO
    - b) a ile birlikte tablolar
    - c) b ile birlikte onaylı fotoğraflardan görsel yerleştirme ve kapak önerisi

    Öneri: c.
17. Yazıdaki görseller nereden gelsin?
    - a) yalnızca kullanıcının seçtikleri
    - b) AI onaylı fotoğraflardan önerir, kullanıcı onaylar
    - c) AI görsel üretsin

    Öneri: b. c önerilmez, çünkü gerçek iş fotoğrafı ilkesine aykırı.
18. Dolu bir içeriği AI yeniden yazabilsin mi?
    - a) hayır (bugünkü gibi)
    - b) evet, taslak olarak ve önceki sürüme dönülebilir şekilde
    - c) yalnızca seçilen bölüm

    Öneri: b.
19. AI işi nasıl çalışsın?
    - a) arka planda, "hazırlanıyor" ekranı ve hazır olunca bildirim
    - b) bekletmeli istek (bugünkü gibi)

    Öneri: a.
20. Kategori metinleri (issue #61) AI ile yazılsın mı?
    - a) evet: kısa açıklama, 300-600 kelime ve SSS; fiyat asla
    - b) yalnızca SSS
    - c) hayır

    Öneri: a.
21. Bölge sayfaları (karar #25) AI'a açılsın mı?
    - a) hayır
    - b) evet, taslak olarak

    Öneri: a.
22. Diğer diller nasıl çevrilsin?
    - a) TR kaydedilince arka planda otomatik taslak çeviri
    - b) bugünkü "AI ile çevir" butonu

    Öneri: a, bütçe izin verirse.
23. Komut kutusu olsun mu?
    - a) yok, sihirbazlar yeterli
    - b) yalnızca ilgili sihirbazı açan bir kutu
    - c) tam ajan: sohbetten oluşturur, düzenler, siler

    Öneri: b, Faz 6'da.

**5. Fotoğraflardan proje**

24. AI fotoğrafları görsün mü?
    - a) hayır, yalnızca mevcut AI açıklamalarını kullansın (ucuz)
    - b) en fazla 6 fotoğrafı görsel olarak görsün
    - c) hepsini görsün

    Öneri: b.
25. Künye bilgileri (il/ilçe, yıl, ahşap türü, m²) nereden gelsin?
    - a) sihirbaz basit sorular sorar
    - b) AI prompt'tan çıkarır, önizlemede onaylanır, prompt'ta olmayan boş kalır
    - c) boş kalsın

    Öneri: b, eksikler için a.
26. Onaysız fotoğraflar seçilebilsin mi?
    - a) hayır
    - b) evet, sihirbazın sonunda tek ekranda onaya sunulur

    Öneri: b.
27. Proje ile fotoğraf bağı nasıl olsun?
    - a) yalnızca `projects.gallery` (migration ile)
    - b) yalnızca `media.project`
    - c) kısa vadede ikisi senkron yazılır, sonra a

    Öneri: c.

**6. Etiketler**

28. Etiketi kim, nerede oluştursun?
    - a) editör, görünür bir Etiketler ekranında
    - b) fotoğraf ve proje ekranında satır içi "yeni etiket"
    - c) AI önerir, kullanıcı tek dokunuşla oluşturur (issue #183'ü açar)

    Öneri: b ve c birlikte.
29. Etiketin ekseni (tür, ahşap, mekân, yüzey, aşama) kimden gelsin?
    - a) AI seçer, kullanıcı onaylar
    - b) kullanıcı 5 sade seçenekten seçer

    Öneri: a.

**7. Tasarım ve arayüz**

30. Hangi yaklaşım?
    - a) Yaklaşım 1 (sadeleştir)
    - b) Yaklaşım 3 (hibrit)
    - c) Yaklaşım 2 (ayrı Basit Panel)

    Öneri: b.
31. Arayüz kütüphanesi ne olsun?
    - a) mevcut Payload UI ve kendi CSS'imiz, yeni bağımlılık yok
    - b) yeni sihirbaz view'larında shadcn/ui (PLAN.md:36 izin veriyor, Radix bağımlılıkları eklenir)
    - c) başka bir kütüphane (ui-library-picker ile seçilir)

    Öneri: Faz 1-2 için a. Sihirbazlar için karar Faz 3 öncesinde ui-library-picker ile verilsin.
32. Editör ana sayfası nasıl olsun?
    - a) 4-6 büyük eylem kartı
    - b) bugünkü haline sayaçlar eklensin

    Öneri: a.

**8. Veri, yedek, maliyet ve süreç**

33. Deploy öncesi yedek nasıl alınsın?
    - a) her deploy'da otomatik `pre-<sha>` dump
    - b) yalnızca migration içeren deploy'larda otomatik
    - c) elle kontrol listesi

    Öneri: b.
34. Prod R2 yedek token'ı (RUNBOOK'ta "pending") aktif mi?
    - a) aktif
    - b) değil
    - c) bilmiyorum

    Öneri: doğrulanmadan şema değiştiren PR merge edilmesin.
35. Medya dosyalarının yedeği nasıl olsun?
    - a) R2 versioning yeterli (doğrulanacak)
    - b) çöp kutusu ve versioning birlikte
    - c) ayrı periyodik kopya

    Öneri: b.
36. Migration provası ne zaman yapılsın?
    - a) her şema PR'ında prod dump kopyasında
    - b) yalnızca veri dönüştüren migration'larda

    Öneri: b.
37. Aylık AI bütçesi ne olsun?
    - a) 10 $ kalsın
    - b) 25 $
    - c) 50 $
    - d) ilk ay ölçülüp karar verilsin

    Öneri: b, ve her sihirbazda tahmini maliyet gösterilsin.
38. Rate limit (10 dakikada 10 çağrı) sihirbazlarda nasıl saysın?
    - a) her model çağrısı sayılsın
    - b) sihirbaz başına 1 sayılsın

    Öneri: b.
39. İş takibi nasıl yapılsın?
    - a) yeni bir epic ("Kolay Panel") ve fazlara göre alt issue'lar
    - b) mevcut epic #7'nin altına

    Öneri: a.

## Ek: plan eleştirisinde reddedilen öneriler

- feasibility 3) sabit `publishTr()` / `publishSpecificLocale:'tr'`. CLAUDE.md “No hardcoded locales: always use `routing.locales`” kuralına aykırı ve admin'in EN yayınını bozar. Yerine `publishDoc` seam'i `req.locale ?? routing.defaultLocale` kullanır (`src/i18n/routing.ts:6`); asıl kaygı (her yol yalnızca tek dili yayınlar) karşılandı.
- feasibility 3) “kp-auto-translate, dil yayını korumasının bağımlılığı olsun.” Sıra owner-fit 2'ye göre tersine çevrildi: koruma Faz 0'da (kp-publish-locale-guard), kp-auto-translate ona bağlı. Böylece koruma hem çeviriden hem her sihirbaz Yayınla'sından önce gelir; eleştirinin kaygısı daha sıkı karşılanır.
- feasibility 8c) e-posta şablonları için ayrı çöp kutusu issue'su. Sahip kararı public içerik koleksiyonlarını sayıyor; email-templates public içerik değil (eleştiri de bunu söylüyor). Sahip kararını aşan iş sessizce kapsama girmez; açık nokta yapıldı.
- feasibility, isteğe bağlı) “geri yükleme varsayılan taslak, ‘Yayında olarak geri yükle’ ayrı seçenek.” Owner-fit 8 ile geçersiz: “Geri al” gerçekten geri almalı. Geri yükleme çöpten önceki `_status`'a döner, yayın `publishDoc` ile ve bildirimle olur.
- owner-fit isteğe bağlı 6) “kaynakta geçmeyen künye değerini düşürme kuralı fazla katı (Riva → Beykoz, 5×4 → 20 m²).” Değerin AI çıkarımıyla sessizce yazılması karar 75'teki “AI uydurmaz” ile çelişir. Kaynak ifade saklanıp gösterilir; eşleşmeyen değer düşmez, önerilen değerle soruya döner ve yalnızca kullanıcı onaylarsa yazılır.
