# Spike 2: çöp kutusunun açık kalan noktaları (#275)

İlk spike (`trash.md`) davranışın çoğunu Payload 3.90.2 kaynağından doğruladı. Bu rapor orada [doğrulanmadı] kalan maddeleri yerel denemeyle kapatır.

**Ortam.** Payload 3.90.2, Next 16.4.0. Worktree'ye özel Postgres veritabanı (`kefken_wt_275`) kullanıldı. Denemeler için `media` ve `guides` koleksiyonlarında geçici olarak `trash: true` açıldı. Merge edilen şema değişmez. Prototip kodu (proxy/resolver değişikliği, endpoint, int testi, seed script'i) `trash-2-prototype.patch` dosyasında; patch tek başına yeterli değil, tekrar üretmek için: (1) `git apply`, (2) `Media.ts` ve `Guides.ts`'e `trash: true` ekleyip `bun run migrate:create trash_spike && bun run migrate`, (3) `create table spike_tombstones (seed_key text primary key, seo_filename text, category_id int)`, (4) `bun run payload run scripts/spike-275-seed.ts` (görsel `os.tmpdir()` altına yazılır). `P:` kısaltması `node_modules/payload/dist`, `UI:` kısaltması `node_modules/@payloadcms/ui/dist` demek.

**Deneme yöntemi.** İstekler admin'in gerçekte gönderdiği biçimde kuruldu: `?locale` yok, `?draft` yok.
- Payload'ın `handleEndpoints` fonksiyonu gerçek bir `Request` ile çağrıldı.
- İstek JWT ile, admin oturumuyla atıldı.
- Tarayıcıda butona tıklanmadı; aynı biçimdeki REST isteği gönderildi.

## Özet: kararlar

| Soru | Cevap | Durum |
|---|---|---|
| DDL adları | `deleted_at` + `<tbl>_deleted_at_idx`; `_v` tablosunda `version_deleted_at` + `_<tbl>_v_version_version_deleted_at_idx` | doğrulandı |
| Çöp öncesi durum | Payload'ın çöp PATCH'i taslaklı koleksiyonda durumu **bozuyor**. Seçilen yöntem: yalnız `deleted_at` kolonlarını yazan sunucu seam'i. Ayrı alan gerekmez | doğrulandı (seam prototip) |
| RestoreButton + publishGate | `publishSpecificLocale` geçmiyor, `?locale` da yok. Onaylı fotoğrafın geri yüklemesi `Bulunamadı` ile 400 dönüyor. Düzeltme `findByID(..., trash: true)` | doğrulandı |
| İstemcinin gönderdiği `deletedAt` | Olduğu gibi yazılıyor (geri tarih dahil) | doğrulandı |
| Tombstone okuma yolu | Proxy (Node runtime), uygulamanın kendi iç endpoint'ini 30 sn TTL'li bellek önbelleğiyle okuyor; tek hop | doğrulandı (`next dev`) |
| Çöpteki fotoğraf sayfası | Proxy'de 302 → kategori; kalıcı silinince 301; kategori yoksa `/<locale>/galeri` | doğrulandı (`next dev`) |
| Yeni bulgu: kategori sayfası çöpte fotoğraf varken 500 | `media` join'i çöptekini getiriyor, populate onu `null` yapıyor, `withDefaultAlt` patlıyor | doğrulandı (dev log) |
| og-image / `llms.ts` | Null'a dayanıklı; `llms.ts` raw SQL kullanmıyor | doğrulandı (kod okuma) |
| Seed `seedKey` çakışması | Çöpteki kayıt `find`'da görünmüyor; yeniden create `seedKey` doğrulama hatası veriyor | doğrulandı |

## 1. DDL adları

`media` ve `guides` için `trash: true` açılıp `bun run migrate:create trash_spike` çalıştırıldı. Üretilen migration:

```sql
ALTER TABLE "media" ADD COLUMN "deleted_at" timestamp(3) with time zone;
ALTER TABLE "guides" ADD COLUMN "deleted_at" timestamp(3) with time zone;
ALTER TABLE "_guides_v" ADD COLUMN "version_deleted_at" timestamp(3) with time zone;
CREATE INDEX "media_deleted_at_idx" ON "media" USING btree ("deleted_at");
CREATE INDEX "guides_deleted_at_idx" ON "guides" USING btree ("deleted_at");
CREATE INDEX "_guides_v_version_version_deleted_at_idx" ON "_guides_v" USING btree ("version_deleted_at");
```

- `_v` tablosundaki index adında **"version" iki kez geçer** (`_guides_v_version_version_deleted_at_idx`). İlk spike bunu öngörmemişti.
- `down` adımı index'leri ve kolonları ters sırayla düşürür.
- Yalnız `media` (draft yok) ve `guides` (draft var) üretildi. Diğer koleksiyonlar aynı generator'dan aynı desenle gelir:
  - Draft'lı: categories, projects, pages, regions.
  - Draft'sız: tags, references, email-templates.
  - Bu çıkarım [doğrulanmadı]; ilgili PR kendi `migrate:create` çıktısıyla teyit eder.

## 2. Çöp öncesi `_status`: Payload'ın çöpü bunu bozuyor

### Mekanizma

1. Admin'in Sil butonu `PATCH /api/<slug>/<id> {deletedAt}` gönderir (`UI:elements/DeleteDocument/index.js:86-93`). Bu istek draft olmayan bir update'tir.
2. `updateByID` dokümanı ana satırdan değil **son sürümden** okur (`P:collections/operations/updateByID.js:132`, `P:versions/getLatestCollectionVersion.js:4-50`).
3. Toplu silme de aynı yolu izler: çöpe atma denemesinde `queryDrafts` kullanılır (`P:collections/operations/update.js:123,155-171`).
4. `isSavingDraft` false olduğu için sonuç ana satıra yazılır (`P:collections/operations/utilities/update.js:40,309-318`).

Son sürüm yayındakinden yeni bir taslaksa sonuç şu olur:
- ana satırın `_status` değeri `draft` olur,
- taslağın metni (bu repoda neredeyse her zaman bekleyen EN AI taslağı) ana satıra kopyalanır.

### Kanıt

Aşağıdaki bloklar test çıktısının **özetidir** (alanlar kısaltıldı; ham satırlar PR açıklamasında). Prototip testi: `tests/int/trash-spike.int.spec.ts` (patch içinde). Satırlar ham SQL ile okundu.

```
[published+EN draft] before   main _status=published  locales=[tr]          versions: published, draft(latest, EN "[EN] AI draft 15")
trash 200
[published+EN draft] trashed  main _status=draft      locales=[tr, en="[EN] AI draft 15"]
restore {deletedAt:null} 200
[published+EN draft] restored main _status=draft      locales=[tr, en="[EN] AI draft 15"]   ← yayından düştü, EN taslağı ana satırda
[published]          trashed → restored {deletedAt:null}: main _status=published (taslak yoksa durum korunuyor)
[draft only]         trashed → restored: main _status=draft
```

### RestoreButton'ın kendi seçenekleri

RestoreButton toplu PATCH gönderir: `?trash=true&where[id]…`, gövde `{deletedAt:null, _status}`. `_status` varsayılanda `draft`, kutu işaretliyse `published` olur (`UI:elements/RestoreButton/index.js:66-93`).

- **Varsayılan (`draft`):** yayındaki doküman ana satırda `_status=draft` olur, yani yayından düşer (`[published] restored as draft → main_status draft`).
- **"Yayınlanmış olarak geri yükle" kutusu:** bu repoda **400 `Lütfen geçersiz alanı düzeltin: Başlık`** döner. Aynı istek `&locale=tr` ile 200 döner:
  ```
  LOC restore published: no locale 400 [...Başlık] | locale=tr 200
  ```
  - Neden: `fallback: false` (`src/payload.config.ts:137`) olduğu için `?locale` gelmeyince `req.locale` null kalır (`P:utilities/createPayloadRequest.js:35-52`, `P:utilities/addLocalesToRequest.js:51`).
  - `isRestoringDraftFromTrash` false olduğu için tam doğrulama çalışır (`utilities/update.js:67-68`), lokalize zorunlu alan da boş görünür.
  - `publishSpecificLocale` hiç gönderilmez. Locale ile çalışsaydı bile `publishAllLocales` yolu (`utilities/update.js:33`) bekleyen dil taslaklarını yayına taşıyabilirdi. Bu son kısım [doğrulanmadı]; epic'in kabul kriteri 2'ye aykırı olurdu.

### Seçilen yöntem: yalnız kolonu yazan çöp seam'i

Çöpe atma ve geri yükleme dokümanı yeniden kaydetmez; yalnız şu iki kolonu yazar:
- ana satırda `payload.db.updateOne({ collection, id, data: { deletedAt } })`,
- son sürüm satırında (`latest = true`) `payload.db.updateVersion({ collection, id: latestVersionId, versionData: { version: { deletedAt } } })`.

Çöp öncesi durum zaten ana satırda (`_status`, tüm diller) ve sürüm geçmişinde olduğu gibi durur. **Ayrı alan gerekmez.** Geri yükleme kolonları `null` yapar, doküman tam olarak çöp öncesi hâline döner.

Kanıt (`column-only trash (proposal)` testi):

```
COL before   main _status=published tr ; versions 64 published, 65 draft latest (tr + en "[EN] col draft 19")
COL trashed  aynı + deleted_at / version_deleted_at dolu
COL finds public/admin/trashView 0 0 1      ← public find, admin list (draft:true) ve trash görünümü doğru
COL restored before ile birebir aynı (deleted_at hariç)  ✓ expect(strip(restored)).toBe(strip(before))
```

`updateVersion`'a kısmi `version` verilince yalnız `version_deleted_at` değişti; dil satırları korundu (yukarıdaki `versions` dökümü).

**Seam'in üstlenmesi gerekenler.** Payload hook'larını atladığı için bunları kendisi yapmalı:
- **Yetki.** Delete access atlanır. Seam, editörün çöpe atabilmesi (`isStaff`) ile kalıcı silmenin yalnız admin'de kalması ayrımını kendisi uygular.
- **`beforeChange` kuralları.** Sunucu zamanı (kp-media-trash), tombstone yazımı (kp-legacy-tombstone) ve hero koruması (T4) `beforeChange` yerine seam'de çalışır. Sunucu zamanı seam'de doğal olarak `DateTimeProvider`'dan gelir; istemci değer gönderemez.
- **`afterChange`.** Revalidate hook'u çalışmaz; seam `revalidateTag`'leri kendisi çağırır.
- **Tek transaction.** İki yazım (ana satır ve son sürüm) aynı `req` transaction'ında yapılmalı (`initTransaction` / `commitTransaction`). Prototip bunu **yapmıyor** [doğrulanmadı].
- **Payload'ın kendi butonları.** Doküman ekranındaki Sil, listedeki toplu Sil ve trash görünümündeki Restore hâlâ bozucu PATCH yolunu kullanır. Draft'lı koleksiyonlarda bu girişler editörden kaldırılmalı ya da bir `beforeOperation` (update) guard'ı seam dışından gelen çöp denemesini Türkçe mesajla reddetmeli (`req.context` bayrağıyla). Hangisinin seçileceği aşağıda "Açık soru"da.
- **Media.** Draft'ı olmadığı için Payload'ın kendi çöp yolu media'da durumu bozmaz: `status` ayrı alan ve çöpe atma ona dokunmaz (`media after restore: status= approved`). Yine de tek yol olsun diye aynı seam önerilir. Payload yolu kalırsa 3. bölümdeki publishGate düzeltmesi zorunludur.

## 3. RestoreButton, `publishSpecificLocale` ve publishGate

- RestoreButton `publishSpecificLocale` ve `?locale` göndermez (`UI:elements/RestoreButton/index.js:66-93`).
- REST'te `req.locale` null olur (2. bölümdeki neden).
- `publishGate` (`src/collections/Media.ts:203-217`) `req.locale` değeri `'tr'` ya da `'all'` değilse TR alt metnini `findByID` ile okur. Bu okuma `trash` almadığı için çöpteki doküman NotFound verir.

Kanıt:

```
media trash via DeleteDocument PATCH: 200 ok
media restore via RestoreButton PATCH: 400 [{"message":"Bulunamadı"}]     ← onaylı fotoğraf geri yüklenemiyor
media restore locale=en: NotFound: Bulunamadı
```

Düzeltme `Media.ts:212` içinde `findByID({ ..., depth: 0, trash: true })`. Yerelde uygulanıp aynı testler tekrar koşturuldu:

```
media restore via RestoreButton PATCH: 200 []
media after restore: deletedAt= null status= approved
media restore locale=en: ok
```

Bu düzeltme kp-media-trash PR'ına girmeli.

## 4. İstemcinin gönderdiği `deletedAt`

```
backdated trash: 200 stored deletedAt= 2020-01-01T00:00:00.000Z
```

Payload değeri olduğu gibi yazar. Geri tarihli bir değer 7 günlük bekleme süresini atlatır ve purge job'ı kaydı hemen siler.
- Seam yolunda zaman sunucudan gelir.
- Payload yolu açık kalan koleksiyonlarda (media) `beforeChange` içinde `null → değer` geçişinde değer `DateTimeProvider` ile ezilmeli. Bu, kp-media-trash'ın kapsamında zaten var.

## 5. Tombstone okuma yolu (proxy)

### Runtime

Next 16'da proxy varsayılan olarak Node.js runtime'ında çalışır ve `runtime` seçeneği yoktur (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md:253-255`, `:806`). Proxy DB'ye erişebilir. Seçenekler:

| Yol | Sonuç |
|---|---|
| Proxy içinde `getPayload` | Ayrı bundle olduğu için process başına ikinci bir Payload örneği ve ikinci bir DB havuzu demek, üstüne build riski. **Önerilmez.** |
| Proxy içinde doğrudan `pg` | `pg` yalnız transitive bağımlılık; doğrudan import etmek yeni bağımlılık sayılır. **Önerilmez** (kural: soru açılır). |
| **Proxy → uygulamanın kendi iç endpoint'i, TTL'li bellek önbelleği** | Ek bağımlılık yok; Payload tek örnek kalır. **Seçildi.** |

### Önerilen mekanizma (prototipte çalıştı)

- **Endpoint.** `GET /api/media/tombstones` bir Payload collection endpoint'idir. Döndürdüğü yapı: `{ bySeedKey, bySlug }`, her giriş `{ status: 301|302, targets: {<locale>: path} }`.
  - Çöpteki fotoğraflar (`trash:true`, `deletedAt exists`) `302` alır.
  - `legacy-tombstones` kayıtları (kalıcı silinenler) `301` alır.
  - Hedef: kategori o dilde yayındaysa ve slug'ı varsa `/<locale>/<slug>`; değilse `/<locale>` + `routing.pathnames['/galeri'][locale]` (karar 88, 91).
  - **Erişim (zorunlu).** Endpoint herkese açık olmamalı: çöpteki fotoğrafların `seedKey`/`seoFilename` listesini döndürür (editörün bilerek kaldırdığı fotoğraflar) ve her çağrı önbelleksiz üç tarama yapar. `src/proxy.ts:59-60` `/api/*`'yi olduğu gibi geçirir, yani korumayı endpoint kendisi yapar. Mekanizma: env'den okunan paylaşılan bir sır (ör. `INTERNAL_API_TOKEN`). Proxy bunu `x-internal-token` başlığıyla gönderir; endpoint sabit süreli karşılaştırır, başlık yoksa ya da yanlışsa **404** döner. Env boşsa endpoint her zaman 404 verir, proxy fetch etmez (tombstone yok, bugünkü davranış). Prototip endpoint'inde bu kontrol yok; prototip yalnız yerelde koşturuldu.
- **Proxy önbelleği.** Proxy modül belleğinde `{ at, data }` tutar.
  - TTL 30 sn. Süre dolunca `fetch('http://127.0.0.1:${PORT}/api/media/tombstones', { cache: 'no-store' })` ile yeniler.
  - Hata olursa eski veri kalır (fail open). Bu bugünkü davranıştır: harita → CDN dosyası.
  - **Zaman aşımı (zorunlu).** Fetch `signal: AbortSignal.timeout(500)` taşır. Uygulama yavaşsa ya da takıldıysa aday istekler self-fetch'i beklemez; zaman aşımı hata sayılır ve fail open çalışır. Prototipte zaman aşımı yok.
  - **Tek uçuş + stale-while-revalidate (zorunlu).** Yenileme için modül düzeyinde tek bir paylaşılan promise tutulur. TTL dolunca yalnız ilk istek yenilemeyi başlatır; diğerleri beklemeden eski veriyle devam eder. Yalnız önbellek hiç dolmamışken istekler aynı promise'i (en fazla zaman aşımı kadar) bekler. Aksi hâlde yük altında TTL dolduğunda her eşzamanlı istek kendi self-request'ini açar. Prototipte tek uçuş yok.
  - İstek `127.0.0.1`'e gider, çünkü proxy arkasında `req.url` iç host'u taşır (`src/app/og.jpg/route.ts:33` notu).
- **Kendi endpoint'ine dönen istek.** Bu istek proxy'ye geri girer ve `/api` dalından (`src/proxy.ts:59-60`) geçer.
  - Dev ortamındaki Basic auth kapısı (`src/proxy.ts:45-55`) bu isteğe de uygulanır. Prod'da kapı yok. Dev için muafiyet koşulsuz olmamalı: yalnız `/api/media/tombstones` yolu **ve** geçerli `x-internal-token` başlığı birlikteyse kapı atlanır. Başlıksız istek kapıya takılır (dev'de 401), kapıyı geçse bile endpoint 404 verir.
- **Çözümleme sırası.**
  - `resolveLegacy`'ye `tombstones` parametresi eklenir ve fonksiyon saf kalır.
  - Tombstone kontrolü media-map hit'inden **önce** yapılır. Aksi hâlde upload URL'i silinmiş CDN dosyasına 301 olur.
  - Attachment hit'inden de **önce** yapılır. Aksi hâlde istek `/tr/galeri/<slug>`'a, oradan ikinci bir hop'a gider.
  - Galeri sayfası için ayrı saf fonksiyon `resolveTrashedPhoto(pathname, routing.pathnames['/galeri'], tombstones)` kullanılır. Galeri yolu hardcode edilmez.
  - Apex dalında da (`src/proxy.ts:33-36`) aynı parametre geçilmeli.
- **Cache-Control.**
  - 302 yanıtı `private, no-store` alır. `legacyRedirect`'in 1 günlük `max-age` değeri kullanılmamalı; yoksa geri yükleme bir gün görünmez.
  - 301 yanıtı mevcut `legacyRedirect` ile gider.
- **Neden proxy, sayfa değil.** Galeri sayfası ISR. Ayrıca sayfadaki `redirect()` 302 değil 307, `permanentRedirect()` da 308 verir (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/redirect.md:12,52,204-213`). Karar 88'deki 302/301 ancak proxy'de birebir verilebilir.

### Tek hop kanıtı

`next dev -p 3175` çalıştırıldı. Test verisi:
- bir çöpteki fotoğraf (pergola, kategorisi var),
- iki tombstone: korkuluk (kategorisi var) ve çiçeklik (`category_id` null, galeri fallback'ı).

Her satır: ilk yanıt → `Location` → `Location`'ın yanıtı.

```
302 /wp-content/uploads/2015/09/12841420_…_o.jpg                  -> /tr/pergola-ve-kamelyalar [private, no-store] -> final 500
302 /wp-content/uploads/2015/09/12841420_…_o-1024x683.jpg         -> /tr/pergola-ve-kamelyalar [private, no-store] -> final 500
302 /pergola-ve-kamelyalar/12841420_…_o/                          -> /tr/pergola-ve-kamelyalar [private, no-store] -> final 500
302 /tr/galeri/teras-ahsap-pergola-sundurma                       -> /tr/pergola-ve-kamelyalar [private, no-store] -> final 500
302 /en/gallery/teras-ahsap-pergola-sundurma                      -> /en/pergolas-and-gazebos  [private, no-store] -> final 500
301 /wp-content/uploads/2015/09/11882343_…_o-1.jpg                -> /tr/korkuluk-ve-cit [public, max-age=86400] -> final 200
301 /korkuluk-ve-cit/11882343_…_o-4/                              -> /tr/korkuluk-ve-cit [public, max-age=86400] -> final 200
301 /tr/galeri/ahsap-korkuluk-bahce-kapisi-teras                  -> /tr/korkuluk-ve-cit [private, no-store]     -> final 200
301 /de/galerie/ahsap-korkuluk-bahce-kapisi-teras                 -> /de/galerie (DE kategori slug'ı yok) -> final 200
301 /wp-content/uploads/2015/09/14457265_…_n.jpg                  -> /tr/galeri (kategori yok) [public, max-age=86400] -> final 200
301 /ciceklik-ve-oturma-grubu/14457265_…_n-jpg1/                  -> /tr/galeri [public, max-age=86400] -> final 200
```

- Hepsi tek hop; `Location` doğru.
- Pergola kategori sayfasının 500'ü proxy'den değil, **ayrı bir sızıntıdan** (aşağıda "Yeni bulgu"). Aynı yapıdaki `/tr/korkuluk-ve-cit` (çöpte fotoğrafı yok) 200 döndü. Dev log'daki next-intl `INVALID_KEY` uyarıları her sayfada çıkıyor ve sayfayı düşürmüyor.
- Fotoğraf geri yüklendikten sonra (`deleted_at = null`) aynı upload URL'i yine eski davranışa döndü: `301 → http://localhost:9000/kefken-media/teras-ahsap-pergola-sundurma.webp`. Gecikme en fazla TTL kadar.
- 301 dalında galeri sayfası prototipte `private, no-store` ile gitti. Gerçek işte kalıcı tombstone'a `legacyRedirect` kullanılabilir.

### Doğrulanmayanlar

- `next start` (standalone, prod) altında modül belleğinin istekler arasında kalıcı olması [doğrulanmadı]. Prototip yalnız `next dev` ile koşturuldu.
- Birden çok replika (#272) olursa her replika kendi önbelleğini tutar. TTL bunu sınırlar, ancak tutarlılık süresi en fazla TTL kadardır.
- İlk istekte önbellek boşken proxy fetch'i bekler. Prototip her yolda bekliyor. Gerçek işte yalnız aday yollar için (`/wp-content/uploads/`, attachment harita hit'i, `/<locale>/<galeri>/<slug>`) çağrılmalı. Gecikme ölçülmedi [doğrulanmadı].

### Seed haritaları için not

`scripts/seed/legacy-maps.ts:25-31`, `mediaBySeedKey` → `payload.find` kullanır ve çöpteki ya da silinen fotoğrafları görmez. Bu yüzden çöpte veya tombstone'da fotoğraf varken script `unresolved` ile **exit 1** verir. Çözüm için tombstone'daki seedKey'ler "çözülmüş" sayılmalı ve harita girişi korunmalı. Tombstone anahtarı seedKey olduğu için harita girişinin silinmemesi şart; giriş düşerse URL 410'a döner.

### Yeni bulgu: kategori sayfası çöpte fotoğraf varken 500 veriyor

Dev log (pergola istekleri):

```
⨯ TypeError: Cannot read properties of null (reading 'alt')
    at withDefaultAlt (src/lib/data/media-alt.ts:19:25)
    at <unknown> (src/lib/data/categories.ts:50:42)
    at async categoryOrRedirect (src/app/(frontend)/[locale]/[category]/view.tsx:41:16)
GET /tr/pergola-ve-kamelyalar 500 · GET /en/pergolas-and-gazebos 500 · GET /tr/korkuluk-ve-cit 200
```

- `getCategory` `joins: { media: { where: approved } }` ile okuyor (`src/lib/data/categories.ts:31-38`). Drizzle join'inde trash filtresi yok (ilk spike 2.5), çöpteki fotoğraf join'e giriyor.
- `depth: 1` populate çöpteki dokümanı `null` yapıyor (`P:fields/hooks/afterRead/relationshipPopulationPromise.js:43-46`).
- `typeof null === 'object'` olduğu için `categories.ts:50` filtresi `null`'ı geçiriyor; `withDefaultAlt` `m.alt`'ta patlıyor.
- Sonuç: kategorideki tek bir fotoğraf çöpe atılınca **kategori sayfası 7 gün 500** verir. İlk spike bunu yalnız "sayı eksik kalır" diye öngörmüştü.
- Düzeltme (media trash ile aynı deploy'da): join `where`'ine `deletedAt: { exists: false }` ve filtrede `m !== null`. Diğer `joins:` kullanımları da aynı kontrolden geçmeli (ör. References.projects).

## 6. og-image ve `llms.ts`

- **`siteSettings.defaultOgImage`.**
  - `adminOgMedia(v)` nesne değilse `undefined` döner (`src/lib/seo/metadata.ts:17`). `siteOgImage` o zaman üretilmiş karta düşer (`:23-24`).
  - `/og.jpg` fotoğraf yoksa 307 ile `/og-tr.png`'ye gider (`src/app/og.jpg/route.ts:31-34`).
  - Çöpteki ilişki depth ≥ 1'de null gelir (ilk spike 2.4). Bu yüzden null'a dayanıklı.
  - Kart önbelleği `TAGS.media`/`TAGS.site` ile temizlenir (`route.ts:23`). Seam bu tag'leri revalidate etmeli.
- **`seo.ogImage`.** Alan tanımlı (`src/collections/seoField.ts:11`), ancak public tarafta okuyan kod yok. Tek kullanım `mediaRefs` `UPLOAD_KEYS` (`src/lib/media/taxonomy.ts:98`). Etkisi yok.
- **`opengraph-image.tsx` (3 dosya).**
  - Kategori: `cover?.status === 'approved'`, değilse `data.photos[0]`, o da yoksa `ogResponse(null)` (`[category]/opengraph-image.tsx:18-20`).
  - Proje: `data.cover ?? data.gallery[0]` (`projeler/[slug]/opengraph-image.tsx:18-19`); `getProject` onaylı olanlara süzüyor.
  - Galeri: `getImage` `payload.find` kullandığı için çöptekinde 404 döner (`galeri/[slug]/opengraph-image.tsx:15-16`).
  - Üçü de null'a dayanıklı.
- **`llms.ts`.** Yalnız `getSiteSettings` ve `getServicesAllLocales` kullanır (`src/lib/data/llms.ts:8-14`); ikincisi `payload.find`'dır (`src/lib/data/seo.ts:31-39`). Raw SQL yok.
  - Raw SQL yalnız iki yerde: `src/lib/data/seo.ts:108` (sitemap fotoğrafları) ve `src/lib/search/search.ts`. İkisi de ilk spikedeki gibi `deleted_at IS NULL` ister.
  - Kolon seam'i ana satırdaki `deleted_at` alanını yazdığı için bu filtreler seam ile de çalışır.

## 7. Seed `seedKey` çakışması

```
seed find (default trash=false) totalDocs= 0
second create with same seedKey: ValidationError: Lütfen geçersiz alanı düzeltin: seedKey
```

- `scripts/seed/seed.ts:111` ve `scripts/seed/archive.ts:57`, `seedKey` ile `find` yapıyor. Çöpteki kaydı görmüyorlar, create yolunda (`seed.ts:128`) unique doğrulamasına takılıyorlar.
- Düzeltme: bu `find` çağrılarına `trash: true` eklenir; dönen kayıt çöpteyse atlanır, yani yeniden yaratılmaz.
- `seed.ts:68-69` `usedNames` kümesi çöpteki `seoFilename` değerlerini görmez. İlk spikede belirtildiği gibi S3 kontrolü çakışmayı yakalıyor.
- `legacy-maps.ts` için 5. bölümdeki nota bakın.

## Bulguların gideceği issue'lar

Hepsi mevcut planlı işlere düşüyor; yeni iş yok (issue'lara yorum olarak da yazıldı).

| Bulgu | Issue |
|---|---|
| Kategori join'i çöptekini getiriyor → sayfa 500 (join `where` + null filtresi) | #277 kp-media-trash (aynı deploy) |
| publishGate `findByID(..., trash: true)` | #277 kp-media-trash (restore `locale='en'` kabul ölçütü zaten var) |
| `seed.ts:111`, `archive.ts:57` `find`'larına `trash: true`; çöptekini atla | #277 kp-media-trash |
| İstemcinin `deletedAt`'i yok sayılır | #277 kp-media-trash (zaten kapsamda) |
| `legacy-maps.ts` çöpte/tombstone'da fotoğraf varken exit 1 | #279 kp-legacy-tombstone |
| Tombstone endpoint'i env sırrı başlığıyla korunur (yoksa 404), dev Basic auth muafiyeti yalnız bu başlıkla; proxy fetch'i 500 ms zaman aşımı + tek uçuş/stale-while-revalidate; `resolveLegacy` sırası; 302'de `no-store` | #279 kp-legacy-tombstone |
| Diğer koleksiyonların join'leri (References.projects) | #282 kp-trash-content-schema |

## Plan için açık soru (sahibe)

Seam seçimi şu issue'ların kapsamını değiştirir:
- kp-media-trash, kp-legacy-tombstone ve hero koruması: kurallar `beforeChange` yerine seam'de çalışır.
- Geri yükleme/slug issue'su: Payload RestoreButton yerine seam kullanılır.

Draft'lı koleksiyonlarda Payload'ın kendi Sil/Restore girişleri için iki seçenek var: (a) editörden gizlemek, (b) seam dışı çöp denemesini reddeden guard. Bu rapor yalnız öneri getirir; plan kurallarını değiştirmez.

Ayrıca sahibin onayı gereken iki davranış (karar 88 yalnız fotoğraf sayfasını söylüyor):
- Çöpteyken (dosya CDN'de dururken) eski WP upload ve attachment adresleri de kategoriye **302** mi dönsün, yoksa purge'e kadar dosyaya 301 mi kalsın? Prototip 302 veriyor (öneri: 302; çöpteki fotoğraf görünmesin).
- Kategori var ama o dilde slug'ı yoksa hedef o dilin galeri sayfası mı olsun? Prototip öyle yapıyor (öneri: evet, karar 91'in "kategori yoksa galeri" kuralının uzantısı).

Bu dört soru `docs/PLAN.md` §13 "Açık noktalar"a da yazıldı (madde 13–16).
