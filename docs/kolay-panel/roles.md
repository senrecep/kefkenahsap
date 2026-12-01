# Roller ve yetki matrisi (Kolay Panel)

İki rol var: `admin` (sahip) ve `editor` (baba, karar 86). Rol `users.role` alanında; yalnızca admin değiştirir (`src/collections/Users.ts`). Erişim fonksiyonları `src/access/index.ts`'te.

Matris `tests/int/roles-matrix.int.spec.ts` ile gerçek Postgres'te sabitlenir. Testteki "today" satırları bugünkü açığı belgeler; tablodaki issue birleşince o satırın beklentisi hedefe çevrilir ve bu doküman güncellenir.

## Matris

Tablo erişim katmanını (Payload access) anlatır, menüde görünüp görünmemeyi değil: ör. Etiketler bugün editör menüsünde gizli, satır içi oluşturma #300 ile gelir.

| İş | Hedef (karar 86) | Bugün | Hedefe çeviren |
|---|---|---|---|
| Türkçe içeriği yayınla | editör + admin | editör + admin | — (karar 72) |
| Diğer dilleri yayınla | yalnızca admin | yalnızca admin | — (#265: `src/access/publish.ts` editörün TR dışı ve tüm dilleri yayınını, sürümü yayında olarak geri yüklemesini 403 ile reddeder (“taslak olarak geri yükle” açık); editör “Tüm dilleri yayınla”yı ve başka dil sekmesinde yayın butonunu görmez) |
| Çöpe at | editör + admin | fotoğraf, etiket ve referansta editör + admin (#277, #281, #282); kategori, proje, yazı, sayfa ve bölgede editör `POST /api/<koleksiyon>/:id/trash` ile (karar 92), Payload'ın Sil'i yalnızca admin'de (karar 93) | — |
| Çöpten geri yükle | editör + admin | fotoğraf, etiket ve referansta editör + admin (#277, #281, #282); kategori, proje, yazı, sayfa ve bölgede editör `POST /api/<koleksiyon>/:id/restore` ile (karar 92: kayıt çöp öncesi hâline döner, #283); Payload'ın Geri yükle düğmesi doküman ekranında editörden gizli (karar 93, `staffUpdatesUntrashed`); çöp listesindeki toplu “Geri yükle” editörde görünür ama isteğini `adminRestoresOnly` reddeder | #292 (editörün Çöp kutusu ekranı) |
| Kalıcı sil | yalnızca admin | tüm içerik koleksiyonlarında yalnızca admin (#277, #281, #282; `tests/int/media-trash.int.spec.ts`, `tests/int/taxonomy-trash.int.spec.ts`, `tests/int/content-trash.int.spec.ts`) | — |
| Ana sayfa fotoğrafını değiştir (karar 70) | editör + admin | editör + admin: yalnızca `POST /api/media/:id/replace-hero` (#278); yalnızca `image`/`mobileImage` yayınlanır, bekleyen ana sayfa taslağı varsa durur. Ana sayfanın kendisini editör yayınlayamaz (#265) | — (`tests/int/media-where-used.int.spec.ts`) |
| Çöpü boşalt | yalnızca admin | çöp kutusu yok | #292 (Çöp kutusu ekranı; buton yalnızca admin'de) |
| Etiket oluştur | editör + admin | editör + admin | — |
| Kategori metni | editör + admin | editör + admin | — |
| Site Bilgileri | editör + admin; teknik alanlar (koordinat, posta kodu, GA kimliği…) yalnızca admin | aynı | — |
| AI ayarları, AI kullanımı | yalnızca admin | yalnızca admin | — |
| Kullanıcılar | yalnızca admin; editör yalnızca kendi hesabını görür, rolünü değiştiremez | aynı | — |

E-posta şablonlarının çöp kutusu: karar 91 kendi içinde çelişiyor; karar 69'un "Kesin" notu geçerli, e-posta şablonları çöp kutusu dışında kalır (`docs/PLAN.md` §13 madde 18). Sahip aksini isterse #281/#282'ye eklenir.

"Ayarlar" (karar 86) burada AI ayarları ve Site Bilgileri'ndeki admin'e ait teknik alanlar olarak okunur; Site Bilgileri'nin kendisi PLAN §4 ve karar 67 gereği editör menüsündedir.

## Babanın hesabı

Rolün `editor` olması prod verisidir; sahip admin panelinden değiştirir ve kişisel veri içermeyen sorgu çıktısını PR'a ekler:

```sql
SELECT role, count(*) FROM users GROUP BY role ORDER BY role;
```

Beklenen: bir `admin` (sahip), bir `editor` (baba).
