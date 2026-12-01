---
version: 1
slug: "src-app-payload-admin-kolay-panel"
primary_target: "src/components/admin/kolay/"
related_targets:
  - "src/components/admin/EditorHome.tsx"
  - "src/components/admin/GaleriClient.tsx"
  - "src/components/admin/galeri.css"
  - "src/components/admin/ai/"
  - "src/app/(payload)/custom.scss"
---

# Surface brief — Kolay Panel (admin, F4)

Mode: **Operate** for every surface in this brief. Planning was done on 2026-11-29 together with the owner; the build machine implements this brief without asking design questions. Anything this brief does not decide follows `operate.md` defaults and the existing world in `DESIGN.md`. Write a deviation into "Recorded adaptations" at the end of this file; do not ask about it.

## Shape brief

**Job / audience.** The owner's father, about 60, middle-school education, Turkish only. He is the person who takes the job photos and knows the work. He uses an Android phone on site and a desktop at the office. He has the **editor** role (decision #67). The owner (admin) uses the same screens plus the full Payload UI.

**Outcome.** He can do any of these without help and without fear of breaking something:
- Add photos, see that the AI is working on them, and approve them.
- Delete photos, one at a time or many, and get them back within 7 days.
- Ask for a guide, a project page or a category text by typing or speaking one sentence, then check the preview and save it as a draft.
- Publish when he is happy. The owner gets an e-mail.

**What he must never meet.** Field names in English, JSON, "slug", "locale", "_status", Lexical toolbars he did not ask for, a red error with no next step, an action that cannot be undone without a warning first, or a spinner with no words.

**States he must always be able to read** (text plus an icon, never colour alone):

| State | Turkish label | Icon (lucide) | Tone |
|---|---|---|---|
| Uploading | "Yükleniyor… 3/12" | `upload` | ink-soft |
| AI working | "Yapay zekâ hazırlıyor" + elapsed minutes | `sparkles` | ink-soft, slow pulse on the icon only (off under reduced motion) |
| Waiting for approval | "Onayınızı bekliyor" | `clock` | pending (amber text on amber wash) |
| Live on the site | "Sitede" | `circle-check` | action green |
| Hidden | "Gizli" | `eye-off` | ink-soft |
| Draft | "Taslak — sitede görünmüyor" | `file-pen` | pending |
| Failed | "Hazırlanamadı — Tekrar dene" (button) | `triangle-alert` | error |
| In the trash | "Çöp kutusunda — 5 gün sonra silinecek" | `trash-2` | ink-soft |

## Direction contract

THESIS: The site's own world, built as a calm work desk. One large question at the top ("Ne yapmak istiyorsunuz?"), big plain cards under it, and every result shown as a picture with a sentence. Nothing in the editor's path looks like a database. It refuses the generic SaaS dashboard: no KPI tiles, no charts, no sidebars of 15 collections, no dark mode, no icon-only buttons.

OWN-WORLD: The public site's tokens, applied inside Payload's shell (`custom.scss` maps them onto Payload theme variables).
- Ground and colour: Warm Paper ground (`#fbfaf7`), Ink text (`#1d1f1c`), Soft Ink secondary text (`#5c5f58`), `line` hairlines (`#e4e1da`), Mist (`#f2f0eb`) for quiet fills and selected rows. Action Green (`#0b7a3e`, hover/pressed `#075c2e`) only on the primary action of each screen, on checkboxes and on the selected-photo ring.
- Status tokens, added for admin only: Pending text `#8a5300` on Pending wash `#fdf3e1` (AA ≥ 4.5:1 checked at build), and the existing Error Red `#b42318` on Error Wash `#fef3f2`.
- Theme: always light. Set `admin.theme: 'light'`. The editor never sees the theme switch.
- Type: Montserrat 600 for headings, buttons, tab labels and card titles. Source Sans 3 for everything read. Base 18px and line-height 1.5 (as in `galeri.css`). Page titles 32px, card titles 22px, help text 17px. All sizes in px, because Payload's root font size is 12–13px.
- Shape: 10px radius on cards, photos, buttons and inputs. Inputs and outline buttons have a 2px border (`theme-elevation-400`, as in `galeri.css`).
- Elevation: flat at rest; the Float shadow only on the bulk-action bar, toasts, bottom sheets and the confirmation card while it waits for an answer.
- Icons: lucide at 1.75 stroke and 24px, always next to a word.

STORY: He opens the panel, sees his name and one big box, and below it "Sizi bekleyenler" telling him exactly what needs him (12 photos to approve, 1 draft ready). He taps a line, does the job on a screen that shows only that job, sees the result as a picture with a sentence, and taps one green button. If he made a mistake, a toast at the bottom says what happened and offers "Geri al" for 10 seconds, and the trash keeps it for 7 days.

FIRST VIEWPORT (editor home, phone 360×740):
1. A greeting line ("Merhaba, {firstName}"; `firstName` comes from the user record, never hardcoded).
2. The assistant box: one 56px-tall input with the placeholder "Ne yapmak istiyorsunuz?", a 56px mic button inside its end edge and a green "Gönder" button. Tapping it opens the assistant screen with the text carried over.
3. Four action cards in a 2×2 grid: Fotoğraf ekle · Yeni proje · Yeni yazı · Talepler (count). Each card is at least 96px tall, with an icon over a Montserrat label and no description line.
4. "Sizi bekleyenler": a hairline list of at most 5 rows. Each row is a sentence and an "Aç" button, for example "12 fotoğraf onayınızı bekliyor · Aç", "«Deck bakımı» yazısı hazır, kontrol edin · Aç", "2 yeni talep · Aç". When nothing is waiting, it shows one line: "Bekleyen bir şey yok." There is no illustration.
- On desktop (≥1024px) the same content sits in a 960px column; the cards become one row of four.

FORM:
- Payload custom views plus `@payloadcms/ui` primitives: `toast` (sonner, already mounted), `Modal`/`ConfirmationModal`, `Drawer`, `Popup`, `Pill`, `Button`, `Dropzone`, `CheckboxInput`, `ReactSelect`. All are restyled to the tokens above; no default Payload look survives in the Kolay screens.
- The one new dependency is `@ai-sdk/react@4.0.142`, exact pin, which matches `ai@7.0.139`; it provides `useChat` for the assistant.
- Explicitly not added: shadcn/ui, Radix, Tailwind in admin, vaul, react-virtuoso, cmdk, a separate `sonner` install. PLAN §3.1 *allows* shadcn in admin views; this brief chooses not to use it, because the installed primitives already cover the need ("installed wins").
- References for the feel: Apple Photos' select mode (tap to select, sticky count bar), Google Photos' trash ("Öğeler 30 gün sonra silinir" → here 7 days), WhatsApp's single text box with a mic.

SIGNATURE: **The confirmation card.** Every action that publishes, approves photos for the public site, or moves something to the trash stops as a card in the assistant (and as the same card in a `ConfirmationModal` outside it). The card shows:
- the server-computed targets as thumbnails or titles;
- where they are used ("Bu fotoğraf 2 yerde kullanılıyor: «Bebek villası» projesi, Ana sayfa");
- a sentence of consequence ("Sitede herkes görecek" / "Çöp kutusuna gider, 7 gün içinde geri alabilirsiniz");
- two equal-size buttons: **Evet, {verb}** (green; red for trash) and **Vazgeç** (outline).

Nothing on the card is model-written text. It is the one place in the admin with weight: Float shadow, a 2px left rule (`border-inline-start`) in the action colour, and a 22px Montserrat title.

FINISH: The build ends with an impeccable critique and audit of each surface at 360px and 1280px, run with the axe check. Afterwards the documenter writes an "Admin (Operate)" section into DESIGN.md from the shipped screens, and the "Recorded adaptations" list below is filled in.

## Surfaces

### 1. Navigation shell (editor only)
- **Phone (<1024px):** a fixed bottom tab bar, 64px tall, with five equal cells, icon over label: **Ana sayfa · Fotoğraflar · (+) Ekle · Asistan · Talepler**.
  - The centre "Ekle" cell is a green filled 56px circle. It opens a bottom `Drawer` with three 64px rows: Fotoğraf ekle · Yeni proje · Yeni yazı.
  - Payload's hamburger menu remains, reachable at the top as "Diğer".
  - The bar respects `env(safe-area-inset-bottom)`.
- **Desktop:** Payload's left nav, reduced for editors to the same five entries plus "Diğer" (a collapsible group holding the remaining collections the editor is allowed to see).
- The admin (owner) keeps the full Payload nav, with Kolay entries added on top.

### 2. Fotoğraflar (replaces both "Galeri" and the Görseller list for editors)
- **Header:** title "Fotoğraflar", a big green "Fotoğraf ekle" button, and a search box (placeholder "Ara: deck, pergola, Bebek…").
- **Filter row:** horizontal scrolling pills, filled Ink when active:
  - Hepsi · Onay bekleyen (n) · Sitede · Gizli · Kategorisiz · Çöp kutusu;
  - then a category select ("Kategori: Hepsi ▾").
  - Filter state lives in the URL (`?durum=`, `?kategori=`, `?q=`).
- **Grid:**
  - 2 columns on phone, 4 on tablet, 6 on desktop. Square thumbnails, 10px radius, and a status strip (icon + short label) under each photo.
  - Pagination: "Daha fazla göster" button (48px), 48 photos per page, no infinite scroll.
- **Select mode:**
  - Entered with a "Seç" button or a long press (500ms). In select mode a tap toggles selection.
  - A 32px check circle sits on each photo's top start corner. Selected photos get a 3px Action Green ring and dim to 85%.
  - "Tümünü seç (48)" selects the visible page only. It never silently selects hidden pages.
- **Bulk bar** (appears at the bottom with a Float shadow, above the tab bar on phones):
  - "{n} fotoğraf seçildi" · **Onayla** · **Kategori** · **Gizle** · **Sil** · "×";
  - on phones, Kategori and Gizle move under a "Diğer ▾" button.
  - "Sil" always opens the confirmation card with the where-used summary. When a photo is the homepage hero, the card blocks it: it says "Bu fotoğraf ana sayfanın büyük fotoğrafı. Önce yerine başka bir fotoğraf seçin." and gives a "Fotoğraf seç" button. Otherwise the card shows "Evet, çöp kutusuna taşı".
- **Single photo:** a tap outside select mode opens a `Drawer` (right side on desktop, bottom sheet on phone) with:
  - the large image;
  - title, alt text and category in plain Turkish ("Başlık", "Görme engelliler için açıklama", "Kategori");
  - the AI status and "Nerede kullanılıyor";
  - buttons: Onayla / Gizle / Sil / İndir / "Tekrar hazırla (yapay zekâ)".
  - There is no Payload edit form unless "Gelişmiş düzenle" is pressed.
- **Upload:**
  - A full-width `Dropzone` on desktop. On phone, the native picker with multiple selection and the camera allowed.
  - Each file becomes a tile at once, with its own progress ring. A top line says "12 fotoğraftan 5'i yüklendi".
  - Failed tiles say "Yüklenemedi — Tekrar dene".
  - After upload, tiles switch to "Yapay zekâ hazırlıyor" and update on their own (polling every 5s while any item is in progress, then stopping). They never stay stuck: after 15 minutes the tile says "Gecikti — Tekrar dene".
- **"Tümünü onayla":** shown on the "Onay bekleyen" filter as a green button "Hepsini onayla ({n})". It opens the confirmation card with a thumbnail strip of all of them.

### 3. Çöp kutusu
- **List:** a hairline list (thumbnail or document icon, title, type: "Fotoğraf", "Proje", "Yazı", …, and "5 gün sonra tamamen silinecek") with a green **Geri al** button per row. Multi-select allows restoring several at once.
- **No "Kalıcı sil" for editors.** Admin only, inside a `ConfirmationModal` that requires typing "SİL".
- **Empty state:** "Çöp kutusu boş. Sildiğiniz şeyler burada 7 gün durur."
- **Undo toast** after any trash action: "3 fotoğraf çöp kutusuna taşındı" + **Geri al** for 10 seconds (sonner via `@payloadcms/ui` `toast`, restyled to Ink on Paper, 48px button).

### 4. Wizards (Yeni yazı · Yeni proje · Kategori metni)
Every wizard follows the same 3-step frame with a step indicator "Adım 1 / 3" in text, not dots:

1. **Anlatın.** One large textarea plus the mic, with an example under it in Soft Ink ("Örnek: «Iroko ile çam deck karşılaştırması, fiyat tablosu ve bakım soruları olsun»").
   - Yeni proje: step 1 starts with photo selection, using the Fotoğraflar grid in select mode filtered to approved photos.
   - Kategori metni: step 1 is the category select plus optional notes.
2. **Birkaç soru** (only when needed). The AI asks at most 3 short questions as plain fields with suggested answers as pills, for example project location, year and wood type. Every field has "Bilmiyorum / boş kalsın". The AI never fills a fact the person did not give. An empty answer renders nothing on the site.
3. **Kontrol edin.** A read-only preview rendered with the public site's styles (typography, tables, photos, FAQ). On it:
   - a "Fotoğraflar" strip showing the photos the AI chose, each with "Değiştir" and "Çıkar";
   - two buttons: **Taslak olarak kaydet** (green) and **Baştan yaz** (outline);
   - "Yayınla" is not on this screen. Publishing happens from the saved draft, behind the confirmation card.

While the AI works (a job, 20–60s), the screen says "Yazı hazırlanıyor… genelde 1 dakika sürer" with a determinate-looking progress line based on elapsed time (it never claims a percentage), and "Bu sırada başka işlere bakabilirsiniz. Hazır olunca «Sizi bekleyenler»de görünür." The phone screen may lock without losing the job.

### 5. Asistan (full agent chat)
- **Layout:** a full-height chat. The input is pinned to the bottom (56px tall, with mic and Gönder). Messages:
  - his messages: right-aligned bubbles on Mist;
  - assistant replies: plain text on Paper, no avatar, no "AI" badge;
  - tool activity: a single Soft Ink line with an icon ("Fotoğraflara bakıyorum…").
- **First screen:** four suggestion pills: "Onay bekleyen fotoğrafları göster" · "Bebek'teki işten proje yap" · "Kategorisiz fotoğrafları düzenle" · "Yeni bir rehber yazısı".
- **Results** come as visual blocks, not text dumps:
  - photo results as a 3-column thumbnail strip with "Hepsini gör" (opens Fotoğraflar with the same filter);
  - drafts as a title card with "Aç".
- **Confirmation cards** as defined in the Signature. After "Evet" the card turns into a one-line receipt: "✓ 8 fotoğraf çöp kutusuna taşındı · Geri al" (the ✓ is a lucide `check` icon). After "Vazgeç" the receipt is "Vazgeçildi".
- **Limits shown in words:** "Bu ayki yapay zekâ bütçesinin %80'i kullanıldı" as a Pending banner. At 100%: "Bu ay için yapay zekâ bütçesi doldu. Fotoğraf yükleme ve elle düzenleme çalışmaya devam eder."
- Conversation history persists per user (last 20 conversations), listed under a "Geçmiş" button.

### 6. Voice input (all prompt boxes)
- A 56px mic button using the browser's Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`, `lang: 'tr-TR'`, interim results on).
- While listening, the button turns into a red-ringed stop button and the label reads "Dinliyorum… bitince dokunun".
- The text goes into the box. It is never auto-sent.
- Hidden when the API is missing. The keyboard's own dictation still works.
- No new dependency and no server cost. Note for the privacy page: in Chrome, speech goes to the browser vendor's service. This is the editor's own voice, not visitor data.

## Copy rules (admin)
- Use the formal "siz". Buttons are verbs: "Onayla", "Çöp kutusuna taşı", "Geri al", "Taslak olarak kaydet". Never use "Submit", "OK" or "İşlem başarılı".
- Every error says what happened and what to do: "Fotoğraf yüklenemedi. İnternet bağlantınızı kontrol edip «Tekrar dene»ye dokunun."
- Say "yapay zekâ", not "AI", in the editor's screens.
- Numbers are digits and dates are relative ("2 saat önce", "5 gün sonra").
- Follow `docs/CONTENT-STYLE-TR.md`, and run the yontu lint on all new copy.

## Constraints
- WCAG 2.2 AA, with targets ≥48px (bulk bar and tab bar ≥56px).
- Focus uses the site's two-tone ring.
- No text is smaller than 16px.
- `prefers-reduced-motion` stops every pulse and slide.
- Logical CSS properties only (RTL later).
- Admin JS is lazy, outside the public 150KB budget, but the Fotoğraflar first load still targets <2s on a mid Android phone over 4G.
- Every destructive or public action is reversible (trash 7 days, draft versions) or behind the confirmation card.
- Claims stay owner-only: wizards never write years, counts, prices or testimonials unless the person typed them.

## Recorded adaptations
- #273: The phone bar mounts in `admin.components.header` (a server component that reads the user's role). It is `position: fixed`, so it sits outside Payload's layout. It stays below Payload's modals and popups (z-index 25) so drawers cover it.
- #273: The bar shows a tab only when its admin view is registered (`admin.components.views` key `fotograflar`, falling back to `galeri`, and `asistan`). Asistan stays hidden until its view lands. "Fotoğraflar" points to Galeri until the Fotoğraflar view replaces it.
- #273: The "Ekle" sheet is a native `<dialog>` styled as a bottom sheet, not Payload's `Drawer`. The `Drawer` only slides in from the side, while `<dialog>` gives a modal focus trap, Escape to close and a backdrop with no extra code. Its rows point to today's routes: Galeri (upload), `projects/create` and `guides/create`. The wizard issues will repoint them.
- #273: The hamburger has no visible "Diğer" label yet. Payload names it "Aç Menü" through `aria-label`, so a visible "Diğer" would break WCAG 2.5.3 (Label in Name). Renaming it takes a translation override of a shared Payload key, which is an open question for the owner.
- #273: While Payload's nav drawer is open, the bar hides, so the drawer's last links and log-out stay reachable.
- #273: Labels stay on one line (≥16px) so the bar stays 64px tall. Four tabs fit at 360px, but five do not: "Fotoğraflar" is about 95px wide and the cells are 72px. The issue that registers the Asistan view must settle this with the owner, either a shorter label, a two-line 72px bar or a different layout.
- #273: Tokens are mapped onto Payload's semantic stops only: `--theme-bg`/`--theme-text`, elevation 0/50/100/150/650/800, success-500 for focus, `--font-body` and `--style-radius-m`. Payload's other grey steps stay as they are. The fonts are declared with `@font-face` in `custom.scss`, because the generated admin layout cannot take `next/font`.
- #273: Payload's 14–15px leftovers (nav group headings, media file names, Galeri inline badges, AI notes) were raised to 16px.
- #273: The desktop left nav keeps its current shape (Galeri link on top, media and categories hidden from editors). Cutting it down to the five entries plus "Diğer" is owned by #293 (editor menu and hidden advanced fields), once the views those entries open have landed.
- #284: The Fotoğraflar view keeps the `/admin/galeri` URL and the `galeri` view key; only the menu, the dashboard tile and the page title say "Fotoğraflar". Pills: Tümü (the issue's word, not "Hepsi") · Onay bekleyen · Sitede · Gizli · Kategorisiz. "Çöp kutusu" comes with the trash issues.
- #284: The category filter ("Kategori: Tümü") is separate from the upload target ("Yeni fotoğrafların kategorisi"), because a new photo always needs a category. Choosing a category in the filter also sets the upload target.
- #284: The search runs when "Ara" is pressed (title and alt text), not on every keystroke. The filter state is not in the URL yet (`?durum=`, `?kategori=`, `?q=`). The first link that needs it (editor home, assistant "Hepsini gör") adds it.
- #284: Cards stay as Galeri cards: inline text edit, the AI check, one green "Onayla" and a Payload `Popup` "Daha fazla" menu (Gizle · Düzenle · İndir · Sırala). "İndir" in the menu is a plain `<a download>`. `PopupList.Button` with `href` would route the attachment through next/link. The square-thumbnail grid, select mode, the bulk bar and the single-photo Drawer belong to the issues after this one. There is no Sil until the delete flow ships.
- #284: "Sırala" opens the ordering list for that photo's whole category, never paged. The order is per category, so the mixed grid has no ↑/↓ buttons.
- #284: "Daha fazla göster" asks for the next 48 photos while excluding the ones already on screen (`id not_in`). It does not use an offset page, which would skip photos after an approve under "Onay bekleyen".
- #285: Select mode starts only from the visible "Seç" button. There is no 500ms long press (issue and PLAN §15: an older user does not discover it). The check circle takes the thumbnail's top start corner, and the status badge moves to the bottom.
- #285: The bulk bar is `position: sticky` at the bottom of the content column, not fixed to the viewport, so it never covers Payload's desktop nav. On phones it sits above the tab bar. There is no Sil in the bar until the delete flow ships (#286). A category move opens an inline "Taşınacak kategori" select above the bar.
- #285: The button is labeled "Tümünü onayla (N)", karar 77's wording, not "Hepsini onayla". It shows on "Onay bekleyen" and counts every page of the current view, not only the loaded one. N counts only photos with Turkish alt text and a finished AI suggestion (`aiSuggestion`, which tagImage writes last). The confirmation card lists the others with the reason each is left out. A photo whose text was typed by hand is still approved from its own card or by selecting it.
- #285: The server takes at most 50 photos per request (karar 89). Larger selections and "Tümünü onayla" are sent in chunks of 50, and the reports are merged into one result line.
- #286: "Sil" is a red-outline button right after the green "Onayla" on every card (decision 91: primary Onayla, secondary Sil), at least 8px away, and it stays out of "Daha fazla". In the bulk bar "Sil" stays visible on phones too; only Kategori and Gizle move under "Diğer".
- #286: The Sil card is a native modal `<dialog>` in the confirmation-card look, not Payload's `ConfirmationModal`, which cannot disable its confirm button while a hero photo has no replacement picked. The wording follows the issue: "Fotoğraf çöp kutusuna gider. 7 gün içinde geri alabilirsiniz." and "Evet, çöpe at" (the brief says "Evet, çöp kutusuna taşı"). The confirm button is red.
- #286: For a homepage hero photo the card shows a picker of the newest 48 approved photos. "Evet, çöpe at" stays disabled until one is picked, then the hero is swapped (`replace-hero`, which publishes only the hero) and the photo goes to the trash. If the homepage has a pending draft, the server's warning shows inside the card and nothing changes. When a bulk selection holds two or more hero photos, they are left out with a note and each one is swapped from its own card.
- #286: "Çöp kutusu" is a Fotoğraflar pill and holds photos only. Other content's trash comes with #282/#283. Each card shows "N gün sonra silinecek" (or "Bugün silinecek") and a green "Geri yükle". The issue says "Geri yükle" for restoring and "Geri al" for the toast's undo; the brief used "Geri al" for both. Select mode restores several photos at once. "Kalıcı sil" appears only for the admin, per card, after typing "SİL".
- #286: The undo toast says "N fotoğraf çöp kutusuna taşındı" and offers "Geri al" (48px) for 30 seconds, or until it is closed. Payload's default is 4 seconds.
- #286: An editor who opens Payload's own media trash list (`/admin/collections/media/trash`) is redirected to `/admin/galeri?durum=cop`. `?durum=cop` is the only filter value the URL carries for now. (#289 moved this into the route guard below, which also covers the read-only `/trash/:id` page.)
- #288: Uploads run three at a time and keep the Galeri upload list, not a tile per file with its own progress ring (the tile grid belongs to the later Fotoğraflar issues). One native `<progress>` shows the batch by file count, with "Yükleniyor… 3/12" from the state table. "12 fotoğraftan 5'i yüklendi" needs a different suffix for each number, so the line counts as "3/12". A failed file shows "Yüklenemedi: …" and its own "Tekrar dene". A closed screen cannot keep the files, so only their names come back: "Sayfa kapandığında şu fotoğrafların yüklenmesi bitmemişti: … Listede görmüyorsanız yeniden seçin." (a request already sent may still have finished). The names are written at each step, not from an effect, so an upload that finishes after the editor left the screen still clears its name.
- #289: The single-photo panel is the native `<dialog>` from the Sil card (#286), styled as a bottom sheet on phones and a 520px side sheet from the inline end on desktop (≥1024px). It is not Payload's `Drawer`, which only slides in from the side. The slide-in is off under reduced motion.
- #289: The panel holds the fields the issue lists: Başlık, Tarif (alt, "fotoğrafta ne görünüyor?", with the hint "Görme engelliler ve Google için"), Açıklama (caption), Kategori, Proje, Etiketler (checkbox chips under their axis) and Durum (Onay bekliyor · Sitede · Gizli), plus the other languages' state and "Diğer dillere yeniden çevir" (#203), which moved off the card into the panel. "Kaydet ve onayla" stays next to "Kaydet" while the photo is not live, because a refused "Onayla" opens this panel to fix the tarif. "Nerede kullanılıyor", İndir, Sil and "Tekrar hazırla" stay on the card and are not repeated in the panel.
- #289: Tapping a thumbnail, or "Düzenle" in "Daha fazla", opens the panel. Only the admin sees "Gelişmiş düzenle", a link to Payload's form.
- #289: The editor's Görseller block is a Next route, `src/app/(payload)/admin/collections/media/[[...rest]]/page.tsx`. It takes precedence over the generated `admin/[[...segments]]` page. Every media URL (list, document, create, versions, trash) sends the editor to `/admin/galeri` (trash URLs to `?durum=cop`). The admin gets Payload's page unchanged. It is not built with `admin.hidden`, CSS or a slot inside Payload's views: the photo pickers in the project and guide forms render the same list and edit components in drawers, through server functions, never through this URL. The nav-link CSS in `GaleriNavLink` stays, so the editor does not see a link that only bounces.
- #291: The editor home follows the owner's 2026-11-29 decision on the issue: a greeting, then big cards with counts (Fotoğraf ekle · Onay bekleyenler (N) · Yeni talepler (N) · Hazırlanamayanlar (N)). It has no "Sizi bekleyenler" list; the counts on the cards carry what waits. The assistant box stays out until the `asistan` view lands (#310).
- #291: A later card shows once its screen registers an `admin.components.views` key, with no feature flag: `yeni-yazi` (Yeni yazı), `yeni-proje` (Fotoğraflardan proje), `kategori-metni` (Kategori metni), `hazirlananlar` (Hazırlananlar), `cop-kutusu` (Çöp kutusu). Yeni yazı does not open `guides/create`: that is the Payload form, not the wizard. Payload's own media trash view does not count, because the editor does not see it (kp-photos-delete).
- #291: Hazırlanamayanlar has no pill of its own. Its card opens Fotoğraflar on `?durum=onay-bekleyen`, where those photos show "Hazırlanamadı — Tekrar dene". Its count uses the badge's own rule (`aiStalled`), so the two always match.
- #291: Fotoğraflar reads `?durum=` (tumu · onay-bekleyen · sitede · gizli · kategorisiz) for its opening pill. An unknown value falls back to decision 91. `?kategori=` and `?q=` wait for the first link that needs them.
- #291: Cards are white on Paper with a hairline, at least 96px tall (120px from 1024px), with the icon top-start and the count top-end. The count is on the pending wash when it is above 0 and on Mist at 0. Labels are 20px on phones and 22px from 1024px. "Hazırlanamayanlar" carries a soft hyphen ("Hazırlana-mayanlar"), because Chrome has no Turkish hyphenation dictionary and the word is wider than a phone card.
- #291: The budget line reads "Bu ayki yapay zekâ bütçesinden kullanılan: %N". This wording avoids the suffix after a number ("%80'i", "%50'si"). The admin always sees it, in Soft Ink on Mist. The editor sees it from 80%, on the pending wash. At 100% it shows the brief's sentence. With no monthly limit there is no line.
- #292: The Çöp kutusu screen is the `cop-kutusu` view (`/admin/cop-kutusu`), so the editor home shows its card (#291 rule). It is one hairline list (the Sırala row) of every content collection's trash: photo thumbnail or a `file-text` icon, the title, the Turkish type and "N gün sonra silinecek". Type pills (Tümü · Fotoğraf · Proje · …) show only the types that have something in the trash. A 48px check box starts each row; "Seçilenleri geri yükle (N)" restores the picked rows. The button says "Geri yükle", as in #286.
- #292: Restore uses each collection's own path: drafts collections the #283 seam (back to the pre-trash state), photos the Fotoğraflar bulk call in chunks of 50, tags and references Payload's `PATCH ?trash=true`. One result line counts what came back and lists what did not, with the reason.
- #292: "Kalıcı sil" per row and "Çöpü boşalt" render for the admin only, each behind the "SİL" card of #286. "Çöpü boşalt" runs the purge job's path (media last, one document per transaction, delete hooks) over the whole trash. An editor who opens any other collection's Payload trash list is redirected here through its `beforeList` slot (photos go to `/admin/galeri?durum=cop` through the #289 route guard).
- #293: The desktop left nav for editors is decision 67's list, not "five entries plus Diğer": Ana sayfa · Fotoğraflar · Projeler · Yazılar · Talepler · Giden E-postalar · Site Bilgileri, with "Kategoriler (metin)" once the `kategori-metni` view lands (#302). No "Diğer" group is built (the owner's comment on #293 settles the list). The cut is server-side (`admin.components.Nav` wraps Payload's nav with the editor's entities only); media, categories and email templates stay routable for Fotoğraflar, the template picker and the upload/relationship drawers. The phone drawer is the same nav.
- #293: "Ana sayfa" (the dashboard) is an editor-only link. The admin's nav already lists the site's "Ana Sayfa" global, and two entries with the same name would mean two different things.
- #293: Advanced fields are hidden from editors with `admin.condition`, not moved into a "Gelişmiş" section: project slug, area and unit, duration, reference and map pin; guide slug, author box and SEO tab; category slug and SEO tab. A slug shows itself to an editor whenever its value fails validation, because Payload skips validation for a hidden field.
- #296: "Hazırlananlar" is its own view (`hazirlananlar`, `/admin/hazirlananlar`), so its home card appears through #291's rule, with no count: the screen carries the state. It lists the editor's own last 30 wizard runs (the admin sees everyone's) in three groups (Hazır · Hazırlanıyor · Hazırlanamadı), each a hairline row (topic, relative time, the Turkish error for a failed run). The group heading names the state; there is no coloured side stripe.
- #296: A row returns to its wizard on that run (`yeni-yazi?run=<id>`) once the wizard screen registers `yeni-yazi` (#297). Until then only a ready run links, to its guide draft in the Payload form (which has the live preview); running and failed rows are not links. The screen does not refresh itself; reloading shows a finished run.
- #297: Yeni yazı is its own view (`yeni-yazi`, `/admin/yeni-yazi`), so the home card and the Ekle sheet row point to it through the view rule. The step frame is "Adım 1 / 3 · Anlatın" (topic and notes, each with the mic), "Adım 2 / 3 · Fotoğraflar" (optional, the newest 48 approved photos as tick tiles) and "Adım 3 / 3 · Kontrol edin". `wizardGuide` (#295) has no questions output, so there is no "Birkaç soru" step; the photo choice takes its place. "Hazırlanıyor" sits between steps 2 and 3, with no number of its own.
- #297: The preview is rendered in the wizard from the draft's Lexical JSON, using the site's own `GuideBody` and the shared converters, plus plain admin CSS for the reading rhythm (the admin has no Tailwind). It is not an iframe of the Guides live preview: the public guide page reads published guides only (`getGuide`), so a fresh AI draft would 404 there.
- #297: The photo approval shows the cover and each body photo as a tick tile ("Kapak fotoğrafı", "Yazının içinde"). Unticking one takes it out of the preview at once; "Taslağı kaydet" writes the same removal into the draft. There is no "Değiştir" (swap). A different photo is chosen with "Formda aç".
- #297: The claim warnings (TL/₺ amounts, years the input never gave) are one Pending note above the photos. The run's cost line shows to the admin always, and to the editor from 80% of the month's budget.
- #297: The editor's "Yayınla: TR" on the edit screens (all five drafts collections) opens the confirmation card first: `ConfirmationModal` with the `kp-confirm` class, the document title in the sentence, and "Evet, yayınla" / "Vazgeç". The admin keeps Payload's publish button, with no card.
- #301: Fotoğraflardan proje is its own view (`yeni-proje`, `/admin/yeni-proje`); the home card, the Ekle sheet's "Yeni proje" and Hazırlananlar rows point to it through the view rule. The usual way in is Fotoğraflar select mode: a full-width green "Bu fotoğraflardan proje" link above the bulk row (1–24 photos, not on Çöp kutusu) opens it with `?foto=`. From the home card it shows the newest 48 photos (approved and pending) as tick tiles.
- #301: Steps follow the owner's decision: "Adım 1 / 3 · Anlatın" (photos and the narration, with the mic), "Hazırlanıyor", "Adım 2 / 3 · Birkaç soru", "Adım 3 / 3 · Kontrol edin". Step 2 holds one card per künye field with no source: the job's questions ("İl “İstanbul” olarak yazılsın mı?") and the missing fields ("Hangi ilçede?"). Each card has the field's input, "Evet, «…»" when there is a suggestion, and "Bilmiyorum / atla". Doing nothing leaves the field empty. With no questions the screen opens on step 3.
- #301: Step 3 shows the künye as editable rows with the source line under each ("Anlatımda: «Beykoz'da»", "Sizin cevabınız" or "Boş — sitede görünmez"), the photos as a list with Kapak (radio), Projede (checkbox) and ↑/↓ (no drag), the tag choices with "+ Yeni etiket" (#300's card), and the preview drawn in the wizard with the site's `Picture`, `projectFacts` and rich text converters (not the Projects live preview iframe, which reads published projects only). Pending photos get one Pending note with "Bunları onayla (N)", which uses the Fotoğraflar bulk approve and lists any refusal with its reason. "Taslağı kaydet" never approves a photo on its own.
- #302: Kategori metni is the first wizard screen (`kategori-metni`, `/admin/kategori-metni`). Its steps are "Adım 1 / 3" Anlatın (category select + optional notes), "Adım 2 / 3" Hazırlanıyor (the background run, `?run=<id>`, polled every 4s, a growing line with no number) and "Adım 3 / 3" Kontrol edin (preview + "Taslağı kaydet" / "Baştan yaz"). There is no "Birkaç soru" step: a category text needs no facts from the person, and the model writes none. The issue's word "Taslağı kaydet" replaces the brief's "Taslak olarak kaydet".
- #302: The run keeps the text (`ai-runs.output`) until "Taslağı kaydet". Only then does it become a Turkish draft of the category, so "Baştan yaz" or a closed page leaves the category untouched. After saving, the screen says "Taslak kaydedildi — sitede görünmüyor" and links to the edit screen, where the editor publishes (karar 91). When the category already has text, a pending-tone note says that the site keeps showing the old text until he publishes.
- #302: The screen uses #297's wizard styles (`wizard.css`, one wizard style system): step line, labels, 56px fields and buttons, the progress line, Pending notes, and the preview's reading rhythm (category name as the preview's h1, the short description as its excerpt, FAQ as `details` rows like the guide preview). A TL amount or a year the input never gave is listed in a pending note above the preview (`claimFlags`). It is a warning; the text is not blocked.
- #302: There is no mic on the notes box yet. Voice input (§6) is its own piece of work for every prompt box. There is no photo strip either, because a category text places no photos. The notes stay in `localStorage` (try/catch) until the draft is saved, so "Baştan yaz" and "Baştan başla" reopen with the same notes.
- #302: The menu entry "Kategoriler (metin)" sits under "Fotoğraflar" in the `beforeNavLinks` component, for editors and the admin. Editors still do not see the categories list itself.
- #310: The assistant box sits between the greeting and the cards, as a labelled text box ("Ne yapmak istiyorsunuz?" is the label; the placeholder is an example), the mic and a green "Gönder". The chat opens in place on the first message; there is no `asistan` view, so the tab bar still has no Asistan tab (PLAN Açık noktalar 22). The chat code (`@ai-sdk/react`) is imported only on that first "Gönder".
- #310: The confirmation card in the chat follows the Signature: the server's targets (64px thumbnail + title for photos, where they are used, category/page warnings, "Yeniden sitede görünecek" for a restore), one consequence line, "Evet, {verb}" (red with a trash icon for trash, green otherwise) and "Vazgeç". After "Evet" it becomes a one-line receipt; after "Vazgeç", "Vazgeçildi". There is no "Geri al" on the receipt.
- #310: The card counts its 10 minutes from when it arrived on the page, not from the server's clock (a phone clock can be off). Then, or when "Evet" is refused (expired, changed, already done, a broken rule), the card turns passive (no shadow, paper ground) with "Tekrar sor", which sends the same request again and gets a new card. "Vazgeç" changes nothing on the server; the card simply expires.
- #310: Model text is plain text (no Markdown). The only links in the chat are a draft tool's own "Önizle" / "Formda aç" admin paths. The mic joins one frame after hydration; rendered during hydration, its support check re-rendered the home while a card link was being tapped.
