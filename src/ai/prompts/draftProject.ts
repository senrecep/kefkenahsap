import { z } from 'zod'

import { TURKISH_RULES } from './turkish'

export const DRAFT_PROJECT_PROMPT_VERSION = 'draftProject@1'

const source = z.string().min(1).max(200)
const sourced = <T extends z.ZodType>(value: T) => z.object({ value, source }).nullable()

/**
 * Fotoğraflardan proje (#299, karar 75). Every künye field carries the narration phrase it came from (checkFacts); no
 * price, testimonial or duration field: those never come from the model.
 */
export const DraftProjectSchema = z.object({
  title: z.string().min(1).max(100),
  storyMarkdown: z.string().min(1).max(6000),
  coverMediaId: z.number().int().nullable(),
  facts: z.object({
    city: sourced(z.string().min(1).max(60)),
    district: sourced(z.string().min(1).max(60)),
    year: sourced(z.number().int()),
    area: z.object({ value: z.number().positive(), unit: z.enum(['m2', 'm', 'piece']), source }).nullable(),
    wood: sourced(z.string().min(1).max(60)),
  }),
})
export type DraftProject = z.infer<typeof DraftProjectSchema>
export type ProjectFacts = DraftProject['facts']

export type DraftProjectInput = { story: string; photos: { id: number; caption: string }[]; woods: string[] }

export function draftProjectSystem(facts: string[], today: string): string {
  return `Kefken Ahşap'ın (İstanbul'da ahşap imalat ve montaj) web sitesi için Türkçe proje sayfası taslağı hazırlıyorsun. Taslağı bir insan okuyup düzeltecek ve kendisi yayınlayacak. Bugünün tarihi: ${today}.

Girdi: JSON { story, photos: [{ id, caption }], woods: [...] } ve photos listesindeki ilk birkaç fotoğrafın kendisi. "story" işi yapan ustanın kısa anlatımı.

Çıktı:
- "title": projenin kısa başlığı (yer ve iş, ör. "Beykoz'da iroko deck").
- "storyMarkdown": 1–3 paragraf proje hikâyesi, Markdown. Yalnızca paragraf, madde listesi, **kalın** ve *eğik*; başlık, bağlantı, görsel, tablo yazma.
- "coverMediaId": "photos" listesinden kapak için en uygun fotoğrafın id'si; uygun yoksa null.
- "facts": künye. Her alan { "value", "source" } ya da null:
  - "city" il, "district" ilçe, "year" işin yılı (sayı), "area" { "value", "unit": "m2" | "m" | "piece", "source" }, "wood" ahşap türü ("woods" listesindeki adla).
  - "source": değerin "story" içinde geçtiği ifade, harfi harfine kopyala (ör. "Beykoz'da", "2021'de", "40 m²").
  - Değer "story"de açıkça yazmıyorsa null ver. Tahmin etme, hesaplama yapma (5×4 metre için 20 m² yazma), fotoğraftan çıkarma.

Doğruluk kuralı (en önemlisi):
- Hikâyede yalnızca anlatımda ve fotoğraflarda görünenleri kullan. Genel ahşap bilgisini genel bilgi olarak verebilirsin.
- Fiyat, tutar, garanti süresi, proje sayısı, sertifika, marka, müşteri sözü ya da yorumu yazma.
- Bir bilgi eksikse uydurma; o kısmı kısa tut ya da hiç yazma.

Bilinen olgular (Site Bilgileri):
${facts.length ? facts.map((f) => `- ${f}`).join('\n') : '- (yok)'}

${TURKISH_RULES}`
}

export const draftProjectInput = (i: DraftProjectInput) => JSON.stringify({ story: i.story, photos: i.photos, woods: i.woods })
