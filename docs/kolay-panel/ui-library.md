# Admin UI bileşenleri: karar kaydı (#274)

Karar 83'ün uygulama kaydı. Seçim planlamada yapıldı; bu belge seçimi yeniden açmaz. Yalnızca `[doğrulanmadı]` işaretli üç davranışı prototiple doğrular ve reddedilen seçeneklerin gerekçesini tek yerde toplar.

## Karar

- Admin `@payloadcms/ui` 3.90.2 primitive'lerini kullanır: `toast`, `Modal` / `ConfirmationModal`, `Drawer`, `Popup`, `Pill`, `Button`, `Dropzone`, `BulkUpload`, `DraggableSortable`, `ReactSelect`. Stil düz CSS'tir (`src/app/(payload)/custom.scss`, `src/components/admin/*.css`).
- `toast` her zaman `@payloadcms/ui`'den import edilir. Payload bunu `sonner` 1.7.4'ten (`bun.lock`) aynen re-export ediyor ve `<Toaster>`'ı admin kökünde zaten mount ediyor (`@payloadcms/ui/dist/providers/ToastContainer/index.js`).
- Tek yeni paket adayı `@ai-sdk/react@4.0.142`. Exact pin, `ai@7.0.139` ile eşleşen sürüm. Sahip onaylı; Faz 6'da (agent sohbeti, `useChat`) kurulur, bu issue'da kurulmadı.
- `docs/PLAN.md` §3.1'deki UI satırı buna göre güncellendi: shadcn izni kalktı, Tailwind yalnızca public sitede.

## Reddedilen seçenekler

Gerekçeler `docs/kolay-panel/spikes/stack.md` §3'ten gelir.

| Seçenek | Neden eklenmiyor |
|---|---|
| shadcn/ui + Radix (`radix-ui`, `@radix-ui/react-dialog`) | Kurulu değil. shadcn Tailwind ister, admin'de Tailwind yok (`src/app/(payload)/layout.tsx` yalnızca `@payloadcms/next/css` ve `custom.scss` yüklüyor). Tailwind preflight'ın Payload admin stillerini bozma riski var [doğrulanmadı]. Aynı iş `Modal`/`Drawer`/`Popup` ile yapılıyor. |
| Admin'de Tailwind | Yukarıdakiyle aynı: preflight riski [doğrulanmadı], ikinci bir stil sistemi. |
| Ayrı `sonner` | Zaten Payload üzerinden geliyor (1.7.4). npm'deki 2.x ile major farkı var; iki kopya iki ayrı `<Toaster>` demek. |
| `vaul` | Son değişiklik 2024-12; bakımsız. Payload `Drawer` var. |
| `react-virtuoso` | ~568 görsel için gerek yok; sayfalama (`src/lib/media/galeri`) yetiyor. |
| `cmdk` | Komut kutusu agent sohbetidir (karar 79), komut paleti değil. |

## Prototip ve bulgular

Prototip yerel olarak `beforeDashboard` bileşeninin (`EditorHome`) içine geçici bir istemci bileşeni olarak takıldı, ekran görüntüleri alındı, sonra geri alındı. Config ve import map değişmedi; repoya yalnızca bu belge ve görüntüler girer. Ortam: Chromium, 1280×900, `bun dev`, birkaç görselli yerel test veritabanı (`kefken_wt_274`).

Prototipin özü:

```tsx
'use client'
import { Button, ConfirmationModal, DeleteMany, SelectionProvider, toast, useConfig, useModal } from '@payloadcms/ui'

const { openModal } = useModal()
<Button onClick={() => openModal('ui-proto-confirm')}>Fotoğrafı çöpe at</Button>
<ConfirmationModal
  modalSlug="ui-proto-confirm"
  heading="Fotoğraf çöpe atılsın mı?"
  body="Fotoğraf çöp kutusuna gider. 7 gün içinde geri alabilirsiniz."
  confirmLabel="Evet, çöpe at"
  cancelLabel="Vazgeç"
  onConfirm={() => toast('Fotoğraf çöp kutusuna gitti.', { duration: 15_000, action: { label: 'Geri al', onClick: undo } })}
/>
// Liste dışı toplu silme:
<SelectionProvider docs={ids.map((id) => ({ id }))} totalDocs={ids.length}>
  <DeleteMany collection={getEntityConfig({ collectionSlug: 'media' })} />
</SelectionProvider>
```

### 1. `ConfirmationModal`: çalışıyor

Başlık, gövde ve iki buton tamamen bizim Türkçe metnimizle geliyor. Gövde `ReactNode`, yani kp-photos-delete'in `whereUsed` listesi buraya girebilir.

![Onay penceresi](ui-library/1-confirmation-modal.png)

### 2. Uzun süreli, eylem butonlu `toast`: çalışıyor

- Payload genel süreyi `admin.toast.duration ?? 4000` ms olarak veriyor. Sonner'da çağrı başına `duration` bu varsayılanı eziyor, bu yüzden config'e dokunmak gerekmiyor.
- `duration: 15_000`: bildirim 11. saniyede hâlâ görünüyordu (ekrandaki sayaç “11 sn”). Fare bildirimin üstünde değildi; sonner hover'da ve sekme gizliyken sayacı durdurur, bu yüzden test bunu dışarıda tuttu.
- `action: { label: 'Geri al', onClick }`: tıklama çalıştı, `onClick` ekrandaki durumu değiştirdi.
- `duration: Infinity`: bildirim 20 saniye sonra hâlâ duruyordu; yalnızca kapatma (×) ile gidiyor. Payload `closeButton: true` veriyor.

![11. saniyede Geri al bildirimi](ui-library/2-toast-11s.png)
![Geri al tıklandı](ui-library/3-geri-al-clicked.png)
![Kapatılana kadar duran bildirim, 20. saniye](ui-library/3b-infinity-20s.png)

**kp-photos-delete'in yapması gereken CSS işi.** Payload toast'ları `unstyled: true` ile basıyor ve eylem butonu için sınıf tanımlamıyor. Ölçülenler şöyle:

- “Geri al” butonu 50×46 px ve metin iki satıra kırılıyor. 48 px hedefini tutmuyor.
- Kapatma (×) butonu 20×20 px.

Eylem butonu `[data-sonner-toast] [data-button]` seçicisiyle, kapatma butonu `.payload-toast-close-button` ile en az 48 px'e büyütülmeli. Bu CSS `custom.scss`'e girer, yeni paket gerekmez.

**Üst üste binme.** Payload `expand: false` kullanıyor. İkinci bir toast geldiğinde önceki arkaya katlanıyor ve üstteki toast, alttakinin “Geri al” butonuna gelen tıklamayı yutuyor (prototipte gözlendi). kp-photos-delete “Geri al” toast'u görünürken başka toast açmamalı ya da öncekini `toast.dismiss(id)` ile kapatmalı.

### 3. `DeleteMany` / `EditMany` liste dışında: render oluyor, ama kullanılmayacak

- Liste görünümü dışında, `SelectionProvider` ile sarıldığında render oluyorlar. `ListQuery` bağlamı yoksa varsayılan `{}` kullanılıyor, hata yok. Bir kayıt seçilince “Sil” ve “Düzenle” butonları çıktı; “Sil” Payload'ın kendi onay penceresini açtı (“Silmeyi onayla / 1 Görsel silmek üzeresiniz”). Onaylanmadı, silme isteği gönderilmedi. `EditMany`'nin yalnızca butonu görüldü; drawer'ı açılmadı [doğrulanmadı]. Karar bunlara bağlı değil.
- Seçim yokken (`SelectAllStatus.None`) hiçbir şey göstermiyorlar.

![Liste dışında DeleteMany penceresi](ui-library/5-deletemany-modal.png)

Neden kullanılmayacak (kaynak: `@payloadcms/ui/dist/elements/DeleteMany/index.js`):

- **Metin bizim değil.** Pencere Payload'ın i18n metnini kullanıyor. “7 gün içinde geri alabilirsiniz” cümlesi ve `whereUsed` listesi buraya girmiyor.
- **Kalıcı silme kutusu.** Koleksiyonda `trash` açıkken ve kullanıcının silme yetkisi varken pencere “kalıcı olarak sil” onay kutusu gösteriyor. Bu, editörün kalıcı silme görmemesi kuralıyla (karar 86) çelişir.
- **Tüm koleksiyonu silme riski.** “Tümünü seç” (`AllAvailable`) durumunda `ids` boş gidiyor ve filtre URL'den (`where`) okunuyor. Özel bir görünümde URL'de `where` yoksa `DeleteMany_v4` filtreyi `id not_equals ''` yapıyor ve `limit: 0` ile istek bütün koleksiyonu hedefliyor (aynı dosya, `if (all)` dalı).
- **Gezinti yan etkisi.** Silmeden sonra `router.replace(...)` ile URL'ye `page` sorgusu yazıyor.
- **Asıl bileşen dışarı açık değil.** `DeleteMany_v4` / `EditMany_v4` (seçimi prop olarak alan sürümler) `@payloadcms/ui` client export'larında yok.
- **Çöp yok.** Media'da bugün `trash` kapalı. Bu yüzden `DeleteMany` bugün kalıcı siler (kp-media-trash gelene kadar).

**Sonuç:** kp-photos-delete ve kp-photos-bulk silme akışını `ConfirmationModal` + kendi endpoint'i (açık ID listesiyle) ile kurar; `DeleteMany`/`EditMany` kullanılmaz.
