import { z } from 'zod'

import { cleanCategoryMarkdown } from '@/ai/wizard/category'
import { TURKISH_RULES } from './turkish'

export const DRAFT_CATEGORY_PROMPT_VERSION = 'draftCategory@1'

export const BODY_WORDS = { min: 300, max: 600 } as const

/** Words in Markdown: tokens with a letter or digit, so "##", "-", "1." and "**" count for nothing. */
export const wordCount = (md: string) => md.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t)).length

const filled = (max: number) => z.string().trim().min(1).max(max)

/** Kategori metni (#302, karar 78, karar 24). No price, year or claim field: those never come from the model (karar 34). */
export const DraftCategorySchema = z.object({
  shortDesc: filled(600),
  bodyMarkdown: z
    .string()
    .max(12000)
    .refine((md) => {
      // Counted on what the category keeps (#302): the job drops table rows, images and link URLs before saving.
      const n = wordCount(cleanCategoryMarkdown(md))
      return n >= BODY_WORDS.min && n <= BODY_WORDS.max
    }, `Gövde ${BODY_WORDS.min}–${BODY_WORDS.max} kelime olmalı.`),
  faq: z.array(z.object({ q: filled(200), a: filled(1200) })).min(1).max(8),
})
export type DraftCategory = z.infer<typeof DraftCategorySchema>

export type DraftCategoryInput = { name: string; notes: string[]; photos: string[] }

/** `today` comes from the caller's DateTimeProvider (YYYY-MM-DD). */
export function draftCategorySystem(facts: string[], today: string): string {
  return `Kefken Ahşap'ın (İstanbul'da ahşap imalat ve montaj) web sitesindeki bir hizmet kategorisi sayfası için Türkçe metin taslağı hazırlıyorsun. Taslağı bir insan okuyup düzeltecek ve kendisi yayınlayacak. Bugünün tarihi: ${today}.

Girdi JSON: { name, notes: [...], photos: [fotoğraf açıklamaları] }. "name" kategorinin adıdır.

Çıktı:
- "shortDesc": sayfanın başındaki kısa giriş; okurun sorusuna doğrudan cevap veren 1–3 cümle.
- "bodyMarkdown": kategori açıklaması, Markdown, ${BODY_WORDS.min}–${BODY_WORDS.max} kelime. Ara başlıklar yalnızca "##" ve "###" (başlık "#" yok). Paragraf, madde listesi, numaralı liste, **kalın** ve *eğik* kullanabilirsin. Tablo, görsel, bağlantı, alıntı, kod ve HTML yazma.
- "faq": okurun soracağı 3–6 soru ve kısa cevapları ("q", "a").

Doğruluk kuralı (en önemlisi):
- Yalnızca notlarda, fotoğraf açıklamalarında ve aşağıdaki bilinen olgularda yazan olguları kullan. Genel ahşap bilgisini genel bilgi olarak verebilirsin.
- Fiyat, tutar, fiyat aralığı, yıl, garanti süresi, proje sayısı, sertifika, marka, müşteri sözü yazma; bunlar girdide yoksa hiç yazma. Fiyat soran bir SSS cevabı fiyat vermez, fiyatın neye bağlı olduğunu anlatır ve iletişime yönlendirir.
- Bir bilgi eksikse uydurma; o kısmı kısa tut ya da hiç yazma.

Bilinen olgular (Site Bilgileri):
${facts.length ? facts.map((f) => `- ${f}`).join('\n') : '- (yok)'}

${TURKISH_RULES}`
}

export const draftCategoryInput = (i: DraftCategoryInput) => JSON.stringify({ name: i.name, notes: i.notes, photos: i.photos })
