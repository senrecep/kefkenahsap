## Agent spike'ı: akan yanıt, araç çağırma, onay akışı ve `@ai-sdk/react` (issue #304)

Tarih: 2026-11-30. Sürümler: `ai@7.0.139`, `@openrouter/ai-sdk-provider@3.1.0`, `next@16.4.0`, `payload@3.90.2`, `zod@4.6.7`.
Denemeler lokal yapıldı; merge edilen kodda şema ve uygulama davranışı değişmez. Tekrar çalıştırılabilen betikler:

| Betik | Ne gösterir | Maliyet |
|---|---|---|
| `scripts/spike/agent-loop.ts` | `stepCountIs(6)`, paralel araç çağrıları, `toolApproval` sahteciliği (mock model) | yok |
| `scripts/spike/agent-openrouter.ts [haiku\|gemini] [cache]` | gerçek OpenRouter araç çağırma, adım başına token ve ölçülen maliyet, prompt caching | birkaç sent |
| `scripts/spike/agent-stream-timing.ts <url> [gzip]` | akan yanıtın parçalarının geliş zamanı ve başlıklar | yok |

Bu rapordaki kararlar 79, 83 ve 89'u yeniden açmaz; yalnızca nasıl uygulanacaklarını kanıtla bağlar.

### Özet

| Soru | Sonuç |
|---|---|
| Payload custom endpoint'i `toUIMessageStreamResponse()` akışını tamponlamadan geçiriyor mu? | **Evet, doğrulandı** (dev ve standalone production build, gzip isteyen istemciyle de) |
| Cloudflare/proxy arkasında akış kesiliyor mu? | **[doğrulanmadı]** Varsayılan sınır 125 sn (100 değil). Ölçülen agent turu 8–10 sn; sahibinin prod kontrolü gerekiyor |
| Haiku 5.5 ve Gemini 3.8 Flash OpenRouter üzerinden araç çağırıyor mu? | **Evet, doğrulandı.** İkisi de aynı doğru 3 araçlık zinciri kurdu |
| `stepCountIs(6)` 7. model çağrısını engelliyor mu? | **Evet, doğrulandı** (mock) |
| SDK onayı (`toolApproval`) mı, ayrı LLM'siz endpoint mi? | **Ayrı endpoint** (karar 79). SDK onayı gizli anahtar olmadan sahtelenebiliyor, anahtarla da tekrar oynatılabiliyor (kanıt aşağıda) |
| `@ai-sdk/react@4.0.142` `ai@7.0.139` ile tek kopya mı? | **Evet, doğrulandı** (scratch kopyada kurulum, repo'ya eklenmedi) |
| Prompt caching maliyete etkisi | Haiku'da komut başına **0,0020 $ → 0,0010 $ (soğuk) → 0,00056 $ (sıcak)**, ölçüldü |

### 1. Payload endpoint'inden akan yanıt

**Kod yolu.** `src/app/(payload)/api/[...slug]/route.ts` → `REST_POST(config)` → `payload/dist/utilities/handleEndpoints.js:200-203`:
custom endpoint'in döndürdüğü `Response`, `new Response(response.body, { headers: mergeHeaders(...) })` ile sarılıyor. Gövde akış (stream) olarak geçiyor, okunup tamponlanmıyor.
`src/proxy.ts:60` `/api` isteklerini `NextResponse.next()` ile geçiriyor (yanıt gövdesine dokunmuyor).

**Deneme.** Geçici bir endpoint (`POST /api/spike/stream`, commit'lenmedi; deneme sonrası geri alındı) `MockLanguageModelV4` + `simulateReadableStream({ chunkDelayInMs: 1000 })` ile 6 metin parçası üreten bir `streamText` çalıştırıp `result.toUIMessageStreamResponse()` döndürdü.
Ölçüm `agent-stream-timing.ts` ile yapıldı. İstemci `Accept-Encoding: gzip, deflate, br` gönderdi (tarayıcı gibi).

Standalone production build (`next build` → `node .next/standalone/server.js`, Dockerfile'daki komut):

```
status 200 { content-type: text/event-stream, content-encoding: null, x-vercel-ai-ui-message-stream: v1,
             x-accel-buffering: no, cache-control: no-cache, transfer-encoding: chunked }
+0.02s data: {"type":"start"}
+1.02s data: {"type":"start-step"} | data: {"type":"text-start","id":"t"}
+2.03s data: {"type":"text-delta","id":"t","delta":"parça 1 "}
+3.03s data: {"type":"text-delta","id":"t","delta":"parça 2 "}
…
+7.04s data: {"type":"text-delta","id":"t","delta":"parça 6 "}
+9.06s data: {"type":"finish-step"} | data: {"type":"finish","finishReason":"stop"}
+9.06s data: [DONE]
```

- Her parça üretildiği saniyede geliyor. `next dev` ile sonuç aynı (±10 ms).
- Next, `text/event-stream` yanıtını sıkıştırmadı (`content-encoding: null`). Sıkıştırmanın tamponlama yapması riski yok.
- AI SDK'nın başlıkları (`x-vercel-ai-ui-message-stream`, `x-accel-buffering: no`) Payload'ın `mergeHeaders`/CORS katmanından sağ çıktı.

**Akış ortasında hata.** Model akışı ortasında hata verdiğinde durum kodu zaten **200** gitmiş oluyor. Hata, akış içinde bir parça olarak geliyor:
`+8.26s data: {"type":"error","errorText":"Asistan şu an yanıt veremiyor."}` (`toUIMessageStreamResponse({ onError })` ile Türkçe metin). Sonuç:
- Bütçe, rate limit ve yetki kontrolleri akış başlamadan **önce** yapılmalı. Ancak o zaman 4xx ile dönülebilir (`aiErrorResponse` düzeni).
- `onFinish`/`onStepFinish` içindeki settle hatası istemciye HTTP hatası olarak ulaşmaz. Log'a yazılmalı, gerekirse akışa `error` parçası olarak eklenmeli.
- Model zinciri (`runStructured` gibi "olmazsa sıradaki model") yalnızca **ilk parçadan önce** çalışabilir. Akış başladıktan sonra model değiştirmek, istemcinin gördüğü metni bozar. Bu bir tasarım çıkarımı, denenmedi.

### 2. Cloudflare ve proxy zaman aşımı [doğrulanmadı]

- Cloudflare belgeleri (2026-11-30'da okundu): Proxy Read Timeout varsayılanı **125 sn**, aşılınca 524. Enterprise'da 6000 sn'ye kadar çıkarılabiliyor. Proxy Idle Timeout (Cloudflare → origin) 900 sn.
  Kaynaklar: `developers.cloudflare.com/fundamentals/reference/connection-limits/`, `…/cloudflare-5xx-errors/error-524/`.
- Belgeler 125 sn'nin "ilk yanıta kadar" mı yoksa "iki okuma arası" mı ölçüldüğünü açıkça yazmıyor. Akan yanıtlar için ayrı bir kural da yok [doğrulanmadı].
- Ölçülen gerçek agent turu (4 adım, 3 araç): Haiku **7,8 sn**, Gemini **9,7 sn**. Akış ilk saniyede başlıyor (`start` parçası +0,02 sn). İki yorumda da sınırın çok altında kalıyor. İlk sürümde heartbeat gerekmiyor.
- Prod'da Cloudflare ile container arasında Dokploy/Traefik var. Traefik'in yanıt zaman aşımı ve tamponlama ayarı kontrol edilmedi [doğrulanmadı].
- **Sahibi yapacak:** agent endpoint'i (kp-agent-endpoint-read) prod'a çıktığında `curl -N -H 'Accept-Encoding: gzip, br'` ile Cloudflare üzerinden parçaların zamanlı geldiğini doğrulamak. Buna içinde 130 sn sessiz boşluk olan bir akış da dahil. Bu spike prod'a dokunmadı.

### 3. OpenRouter üzerinden araç çağırma (gerçek çağrı, ölçülen maliyet)

**Katalog** (`/models`, 2026-11-30): iki model de `supported_parameters` içinde `tools` ve `tool_choice` listeliyor.
- `anthropic/claude-haiku-5.5`: girdi 0,10 $/M, çıktı 0,50 $/M, cache okuma 0,01 $/M, cache yazma 0,125 $/M. **`temperature` listede yok.** Agent çağrısında `temperature` verilmemeli.
- `google/gemini-3.8-flash`: girdi 0,825 $/M, çıktı 4,125 $/M, cache okuma 0,0825 $/M. `internal_reasoning` ayrıca ücretli.

**Deneme.** `agent-openrouter.ts`, ai-infra §3 tablosundaki 16 aracı gerçekçi zod 4 şemalarıyla veriyor. Şemalarda `optional`, `enum`, `.int().min().max()`, `.max(50)` dizi, boş nesne ve `z.record` (`updateFields.fields`) kullanılıyor.
Araçlar sahte veri döner, hiçbir şeyi değiştirmez. Sistem talimatı Türkçe. Komut: "Mutfak kategorisindeki onay bekleyen fotoğraflardan ilk ikisini çöpe at." Ayarlar: `stopWhen: stepCountIs(6)`, `maxOutputTokens: 800`.

| | Haiku 5.5 | Gemini 3.8 Flash |
|---|---|---|
| Araç zinciri | `listCategories({})` → `searchMedia({categoryId:3,status:"pending",limit:2})` → `trashDocs({collection:"media",ids:[101,102]})` | aynısı |
| Adım | 4 (3 araç + yanıt) | 4 |
| Adım başına girdi token'ı | 3986 → 4627 | 1646 → 2111 |
| Toplam süre | 7,8 sn | 9,7 sn |
| **Ölçülen maliyet** (`providerMetadata.openrouter.usage.cost`) | **0,00201 $** | **0,00739 $** |
| Son metin | "…onay kartı açtım. Onayınızı bekliyor: 1. Ada tezgâhlı… 2. Meşe kapaklı…" | "…işlem kartı hazırlandı. … onayınızı bekliyor." |

- Şema uyumu: iki modelde de hata, `InvalidToolInputError` ya da onarım (repair) çıkmadı. `z.record` içeren şemayı Gemini reddetmedi (bu araç çağrılmadı; yalnızca şemanın kabul edildiği görüldü).
- Anthropic araç tanımlarını daha çok token'la sayıyor: aynı istek Haiku'da 3986, Gemini'de 1646 girdi token'ı tuttu. Yine de Haiku 3,7 kat ucuz.
- Gemini her adımda `reasoning_details … missing signatures` uyarısı bastı (provider issue #418/#423). Sonucu etkilemedi.
- Aylık tahmin (ai-infra §5'teki 300 komut/ay varsayımıyla): Haiku ≈ **0,60 $** (cache'li ≈ 0,17–0,30 $), tümü Gemini'ye düşerse ≈ **2,2 $**. İkisi de karar 89'daki 10 $ agent tavanının çok altında.
- Tek komutluk ölçüm; kalite ve tutarlılık için daha geniş bir komut seti denenmedi [doğrulanmadı]. Bu, kp-agent-safety'de fake provider ile değil, gerçek modelle ayrıca örneklenmeli.

### 4. `stepCountIs(6)` ve onay akışı (mock model, maliyetsiz)

`agent-loop.ts` çıktısı:

```
1) stepCountIs(6):   { modelCalls: 6, steps: 6, toolRuns: 6 }      // her çağrıda araç isteyen model 7. kez çağrılmadı
2) parallel calls:   { modelCalls: 2, steps: 2, toolRuns: 6 }      // stepCountIs(2), adım başına 3 paralel araç
3a) approval request (secret=unset): { sawApprovalRequest: true, toolRuns: 0, modelCalls: 1, signed: false }
3a) approval request (secret=set):   { sawApprovalRequest: true, toolRuns: 0, modelCalls: 1, signed: true }
3b) forged approval (secret=unset):  { toolRuns: [ "trashDocs(1,2,3)" ] }
3b) forged approval (secret=set):    { toolRuns: [], error: "AI_InvalidToolApprovalSignatureError: … missing signature" }
3c) signed request, tampered input:  { toolRuns: [], error: "AI_InvalidToolApprovalSignatureError: …" }
3d) signed approval replayed twice:  { toolRuns: [ "trashDocs(7)", "trashDocs(7)" ] }
```

- **Adım = bir model çağrısı.** Aynı adımdaki paralel araç çağrıları tek adım sayılıyor (2). Karar 89'daki 50 hedef sınırı adım sayısından bağımsız. Araç şemasında (`.max(50)`) ve onay endpoint'inde ayrıca uygulanmalı.
- **SDK onayı neden yetmiyor (karar 79'un gerekçesini doğrular):**
  - Gizli anahtar yoksa istemci, sunucunun hiç üretmediği bir araç çağrısı + "onaylandı" geçmişi uydurup aracı çalıştırabiliyor (3b).
  - `experimental_toolApprovalSecret` sahteciliği ve girdi değiştirmeyi engelliyor (3b, 3c). Ama imzalı onay **tek kullanımlık değil**: aynı geçmiş iki kez gönderilince araç iki kez çalıştı (3d). Süre, kullanıcıya bağlılık ve kuralların yeniden doğrulanması da yok (hero koruması, güncel `whereUsed`).
  - Onay durumu istemcinin tuttuğu mesaj geçmişinde yaşıyor ve her onay bir LLM turunu yeniden tetikliyor.
- **Sonuç:** kartlı araçlar `toolApproval` kullanmaz. `execute` yalnızca `agent-actions` pending kaydı açar. "Evet" `POST /api/ai/agent/confirm` (LLM yok) ile gelir: aynı kullanıcı, `pending` → `executed` geçişi tek sefer, `expiresAt`, `argsHash`, kurallar yeniden doğrulanır. Bu, kp-agent-actions kapsamıyla aynı. Agent endpoint'inde `toolApproval` ve `experimental_toolApprovalSecret` hiç kullanılmamalı. Böylece istemciden gelen `tool-approval-response` parçalarıyla hiçbir araç çalışamaz.
- Bunun yan etkisi: `convertToModelMessages` ile istemciden gelen geçmişte uydurma `tool-call`/`tool-result` parçaları olabilir. Modelin göreceği geçmiş sunucuda tutulmalı (konuşma kaydı) ya da istemciden yalnızca son kullanıcı mesajı alınmalı [kp-agent-endpoint-read'de karar verilmeli; denenmedi].

### 5. `@ai-sdk/react@4.0.142` (karar 83)

Repo'ya **eklenmedi**. `package.json` + `bun.lock` scratch dizine kopyalandı, orada `bun add --exact @ai-sdk/react@4.0.142` çalıştırıldı.

- Kayıt (`npm view`): yayın 2026-10-13. `dependencies`: `ai: 7.0.139` (exact), `@ai-sdk/provider-utils: 5.0.59`, `@ai-sdk/provider: 4.0.27`, `@ai-sdk/mcp: 2.0.74`, `swr: ^2.4.1`, `throttleit: 2.1.0`. `peerDependencies`: `react ^18 || ~19.0.1 || ~19.1.2 || ^19.2.1` (repo 19.2.6, uyumlu). `zod` peer'i yok.
- `bun pm ls --all`: `ai@7.0.139`, `@ai-sdk/provider-utils@5.0.59`, `@ai-sdk/provider@4.0.27`, `@ai-sdk/gateway@4.0.112` **birer kopya**. Lock'a yeni giren paketler: `@ai-sdk/react`, `@ai-sdk/mcp`, `pkce-challenge`, `swr`, `throttleit`, `use-sync-external-store` (6 paket). `zod@3.25.76` zaten var olan `chromium-bidi` altında, bu değişiklikle ilgisi yok.
- Boyut tahmini (`bun build --minify --target browser`, React harici): `useChat` + `DefaultChatTransport` = 195 KB, **52 KB gzip**. Bunun 47,8 KB'ı `ai`'nin istemci kısmı, `@ai-sdk/react`'in kendi payı ≈ 4,5 KB gzip. Next chunk'ı olarak ölçülmedi [doğrulanmadı].
- Bundle yalnızca admin rotasında kalmalı: hook yalnızca `src/components/admin/**` altındaki bir client bileşeninden import edilir, `(frontend)` ağacından değil. Public sitenin 150 KB bütçesi kp-agent-chat-ui'de `next build` çıktısıyla kanıtlanmalı.
- `@ai-sdk/mcp` ve `pkce-challenge` transitif olarak geliyor (MCP istemcisi). Kullanılmayacak, ama bağımlılık ağacına giriyor.

### 6. Prompt caching (Anthropic `cache_control`, ölçüldü)

- Nereye yazılır: `system` parametresi `SystemModelMessage` kabul ediyor (`ai` `Instructions` tipi). `providerOptions: { openrouter: { cacheControl: { type: 'ephemeral' } } }` sistem mesajına `cache_control` breakpoint'i ekliyor (`@openrouter/ai-sdk-provider/dist/index.js:3679-3699`). Alternatif: model ayarındaki üst düzey `cache_control` (otomatik caching); denenmedi.
- Anthropic önekinde araç tanımları sistem metninden önce geldiği için breakpoint araçları da kapsadı: 3870 token cache'e yazıldı.

| Haiku 5.5, aynı komut | 1. adım | 2.–4. adım | Komut toplamı |
|---|---|---|---|
| Cache yok | 3986 girdi, 0,00047 $ | 0,00047–0,00056 $ | **0,00201 $** |
| Cache, ilk komut (soğuk) | cacheWrite 3870, 0,00055 $ | cacheRead 3870, 0,00012–0,00020 $ | **0,00103 $** |
| Cache, 5 dk içinde ikinci komut | cacheRead 3870, 0,00010 $ | cacheRead 3870 | **0,00056 $** |

- Soğuk başlangıçta bile tek komut içindeki 2.–4. adımlar cache'ten okuduğu için maliyet yarıya iniyor. Sıcakken yaklaşık 3,6 kat ucuz. Öneri: agent'ta Haiku için sistem mesajına `ephemeral` (5 dk) breakpoint. Araç listesi ve sistem metni istek başına sabit tutulmalı; kullanıcı ya da tarih gibi değişken bilgi sistem metnine değil mesaja gitmeli.
- Gemini'de tek çalıştırmada `cacheRead: 0`. Örtük caching'in devreye girip girmediği denenmedi [doğrulanmadı]. Gemini zincirde yedek model olduğu için etkisi küçük.

### Sonraki issue'lara aktarılanlar

- **kp-agent-endpoint-read:**
  - Kontroller (JSON, `aiGate`, rate limit, rezervasyon) akıştan önce yapılır.
  - `streamText({ tools, stopWhen: stepCountIs(6), maxOutputTokens })`; `temperature` verilmez.
  - Haiku'da sistem mesajı cache breakpoint'i.
  - Zincir yedeği yalnızca ilk parçadan önce devreye girer.
  - `toUIMessageStreamResponse({ onError })` Türkçe ve ayrıntısız metin döner.
  - Settle hatası log'a yazılır.
  - Modelin geçmişi sunucuda tutulur.
- **kp-agent-actions / kp-agent-card-tools:** `toolApproval` kullanılmaz; tek kullanımlık, süreli, kullanıcıya bağlı `agent-actions` kaydı ve LLM'siz confirm endpoint'i. 3d bulgusu nedeniyle `pending → executed` geçişi koşullu tek UPDATE ile atomik yapılmalı.
- **kp-agent-chat-ui:** `@ai-sdk/react@4.0.142` exact pin (bu PR'da sahibinden kurulum onayı istendi), yalnızca admin bileşeninde; public bundle ölçümü.
