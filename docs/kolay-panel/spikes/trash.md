# Spike: Payload 3.90.2 çöp kutusu (soft delete), Kolay Panel

Repoda `node_modules` yok. Payload alıntıları bun cache'teki aynı sürümden (3.90.2, `package.json` ile eşleşiyor):
- `P:` `~/.bun/install/cache/payload@3.90.2@@@1/dist`
- `UI:` `~/.bun/install/cache/@payloadcms/ui@3.90.2@@@1/dist`
- `NX:` `~/.bun/install/cache/@payloadcms/next@3.90.2@@@1/dist`
- `LX:` `~/.bun/install/cache/@payloadcms/richtext-lexical@3.90.2@@@1/dist`

## (1) Payload trash: nasıl açılır, varsayılan davranış ne

**Açma.** Koleksiyon config'ine `trash: true` eklenir (`P:collections/config/types.d.ts:607-615`). Sanitize adımı `deletedAt` alanını ekler: `type:'date'`, `index:true`, admin'de gizli (`P:collections/config/sanitize.js:144-155`).

**Migration.** Her koleksiyon için `bun run migrate:create` gerekir. Bunu çalıştıramadığım için kolon adları mevcut desenden çıkarıldı [doğrulanmadı]:
- Ana tablo: `"<tbl>"."deleted_at" timestamp(3) with time zone` ve `CREATE INDEX "<tbl>_deleted_at_idx"`.
- Draft açık koleksiyonlarda (categories, projects, guides, pages, regions) `_<tbl>_v` tablosuna ayrıca `version_deleted_at` ve index eklenir.
- Sonrasında `generate:types`, `generate:importmap` ve `check:generated` çalıştırılmalı.

**Varsayılan okuma.** Local API ve REST'te `find`, `findByID`, `count`, `update`, `updateByID`, `delete` ve `deleteByID` hepsi `trash=false` ile başlar. `appendNonTrashedFilter` sorguya `deletedAt exists:false` ekler:
- Filtre: `P:utilities/appendNonTrashedFilter.js:1-26`
- Uygulandığı yerler: `find.js:81-84`, `findByID.js:54-57`, `count.js:47-50`, `delete.js:58-61`, `deleteByID.js:49-52`, `update.js:133-136`, `updateByID.js:120-123`

Bu yüzden çöpteki doküman `findByID` ile NotFound döner. `trash:true` verilince çöptekiler de gelir. REST'te `?trash=true` parametresi `parseParams` üzerinden geçer (`P:utilities/parseParams/index.js:10`, `endpoints/find.js:8`, `deleteByID.js:8`, `delete.js:9`).

**GraphQL.** Paket `trash` argümanını destekliyor (`@payloadcms/graphql/dist/schema/initCollections.js:157…`). Ancak bu repoda GraphQL kapalı (`src/payload.config.ts:80`, `graphQL: { disable: true }`), yani konu burada geçersiz.

**Çöpe atmak bir update'tir.** Silme `PATCH {deletedAt: <now>}` ile yapılır:
- Tekil: `UI:elements/DeleteDocument/index.js:86-93`
- Toplu: `UI:elements/DeleteMany/index.js:229-237`

Payload bunu "trash attempt" olarak tanır ve **delete access** fonksiyonunu `data.deletedAt` ile çağırır (`P:collections/operations/updateByID.js:110-113`, `update.js:123-127`). Geri yükleme `PATCH {deletedAt:null}` ile yapılır ve yalnız update access'e bakar. Draft açık koleksiyonda varsayılan `_status:'draft'` olur, "published olarak geri yükle" seçeneği vardır (`UI:elements/RestoreButton/index.js:60-93`).

**Admin UI hazır geliyor:**
- `/admin/collections/<slug>/trash` liste görünümü (`NX:views/Root/getRouteData.js:224-247`, `NX:views/CollectionTrash/`).
- Salt okunur doküman, Restore ve RestoreMany.
- PermanentlyDeleteButton, "Çöpü boşalt" (`UI:elements/ListHeader/TitleActions/ListEmptyTrashButton.js`) ve TrashBanner.

**Admin'den silme nereye gider.** Liste toplu silmesi ve doküman silmesi varsayılan olarak **çöpe** gider. Ancak kullanıcının delete yetkisi varsa diyalogda "Kalıcı olarak sil" kutusu çıkar (`DeleteMany:362-369`, `DeleteDocument:154-161`). Kural `shouldPermanentlyDelete = isTrashView || !hasTrashPermission || (hasDeletePermission && deletePermanently)` (`UI:utilities/shouldPermanentlyDelete.js:9`). Trash görünümünden silme her zaman kalıcıdır.

**Yetki ayrımı.** Admin iki ayrı kontrol yapar: `data` içinde `deletedAt` varken hasTrashPermission, yokken hasDeletePermission (`NX:views/Document/getDocumentPermissions.js:42-65`). Bu nedenle delete access iki duruma ayrılmalı:

```ts
delete: ({ req, data }) => data?.deletedAt ? isStaff({ req }) : isAdmin({ req })
```

Bugün bütün koleksiyonlarda `delete: isStaff` var (örn. `src/collections/Media.ts:325`). Değiştirilmezse editör çöpü atlayıp kalıcı silebilir.

## (2) Çöpteki içerik hâlâ nerede görünebilir

Çöpe atmak bir update olduğu için FK `set null`/`cascade` çalışmaz, `afterDelete` hook'ları (S3 silme, CDN purge) çalışmaz ve satır DB'de kalır. Aşağıda risk sırasına göre:

1. **Rich-text upload node'ları (SIZIYOR).** Lexical `populate` dataloader'ı kullanıyor (`LX:populateGraphQL/populate.js:21-38`). Dataloader trash açık koleksiyonda `trash:true` ile çekiyor (`P:collections/dataloader.js:60-80`). Çöpteki doküman olduğu gibi atanıyor; `deletedAt` kontrolü yok.
   - Media access `approvedOrStaff`, çöpteki fotoğraf hâlâ `approved` olduğu için access de engellemiyor.
   - Etkilenen alanlar: guides.body (`GuideBody.tsx` varsayılan upload converter), categories.body, regions.body, pages.body ve projects.story.
   - Düzeltme: frontend upload converter'larında `value?.deletedAt` varsa render etmemek (ya da ortak bir `isLiveMedia`).
   - Lexical internal link ve relationship node'ları da aynı yolla çöpteki dokümanı alır (link 404'e gider).
2. **Sitemap (raw SQL, SIZIYOR).** `src/lib/data/seo.ts:108-117` sorgusu `WHERE m."status"='approved' AND m."seo_filename" IS NOT NULL` ile çalışıyor. Çöpteki onaylı fotoğraf 7 gün sitemap'te kalır ve 404 sayfaya işaret eder. `AND m."deleted_at" IS NULL` eklenmeli.
3. **Arama (raw SQL, kısmi).** `src/lib/search/search.ts:26-56,72-81` içindeki `visible` koşullarında deleted_at yok. Hydrate adımındaki `payload.find` (`:87-100`) çöptekileri eler, bu yüzden sızıntı yok ama sonuç sayısı `limit`'in altında kalır. Her grubun `visible` koşuluna `p."deleted_at" IS NULL` eklenmeli.
4. **Depth ≥ 1 populate edilen relationship ve upload alanları.** `P:fields/hooks/afterRead/relationshipPopulationPromise.js:43-46` çöpteki ilişkiyi **null** yapar (erişim engelli olan ise bare id kalır). Bu, kod için yeni bir durum:
   - **Güvenli:** `isApproved` null kontrol ediyor (`src/lib/data/projects.ts:13`, `src/lib/data/guides.ts:14`) ve projects.gallery/cover bununla süzülüyor (`projects.ts:68-69`).
   - **Güvenli:** `heroSlides` null'ı atlıyor (`src/lib/home/slides.ts:6,15`).
   - **Güvenli:** Hero image null olunca fallback kullanılıyor (`src/app/(frontend)/[locale]/page.tsx:51`).
   - **Güvenli:** Galeri etiketleri (`src/lib/data/gallery.ts:219-221`) ve references join (`projects.ts:91`) null'a karşı korumalı.
   - **Güvenli:** Category cover kontrolü (`[category]/view.tsx:110`, `hero && …`).
   - **[doğrulanmadı]:** siteSettings.defaultOgImage ve seo.ogImage tüketicileri ile `opengraph-image.tsx` dosyaları.
5. **Depth 0 id'ler.** Çöpteki id ilişkide durmaya devam eder (Media.category/project/tags, Projects.region, Guides.relatedCategories). Sonraki `find({id:{in}})` çöptekileri eler.
   - `getPhotoTags` (`gallery.ts:174-185`) çöpteki tag id'lerini döner; etiket satırı eşleşmeyince düşüyor [doğrulanmadı].
   - Drizzle join'inde trash filtresi yok (drizzle paketinde `trash`/`deletedAt` geçmiyor). `References.projects` join'inde `limit:20` çöpteki projeleri de sayar. Join `where`'e `deletedAt exists:false` eklenmeli.
6. **Revalidate.** Çöpe atma ve geri yükleme `afterChange` tetikler, yani `revalidateAfterChange` ilgili tag'leri temizler (`src/hooks/revalidate.ts:19-37`).
   - Media'da `changeIsPublic` (`src/lib/media/publish.ts:26-29`) `deletedAt`'i public kısım sayar; onaylı fotoğrafta revalidate çalışır, pending/hidden'da çalışmaz (zaten gizli).
   - Önceden de var olan açık: Regions ve References `afterChange` hook'ları yalnız kendi tag'ini temizliyor; proje sayfası cache'i (`projects.ts:73`, regions/references tag'i yok) en fazla 1 saat eski kalır.
7. **CDN ve S3.** Çöpe atmada `purgeDeletedFile` ve storage plugin `afterDelete` çalışmaz (`Media.ts:331`). `disablePayloadAccessControl:true` nedeniyle `cdn.kefkenahsap.com/<file>` 7 gün 200 döner. Legacy `media-map.json` redirect'i (`src/proxy.ts:7,63`) de dosyaya gitmeye devam eder. Owner için kabul edilebilir bir pencere ama dokümante edilmeli.
   - Galeri feed edge cache'i `s-maxage=300` (`galeri/feed/route.ts:30`); en fazla 5 dakika gecikme.
   - Gallery cursor id tabanlı keyset (`src/lib/gallery/query.ts:59`), çöple uyumlu.
8. **Jobs.** `queueSeoRename` çöpteki onaylı fotoğraf için yine kuyruğa iş atabilir (`Media.ts:256-265`); handler `findByID` NotFound alıp `Media.NotFound` ile çıkar (`src/jobs/seoRename.ts:29-30`).
   - `tagImage` ve `translateMedia` da aynı şekilde NotFound almalı [doğrulanmadı].
   - `seoRename` "taken" kümesi çöpteki stem'leri görmez (`seoRename.ts:35-36`), ama S3 `anyExists` döngüsü çakışmayı yakalar (`:40`).
9. **publishGate.** Geri yüklemede `req.locale !== 'tr'` ise `findByID` trash'siz çağrılıyor (`Media.ts:210-213`). Restore sırasında doküman hâlâ `deletedAt` taşıdığı için NotFound fırlatabilir [doğrulanmadı] (test case).
10. **Admin.** `EditorHome` `payload.count` ve GaleriView `find` çöpü otomatik dışlar. GaleriClient `/api/media` (`GaleriClient.tsx:143`) da öyle; "Çöp kutusu" sekmesi için `?trash=true&where[deletedAt][exists]=true` gerekecek.
11. **llms.txt ve sitemap.ts.** `src/lib/data/llms.ts` ve `sitemap.ts` içinde raw SQL bulunmadı (grep). `payload.find` kullandıkları için güvenli olmalılar [doğrulanmadı, dosyalar açılmadı]. JSON-LD sayfa verisinden üretiliyor, (4) ile aynı koruma geçerli.
12. **Hard delete yapan mevcut çağrılar.**
    - `scripts/seed/archive-media.ts:82` (media) ve `scripts/quality/fixtures.ts:38`: Local API `delete` çöpü atlayıp kalıcı siler. Bu bilinçli bir davranış, ancak çöpteki kaydı bulamaz.
    - Seed idempotency `seedKey` ile `find` yapıyor; çöpteki kayıt görünmez, yeniden create denemesi `media_seed_key_idx` unique hatası verir (`src/migrations/*:6`) [doğrulanmadı].

## (3) Slug benzersizliği ve çöpteki dokümanlar

- Unique index'ler `*_locales` tablolarında `(slug,_locale)` üzerinde: guides, tags, projects, categories, pages ve regions (`src/migrations/20261014_022343_projects_references_pages.ts:218,244,253`; guides/tags/regions satırları grep çıktısında).
- `deleted_at` parent tabloda olduğu için **partial unique index kurulamaz**. Çöpteki doküman slug'ını 7 gün tutar ve aynı slug ile yeni kayıt DB unique hatası verir.
- `src/hooks/slug.ts` içinde benzersizlik sorgusu yok (grep: `find`/`unique` geçmiyor), yani çakışmayı yalnızca DB yakalıyor.
- Öneri: slug'ı koru (restore temiz çalışsın). Çakışma hatasında Türkçe mesaj göster: "Bu adres çöp kutusundaki '…' kaydında; geri yükleyin ya da kalıcı silin." Wizard ve agent tarafında çöpü de kapsayan bir kontrol (`trash:true`) olmalı.
- Media `seo_filename` unique değil; çakışmayı `seoRename` S3 kontrolü yakalıyor.

## (4) Hard-delete job tasarımı (7 gün)

**Desen.** `purgeExpiredLeads` örneği izlenir (`src/jobs/purgeExpiredLeads.ts:5-37`, `schedule cron`, `payload.config.ts:157` tasks listesi). Yeni task `purgeTrash`, cron `30 3 * * *`. Zaman `DateTimeProvider`'dan alınır. Saf "uygun mu" mantığı `src/lib/trash/` altında tutulur ve sonucu `Result` olarak döner.

**Çağrı şekli:**

```ts
payload.delete({ collection, where: { deletedAt: { less_than: cutoff } }, trash: true, req })
```

- **`trash:true` zorunlu**, aksi hâlde filtre çelişir ve hiçbir şey silinmez (`P:collections/operations/delete.js:58-61`).
- `deletedAt` koşulu zorunlu, aksi hâlde canlı dokümanlar da silinir.
- Local API varsayılanı `overrideAccess:true`.

**Sıralama.** Media'yı **en son** sil. Önce projects, guides, pages, regions, categories, tags ve references silinir, sonra media. Bunun nedenleri:
- `projects_rels.media_id` FK'si `ON DELETE cascade` (`20261014_022343…:195`).
- `media.category_id` (`…:212`) ve `media.project_id` (`…:275`) `set null`.
- Hero `image_id` nullable ve `set null` (`20261014_021522_globals.ts:102,498`). Hard delete başarısız olmaz ama hero sessizce boşalır; bu yüzden çöpe atma anında engellenmeli.
- `_v` tablolarındaki FK'ler de `set null`/`cascade`, yani eski versiyonlardaki fotoğraflar kaybolur.

**Mevcut afterDelete zinciri job'da kendiliğinden çalışır:**
- `revalidateAfterDelete` ve `purgeDeletedFile` (`Media.ts:331`).
- Storage plugin `afterDelete` S3 nesnelerini siler (`plugin-cloud-storage/dist/plugin.js:130`).
- `sendCdnPurge` `afterOperation` olarak toplu silmede bir kez çalışır (`Media.ts:136-157`).
- Job bağlamında `revalidateTag` "outside a request" hatası verip sessizce geçer (`revalidate.ts:14`). Cache temizliği zaten çöpe atma anında yapıldığı için sorun yok.

**Legacy retarget (karar #56 değişikliği).** Bugün haritalar build'e gömülü JSON ve `proxy.ts` (`:7,35,63`) onları statik okuyor. Runtime'da `afterDelete` hook'u bunları güncelleyemez. `scripts/seed/legacy-maps.ts` ve `src/lib/legacy/retarget.ts:14-37` yalnız elle çalışan script. Önerilen mekanizma:
- **Çöpe atma anında** (`beforeChange`, `data.deletedAt`) `seedKey`, tüm dosya stem'leri, `seoFilename` ve TR kategori slug'ı yeni bir **`legacy_tombstones`** koleksiyonuna ya da tablosuna yazılır. Kategori bilgisi hard delete'ten önce alınmalı, çünkü FK onu null yapacak.
- Galeri görsel sayfası miss'te tombstone'a bakar ve 301 ile kategoriye yönlendirir. Çöpteyken ne döneceği owner'a sorulmalı: 302 mi 404 mü.
- Doğrudan `/wp-content/uploads/…` URL'leri için `resolveLegacy`'nin tombstone setini görmesi gerekir. Bunun yolu ayrı bir spike: Node runtime'daki `proxy.ts` içinde cache'li DB okuması mı, yoksa CDN 404 yerine bir route handler'a düşmek mi [doğrulanmadı].
- Redirects plugin koleksiyonu runtime'da hiçbir yerde okunmuyor (src grep'te `collection: 'redirects'` okuyan kod yok), bu iş için kullanılamaz [doğrulanmadı].

**Hero kuralı ve kullanım listesi.**
- Media `beforeChange`'de `data.deletedAt && originalDoc` iken homepage `layout[].hero.image` ya da `mobileImage` bu id ise `APIError` dönülür ("Önce yeni ana sayfa fotoğrafı seçin"). Slides için engel gerekmez, null atlanıyor.
- Kullanım listesi için `mediaRefs` hazır (`src/lib/media/taxonomy.ts:98-114`). Projects, categories, guides, pages, regions, references, homepage ve siteSettings `locale:'all', depth:0` ile taranır.
- `UPLOAD_KEYS` `woodSamples` bloğunu kapsamıyor, ama o bloğun alanı yok (`Guides.ts:13-17`), sorun değil.

**Kapsam.** Content koleksiyonları: media, projects, guides, categories, tags, pages, regions, references ve email-templates. **Dışarıda kalanlar:**
- leads, lead-photos, outgoing-emails: KVKK purge zaten hard delete yapıyor; trash PII saklama süresini uzatırdı.
- users, ai-usage, redirects.

## (5) Riskler

1. Rich-text upload sızıntısı (2.1). Payload trash'in doğrudan sonucu; frontend converter düzeltmesi gerekiyor.
2. Editörün "Kalıcı olarak sil" kutusu ile çöpü atlaması; access ayrımı şart.
3. Raw SQL sitemap ve arama.
4. Job'da `trash:true` ya da `deletedAt` koşulunun unutulması: ya hiçbir şey silinmez ya da canlı içerik silinir.
5. Slug çakışması yüzünden wizard ve agent create işlemlerinin başarısız olması.
6. Hard delete sonrası version geçmişinin fotoğraf kaybetmesi (FK cascade/set null).
7. CDN'in 7 gün boyunca dosyayı sunmaya devam etmesi.
8. Tombstone mekanizmasının ayrı bir spike gerektirmesi.
9. Seed/import script'lerinde `seedKey` unique hatası.
10. Projects, guides gibi koleksiyonlarda restore'un varsayılan olarak draft dönmesi; yayındaki proje geri yüklenince yayından düşer, UI'da açıkça söylenmeli.

## Test case'ler (int testleri gerçek Postgres ile, ext servisler fake)

1. Çöpe atılan media `find`, `findByID` (REST ve Local) ve `count` sonuçlarında görünmez; `trash:true` ile görünür.
2. Çöpteki onaylı media `loadSitemapPhotos` sonucunda yok (`tests/int/sitemap-photos` genişletilir).
3. `searchSite` çöpteki media, guide ve projeyi döndürmez ve `limit` doludur.
4. Guide body'deki upload node'u çöpe atılan media için render edilmez (GuideBody, categories/regions/pages body).
5. Projede gallery'den biri çöpteyse `getProject` onu atlar, cover çöpteyse `gallery[0]` hero olur.
6. Hero image'ı çöpe atma `APIError` ile reddedilir; slide'daki fotoğrafı çöpe atma serbesttir.
7. Editör rolü: `PATCH deletedAt` 200 döner. `DELETE` 403 döner. Admin `DELETE` 200 döner.
8. Restore (`deletedAt:null`) media'da `req.locale='en'` iken publishGate hata vermez.
9. Draft koleksiyonda restore varsayılan `_status:'draft'` olur, `published` seçeneği çalışır.
10. Aynı slug ile yeni kayıt, çöpteki kayıt varken anlaşılır bir Türkçe hata alır.
11. `purgeTrash` job'ı (fake clock): 6 gün 23 saatlik kayıt kalır, 7 gün 1 saatlik silinir, canlı kayıt asla silinmez. Media en son silinir. S3 delete ve CDN purge çağrılır (fake S3 ve Cloudflare).
12. Çöpe atmadan önce kuyruğa girmiş `tagImage`, `translateMedia` ve `seoRename` işleri çöpteki fotoğrafta hatasız `NotFound` ile biter.
13. Tombstone: çöpe atma kategori slug'ını yazar. Hard delete sonrası eski attachment ve upload URL'i 301 ile `/tr/<kategori>` adresine gider (e2e, legacy map testi).
14. References join'i çöpteki projeyi listelemez.
15. Galeri feed cursor'u çöpe atma sonrası tekrar ya da atlama üretmez.
16. Migration up/down temiz çalışır ve `check:generated` yeşil olur.

## Trash issue'ları için kabul kriterleri

- **T1 – Şema:** `trash:true` 9 content koleksiyonunda açık. Migration `deleted_at` ve index'i ekliyor, `_v` tablolarında `version_deleted_at` var. Types ve importmap güncel, CI'daki `check:generated` yeşil.
- **T2 – Access:** delete access trash ve permanent olarak ayrılmış. Editörde "Kalıcı olarak sil" kutusu yok, trash görünümünden kalıcı silme yalnız admin'de. Testler 7.
- **T3 – Public sızıntı kapatma:** sitemap ve arama SQL'inde `deleted_at IS NULL` var. Lexical upload converter çöpteki fotoğrafı atlıyor. Join `where` güncel. Testler 1–5 ve 14–15.
- **T4 – Kullanım uyarısı ve hero kuralı:** çöpe atmadan önce `mediaRefs` tabanlı kullanım listesi gösteriliyor, hero fotoğrafı yerine başkası seçilmeden çöpe atılamıyor. Test 6.
- **T5 – Restore ve slug:** restore UI'da draft/published seçimi açık. Slug çakışmasında Türkçe mesaj ve çöpe link var. Testler 8–10.
- **T6 – `purgeTrash` job:** günlük çalışıyor. `trash:true` ile birlikte `deletedAt < now-7g`. Sıralama media en son. S3 ve CDN temizliği log ve Sentry'de. Test 11–12.
- **T7 – Legacy tombstone:** mekanizma spike'ı yapılmış ve karar #56 değişikliği `docs/legacy/decisions.md`'ye yazılmış. Eski URL 301 ile kategoriye gidiyor. Test 13.
- **T8 – Galeri çöp sekmesi:** liste, toplu geri yükleme ve "N gün sonra silinecek" etiketi var. Editör Payload'ın kendi trash görünümünü görmüyor.

[doğrulanmadı] işaretli maddeler: migration DDL'inin birebir adları, `llms.ts`/`sitemap.ts` içerikleri, og-image tüketicileri, redirects plugin'in runtime'da hiç okunmadığı, Next 16 `proxy.ts` runtime'ı ve publishGate restore davranışı.