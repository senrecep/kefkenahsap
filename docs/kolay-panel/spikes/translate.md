# Spike: otomatik çeviri ve "dil yayında" kuralı

**Kısa cevap:** Bugünkü "AI ile çevir" butonu çeviriyi yalnızca taslak sürüme yazıyor ve yayındaki kayda dokunmuyor. Bu yüzden bir dili kendi başına yayına alamıyor. Asıl açık başka yerde: fotoğraf çeviri işi (`translateMedia`) metni doğrudan canlı kayda yazıyor. Bu iş, fotoğraf sayfasının o dilde insan onayı olmadan indekslenmesine yol açıyor (bkz. 1c).

Payload 3.90.2 kaynağını bun cache'ten okudum: `~/.bun/install/cache/payload@3.90.2@@@1/dist` (bundan sonra kısaca `PL`). Repoda `node_modules` yok.

## (1) Çeviri butonu bugün taslak mı kaydediyor, yayınlıyor mu?

**a) Taslak olarak kaydediyor; yayındaki kayda dokunmuyor.**
- `src/ai/translate/run.ts:73` her hedef dili `payload.update({ ..., locale: t, draft: true, overrideAccess: false })` ile yazıyor.
- Payload tarafında taslak kaydında ana tablo güncellenmiyor:
  - `PL/collections/operations/utilities/update.js:40` `isSavingDraft = draftArg && hasDraftsEnabled && data._status !== 'published' && !publishAllLocales` diyor.
  - `:33` satırında `draftArg` true iken `publishAllLocales = false` oluyor.
  - `:313` satırındaki `if (!isSavingDraft) { db.updateOne(...) }` atlanıyor; `:326` satırında yalnızca `saveVersion(draft)` çalışıyor.
- Çeviri yalnızca başlığı boş dilleri dolduruyor (`run.ts:43`). Zaten dolu bir dilin üzerine yazmıyor.

**b) Yayındaki bir kayıtta çeviri, o dili insan eli olmadan yayına alabiliyor mu? Hayır.**
- Dil kuralı yayındaki kayda bakıyor: slug ve başlık dolu olmalı (`src/lib/i18n/published.ts:6-7`).
- Sitenin okumaları `draft: false` ile yapılıyor: `src/lib/data/pages.ts:24`, `src/lib/data/home.ts:60`, `src/lib/search/search.ts:96`, `src/lib/home/sections.ts:12`.
- `src/payload.config.ts:142` `defaultLocalePublishOption: 'active'` ayarlı. "Yayınla" butonu yalnızca ekrandaki dili yayınlıyor (`publishSpecificLocale`, `PL/.../update.js:247-269`).
- Entegrasyon testleri bunu kanıtlıyor (`tests/int/publish-locale.int.spec.ts`):
  - `:29` yayındaki bir kayıtta TR yayınlanınca EN taslağı yayına çıkmıyor.
  - `:57` hiç yayınlanmamış bir kayıtta da aynı sonuç.
  - `:89` EN zaten yayındaysa, TR yayını canlı EN metnini koruyor.
  - `:122` herkese açık okuma EN taslağını görmüyor.
  - `tests/int/ai-translate.int.spec.ts:58` da aynı davranışı doğruluyor.
- **Kalan riskler (hepsi bir insan eylemi gerektiriyor ama gözden geçirme istemiyor):**
  - "Tüm dilleri yayınla" menü seçeneği AI taslaklarını incelenmeden yayına alır (`payload.config.ts:119`, `:138-141`).
  - Paylaşılan (dile özgü olmayan) alanlar tek dilli bir yayınla tüm dillerde canlıya çıkar. Bu, `payload.config.ts:140`'taki yorumda belgelenmiş.
  - Homepage global'i her zaman tüm dilleri birlikte yayınlıyor (`src/globals/Homepage.ts:97-100`). Homepage'e AI taslağı yazılırsa, sonraki TR yayını onu da canlıya çıkarır. Bu yüzden Homepage otomatik çeviri kapsamının dışında kalmalı. Şu an `TRANSLATE_SPECS`'te de yok (`src/ai/translate/segments.ts:17-23`).

**c) Mevcut açık: fotoğraf çevirileri doğrudan canlıya gidiyor.**
- `Media` koleksiyonunda drafts yok; drafts yalnızca Regions, Projects, Pages, Guides, Categories ve Homepage'de var.
- `src/ai/translate/media.ts:44-45` `save()` fonksiyonu `payload.update` çağrısını `draft` olmadan yapıyor.
- Tetikleyici zinciri: TR metni değişince `src/collections/Media.ts:275-297` `trackTranslations` ve `:300-310` `queueTranslation` → `src/jobs/translateMedia.ts:15-19`.
- Fotoğraf sayfası, başlığı dolu her dili indeksliyor ve hreflang'e ekliyor (`src/app/(frontend)/[locale]/galeri/[slug]/page.tsx:31-35`, `src/lib/data/gallery.ts:218` `titledLocales`).
- Sonuç: onaylı bir fotoğrafın EN/RU/DE/AR başlığını AI yazıyor ve o sayfa insan eylemi olmadan indeksleniyor. Bu davranışı sahip kararı #203 onaylamış (`docs/PLAN.md:254`). Ancak yeni "dil insan eylemi olmadan açılmaz" kuralıyla çelişiyor. **Sahibin #203'ü açıkça yeniden onaylaması ya da değiştirmesi gerekiyor.**
- Tags (`src/collections/Tags.ts:14-15`, dile özgü `name`/`slug`) ve References (`location`) koleksiyonlarında da drafts yok. Bunlara yapılacak her AI yazımı anında canlıya çıkar. Yeni "etiket önerisi" özelliği de buna dahil.

## (2) "TR kaydedilince arka planda diğer dillerin taslağı" tasarımı

**Seçenek A (önerilen): yalnızca taslak sürüme yazmak.**
- Mekanizma mevcut `translateDocument`'in aynısı.
- **Gereken migration yok:** yalnızca afterChange hook'u, bir job ve kod.
- Değişiklikler:
  1. Drafts açık koleksiyonlara (categories, projects, pages, guides; regions'ı da `TRANSLATE_SPECS`'e eklemek gerekir) bir `afterChange` hook'u eklenir. Hook yalnızca `req.locale === 'tr'` iken ve dile özgü bir alan değiştiyse çalışır, `translateDoc` job'ını kuyruğa alır. Job'ın concurrency anahtarı `doc:<collection>:<id>` olur.
  2. Job, insanın elle düzenlediği metni ezmemek için alan bazında köken kaydına ihtiyaç duyar. Medyadaki `i18nSync` örneği burada da kullanılabilir. Bunun için gizli bir `i18nSync` json alanı gerekir; bu da **küçük bir migration** demek: ana tabloda ve `_v` tablosunda birer kolon.
  3. Job, AI metnini taslağa yazar. Asla `_status: 'published'` göndermez ve `publishAllLocales` kullanmaz.
  4. Editör rolünden "Tüm dilleri yayınla" seçeneği kaldırılır ya da bu seçenek, hangi dillerin incelenmemiş AI metni olduğunu listeleyen bir onay kartı arkasına alınır.
  5. Homepage, Media, Tags ve References otomatik çeviriden çıkarılır, ya da (B) seçeneği bunlara uygulanır.
- **Yarış durumu:** Job, model çağrısından sonra kaydı yeniden okumalı ve yalnızca hedef dilin alanlarını yazmalı. Bu, `media.ts:92-94` `current()` ve `rebasePlan` ile aynı desen. Kullanıcı formda EN açıkken kaydederse job'ın EN taslağını ezebilir; bu kabul edilebilir bir durum.

**Seçenek B: dil bazında "incelendi" bayrağı.**
- Dile özgü gizli bir `reviewed` checkbox alanı eklenir. Kural `slug && title && reviewed` olur.
- **Migration:** her koleksiyonun `*_locales` tablosuna ve `_v_*_locales` tablosuna bir kolon. Ayrıca bir backfill: şu an canlı olan diller `true` yapılır, yoksa site o dillerde kapanır.
- Kod değişiklikleri:
  - `publishedLocales` / `livePaths` (`published.ts:6-13`) ve
  - tüm çağıranlar: `src/lib/data/projects.ts:63`, `categories.ts:41`, `guides.ts:78`, `seo.ts:19`, `gallery.ts:218` ve sitemap.
- Drafts'ı olmayan koleksiyonlarda (Media, Tags) tek gerçek güvence bu. Bedeli de bu: her fotoğrafın her dilinin tek tek onaylanması gerekir. #203 ile çelişir.

**Seçenek C: Payload'ın dil bazında `_status` özelliği (`versions.drafts.localizeStatus`).**
- Özellik `@experimental` işaretli ve ayrıca `experimental.localizeStatus` ayarı gerektiriyor (`PL/versions/types.d.ts:39-47`, `PL/utilities/getVersionsConfig.js:9-11`).
- `_status` kolonunu dile özgü tablolara taşıyan bir migration gerekiyor. Homepage'deki satır sırası sorununu çözmüyor.
- **Önerilmez** (deneysel; kararlılığı [doğrulanmadı]).

**Öneri:** Drafts'lı koleksiyonlar için A. Media için sahibin kararı: #203 yeniden onaylanır ya da sadece Media'ya B uygulanır. Tags ve References için çeviri hiç otomatik olmamalı, insan eylemi gerektirmeli.

## (3) AI'ın dolu içeriği yeniden yazması

- **Bugün:**
  - `src/ai/draft/run.ts:17` ve `:65` yalnızca boş alanlara, yalnızca taslak olarak yazıyor.
  - `src/ai/draft/draft.ts:91` `draftUpdateArgs`, `locale: 'tr', draft: true, overrideAccess: false` kullanıyor.
  - Endpoint body'deki `_status` alanını yok sayıyor (`src/endpoints/ai.ts:94-95`).
- **Dolu içeriği yeniden yazmak:** aynı yol izlenir; dolu alanın üzerine yazmaya izin vermek için `draftData`'nın boş alan kısıtı kaldırılır. Yazım yine taslak olur, yayındaki kayıt değişmez (1a'daki mekanizma).
- **Geri alma:**
  - Sürüm geçmişindeki önceki sürüme "Geri yükle" yapılır. `restoreVersion`, `draft` parametresi verilirse durumu `'draft'` yapar ve ana tabloya dokunmaz (`PL/collections/operations/restoreVersion.js:63-65`, `:240-242`).
  - **Dikkat:** `draft` verilmezse geri yükleme ana tabloya da yazar, yani yayına çıkar. Bu yüzden editör arayüzünde geri yükleme taslak olarak yapılmalı. Payload admin'deki geri yükle butonunun varsayılan davranışı [doğrulanmadı].
- Varsayılan `maxPerDoc: 100` (`PL/collections/config/sanitize.js:169`). AI ile her yeniden yazma bir sürüm tüketir. Yoğun kullanılan bir kayıtta eski sürümler silinir; çok sayıda yeniden yazmada bu sınırın ayarlanması düşünülmeli.
- **Agent sohbeti için:** rewrite aracı `draftUpdateArgs` ile sınırlanmalı. Yayınlama ayrı bir araç olmalı ve onay kartı ("Evet") gerektirmeli.

## (4) Job'ı cron'u beklemeden hemen çalıştırmak

**Bugünkü durum:**
- `src/payload.config.ts:158-161`: her dakika çalışan bir autoRun var (`default` ve `media-files` kuyrukları, her biri `limit: 50`).
- `:163`: `enableConcurrencyControl: true`.
- Cron, croner ile `protect: true` ayarında çalışıyor; aynı cron girdisi kendi üstüne binmiyor (`PL/index.js:244-276`).

**Payload'ın sunduğu yollar:**
- `payload.jobs.run({ queue, where, limit })` (`PL/queues/localAPI.js:176-188`). Durum filtrelerini ve concurrency anahtarı dışlamasını uyguluyor (`PL/queues/operations/runJobs/index.js:24-123`).
- `payload.jobs.runByID({ id })` (`localAPI.js:190-197`). **Tehlikeli:** bu yol, `processing=false` ya da concurrency filtresi uygulamadan job'ı doğrudan işleme alıyor (`runJobs/index.js:127-139`). Cron o job'ı zaten almışsa job iki kez çalışır.

**Atomik değil:**
- `@payloadcms/drizzle@3.90.2/dist/updateJobs.js` önce `findMany`, sonra satır satır `upsertRow` yapıyor. `FOR UPDATE SKIP LOCKED` kullanılmıyor.
- Çalışan anahtarların okunması da ayrı bir sorgu (`runJobs/index.js:69-95`).
- Sonuç: aynı süreçte cron tick'i ile anında yapılan bir `jobs.run()` çağrısı yarışabilir ve aynı job'ı ya da aynı `media:<id>` anahtarını iki kez alabilir. Pencere milisaniyeler düzeyinde ama gerçek.

**Transaction sırası:**
- `afterOperation`, commit'ten önce çalışıyor (`PL/collections/operations/updateByID.js:215` → `:226`; `create.js:405` → `:421`).
- `req` ile kuyruğa alınan bir job (örn. `Media.ts:243`, `:259`), hook içinden hemen çalıştırılırsa henüz görünmez.
- `translateMedia` kuyruğa `req` olmadan alınıyor (`Media.ts:306`), yani kendi bağlantısıyla hemen commit ediliyor.

**Önerilen tasarım (tek replika: `docs/PLAN.md:67`; `docker-compose.dokploy.yml:8` tek `app` servisi):**
- Tek bir süreç içi "kick" fonksiyonu kurulur:
  - Bir promise zinciri ile seri çalışır.
  - Peş peşe gelen çağrıları birleştirir; çalışırken yeni bir istek gelirse bir tur daha döner.
  - Çağrı `payload.jobs.run({ allQueues: true, limit })` olur.
- `autoRun` cron'u kaldırılır; `onInit`'te kurulan bir `Cron` aynı `kick()` fonksiyonunu çağırır. Böylece tüm çalıştırmalar aynı kuyruktan geçer ve yarış olmaz.
- Kayıttan sonra `kick()`, commit'ten sonra çağrılır. Next `after()` ya da `req` olmadan kuyruğa almanın hemen ardından çağırmak mümkün; Payload REST handler'ında `after()` desteği [doğrulanmadı].
- **runByID kullanılmamalı.**
- **Daha basit alternatif:** cron'u saniyelik yapmak, örn. `'*/10 * * * * *'`. Croner 6 alanlı ifadeyi destekliyor [doğrulanmadı: Payload'ın autoRun girdisini doğrudan croner'a verdiği `PL/index.js:244`'te görülüyor]. Gecikme ≤10 sn olur ve yeni bir yarış oluşmaz. Bedeli, her tick'te 1-2 SQL sorgusu.

**Tek replikada eşzamanlılık:**
- Paralel yükleme: `run()` job'ları varsayılan olarak paralel çalıştırıyor (`sequential` false). 50 yükleme aynı anda 50 vision çağrısı demek.
- OpenRouter hız sınırı ve bütçe kontrolü, her job'ın kendi `checkBudget` kontrolüyle yapılıyor (`src/ai/translate/media.ts:66-69`). Paralel çalışmada bu kontrol yarışır: birden çok job aynı kalan bütçeyi okuyup hepsi geçebilir. Sonuç olarak aylık $25 sınırı az miktarda aşılabilir.
- Öneri: `limit`'i düşürmek ya da `sequential: true`, veya kuyruğa özel bir semafor.
- Süreç ölürse "processing" durumunda kalan job'ları `releaseStuckMediaJobs` temizliyor (`payload.config.ts:145-151`). Yeni job tipleri de bu temizliğe eklenmeli.