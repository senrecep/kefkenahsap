SPIKE sonuçları (UI deps, agent stack, CI). Repo'da `node_modules` kurulu değil (`ls node_modules` hata verdi). Paket kaynakları bu yüzden bun cache'ten okundu: `~/.bun/install/cache/<pkg>@<ver>@@@1/`. Sürümler `bun.lock` ve `package.json` pinleriyle aynı (@payloadcms/ui 3.90.2, ai 7.0.139, @openrouter/ai-sdk-provider 3.1.0).

**(1) @payloadcms/ui 3.90.2 exports.** Kaynak: `@payloadcms/ui@3.90.2/dist/exports/client/index.d.ts`, `.` export'u buraya gidiyor (package.json exports).
- **Toast:** `toast` sonner'dan aynen re-export ediliyor (`import { toast } from 'sonner'; export { toast }`, satır 133-134). `<Toaster>` admin'de zaten mount ediliyor: `providers/Root/index.js:28,120` ToastContainer'ı render ediyor, `providers/ToastContainer/index.js:5,23` `Toaster`'ı. Toast ikonları satır 229-232'de.
- **Modal / drawer:** `Modal`, `useModal` (90). `ConfirmationModal` (26). `FullscreenModal` (68). `Drawer`, `DrawerToggler`, `formatDrawerSlug` (64), `useDrawerSlug` (65). `useDocumentDrawer` (54). `useListDrawer` (76). `DrawerContentContainer` (41). `ItemsDrawer` (148). Altta `@faceless-ui/modal` 3.0.0 var.
- **Popup / menu:** `Popup` (99), `PopupList` (97-98), `Tooltip` (132).
- **Selection / bulk:** `SelectionProvider`, `useSelection` (261). `SelectAll` (274). `ListSelection` (78). `DeleteMany` (51), `EditMany` (66), `PublishMany` (102). Bunların liste görünümü bağlamı (ListQuery/Selection) dışında çalışıp çalışmadığına bakılmadı [doğrulanmadı].
- **Pill:** `Pill` (96), `PillSelector` + `SelectablePill` (46), `ErrorPill` (67).
- **Buttons:** `Button` (44). `SaveButton`, `SaveDraftButton`, `PublishButton`, `UnpublishButton` (103-106). `PreviewButton` (141).
- **Upload / dropzone:** `Dropzone` (53). `Upload` (136). `UploadField`, `UploadInput` (183). `BulkUploadDrawer`, `BulkUploadProvider`, `useBulkUpload` (40). `useUploadHandlers` (262), `useUploadControls` (247). `Thumbnail` (131), `FileDetails` (139).
- **Diğer:** `Card` (47). `Collapsible` (48). `Banner` (43). `Gutter` (71). `LoadingOverlay` (86), `Spinner` (87), `ShimmerEffect` (115). `SearchFilter` (137). `ReactSelect` / `Select` (112-113). `DraggableSortable` + `useDraggableSortable` (60-62). `CheckboxInput` (152), `TextInput` (176), `TextareaInput` (180). `useConfig` (242), `useAuth` (235), `useServerFunctions` (233), `useWindowInfo` (266), `useTranslation` (265).
- **@payloadcms/ui'nin kendi bağımlılıkları** (`@payloadcms/ui@3.90.2/package.json:118-136`): `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0, `@dnd-kit/utilities` 3.2.2, `@faceless-ui/modal` 3.0.0, `react-select` 5.9.0, `react-datepicker` 7.6.0, `react-image-crop` 10.1.8, `sonner` ^1.7.2. `bun.lock:2048` sonner'ı 1.7.4'e çözüyor.
- **Repo'daki kullanım:** admin bileşenleri şu an yalnızca hook'ları ve `CheckboxInput`'u kullanıyor (`src/components/admin/GaleriClient.tsx:3`, `OutgoingEmail.tsx:3`). `toast`, `Modal` ve `Drawer` hiç kullanılmıyor.

**(2) Agent stack.**
- **@ai-sdk/react latest:** 4.0.189. Peer dependency yalnızca `react ^18 || ~19.0.1 || ~19.1.2 || ^19.2.1` (react 19.2.6 uyuyor). Bağımlılık olarak `ai` 7.0.184'ü tam pinliyor, bu yüzden kurulu `ai` 7.0.139 ile ikinci bir kopya oluşur.
- **ai 7.0.139 ile eşleşen sürüm:** `@ai-sdk/react@4.0.142`. Bağımlılıkları: `ai 7.0.139`, `swr ^2.4.1`, `throttleit 2.1.0`, `@ai-sdk/mcp 2.0.74`, `@ai-sdk/provider 4.0.27`, `@ai-sdk/provider-utils 5.0.59`. Karşılaştırma: 4.0.141 → ai 7.0.138, 4.0.143 → ai 7.0.140.
- **src/ai'nin bugünkü kullanımı:** `generateObject` ve `streamText` kullanılmıyor. Tek yol `generateText` + `Output.object({ schema })` (`src/ai/run.ts:1,74,78`). Provider tarafı: `createOpenRouter` (`src/ai/models.ts:1,33`), `usage: { include: true }` (`models.ts:38`).
- **Agent için ai 7.0.139'da hazır olanlar:** `streamText(tools, toolChoice, stopWhen, toolApproval, ...)` (`ai@7.0.139/dist/index.d.ts:3762`). Export satırı 10912'de `tool`, `stepCountIs`, `ToolApprovalRequest/Response` ve `ToolLoopAgent` var. `ToolApprovalConfiguration` (3381) her tool için ayrı onay tanımlamaya izin veriyor. UI tarafında `addToolApprovalResponse` (6141) var. Bu, "Evet" onay kartı modeline doğrudan uyuyor.
- **OpenRouter tool calling:** 3.1.0 `tools` ve `tool_choice` gönderiyor (`@openrouter/ai-sdk-provider@3.1.0/dist/index.js:4348`). Peer dependency `ai ^7.0.0`. Zincirdeki modellerin (sonnet-5.5, gemini-3.8-flash) tool calling'i OpenRouter üzerinden gerçekten desteklediği test edilmedi [doğrulanmadı].

**(3) Önerilen UI stack (kural: kurulu olan kazanır).**
- **Temel:** @payloadcms/ui primitive'leri (`toast`, `Modal`/`ConfirmationModal`, `Drawer`, `Popup`, `Pill`/`PillSelector`, `Button`, `Dropzone`, `BulkUpload`, `DraggableSortable`, `ReactSelect`) ve mevcut düz CSS deseni (`galeri.css`, `src/app/(payload)/custom.scss`).
- **shadcn/ui + Radix eklenmesin.** PLAN.md:36 izin veriyor ama kurulu değil. Admin'de Tailwind de yok: `src/app/(payload)/layout.tsx:4,10` yalnızca `@payloadcms/next/css` ve `custom.scss` yüklüyor. shadcn Tailwind ister; Tailwind preflight'ın Payload admin stillerini bozma riski var [doğrulanmadı].
- **Eklenmesi gereken tek yeni paket:** `@ai-sdk/react@4.0.142`, exact pin (agent chat için `useChat`). Paket canlı: time.modified 2026-11-27. Not: `@ai-sdk/mcp` ve `swr` de transitive olarak gelir.
- **Eklenmesin:**
  - `sonner`: zaten @payloadcms/ui üzerinden geliyor, `toast`'ı `@payloadcms/ui`'den import edin. Ayrıca npm latest 2.0.8 ve 1.7.4 ile major sürüm farkı var.
  - `vaul`: son değişiklik 2024-12-14, bakımsız. Yerine Payload `Drawer` kullanılsın.
  - `react-virtuoso`: 4.18.24, canlı (2026-11-20) ama yaklaşık 568 görsel için gerekçesi yok. Mevcut sayfalama (`MEDIA_LIMIT`, `src/lib/media/galeri`) yeterli.
  - Diğerleri: `radix-ui` 1.8.1 (2026-10-14), `@radix-ui/react-dialog` 1.3.1 (2026-10-14), `cmdk` 1.1.1 (2025-08-27). Hiçbiri gerekmiyor.

**(4) CI** (`.github/workflows/ci.yml`).
- **Tetikleyiciler:** `pull_request` ve `push`, ikisi de `branches: [main]` (satır 5-9). `paths` veya `paths-ignore` filtresi yok.
- **PR'da:** `test` (44) ve `e2e` (109) her değişiklikte çalışır, docs-only değişiklik dahil.
- **main'e push'ta:** yalnızca `deploy` çalışır (189), koşulu `github.event_name == 'push' && vars.PRODUCTION_DEPLOY_APPROVED == 'true'`. `gh variable list` bu değişkenin `true` olduğunu gösteriyor. Docker build + Dokploy `compose.deploy` çağrısı yapılıyor (199-229), concurrency grubu `deploy-production`, cancel yok.
- **Sonuç:** docs-only bir merge de production'a yeniden build ve deploy tetikler. Son 3 push run'ı success.
- **lighthouse.yml:** yalnızca `schedule` ve `workflow_dispatch` ile çalışıyor (5-8).

**(5) Sub-issue bağlantısı.** Epic'ler GitHub'ın native sub-issues API'sini kullanıyor.
- #7'nin sub-issue'ları: 55 56 57 58 59 60 61 62 171 172 185 187 192 209 229 230 233 239 254 256.
- #2'nin sub-issue'ları: 17 18 19 20 21.
- "Kolay Panel" epic'i aynı şekilde `POST repos/.../issues/<epic>/sub_issues` (`sub_issue_id`) ile bağlanmalı. Bu adım burada çalıştırılmadı.

**(6) Sahibe e-posta bildirimi.**
- **Mevcut altyapı:** `resendAdapter` (`src/payload.config.ts:32,83-90`, from `bildirim@kefkenahsap.com`, test ortamında ve anahtar yokken kapalı). Desen `src/collections/Leads.ts:14-33`: afterChange hook'unda `req.payload.sendEmail` çağrılıyor, alıcı `LEADS_NOTIFY_EMAIL` env'inden geliyor. `RESEND_API_KEY` yoksa e-posta atlanıyor, hata loglanıyor ve kayıt kaybedilmiyor.
- **Ortak şablon:** `src/lib/email/layout.ts` (`emailShell`, `button`, `esc`).
- **Yayın bildirimi:** bu desen doğrudan yeniden kullanılabilir. Bir Payload afterChange hook'u `_status` draft'tan published'a geçtiğinde e-posta atar.
- **Bütçe %80 uyarısı:** henüz hiçbir mekanizma yok. `src/ai/budget.ts:14-18` yalnızca bütçe dolunca `AI.BudgetExceeded` ile durduruyor, `src/ai/usage.ts:34` `usedPct` hesaplıyor. Eşik uyarısı ve ayda bir kez gönderme kontrolü yeni iş olarak yazılmalı.
- **Bütçe varsayılanı:** `src/globals/AiSettings.ts:21` `monthlyBudgetUsd` için defaultValue 10. Sahibin kararı $25, bu yüzden admin ayarından veya kodda güncellenmesi gerekiyor.