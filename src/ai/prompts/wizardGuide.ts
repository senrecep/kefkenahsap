import { z } from 'zod'

import { TURKISH_RULES } from './turkish'

export const WIZARD_GUIDE_PROMPT_VERSION = 'wizardGuide@1'

/** Rehber sihirbazı (#295, karar 74). No price or year field: those never come from the model. */
export const WizardGuideSchema = z.object({
  title: z.string().min(1).max(100),
  excerpt: z.string().min(1).max(1200),
  bodyMarkdown: z.string().min(1).max(30000),
  faq: z.array(z.object({ q: z.string().min(1).max(200), a: z.string().min(1).max(1200) })).max(8),
  seo: z.object({ title: z.string().min(1).max(60), description: z.string().min(1).max(155) }),
  coverMediaId: z.number().int().nullable(),
  relatedCategoryIds: z.array(z.number().int()).max(3),
})
export type WizardGuide = z.infer<typeof WizardGuideSchema>

export type WizardGuideInput = { topic: string; notes: string[]; photos: { id: number; caption: string }[]; categories: { id: number; name: string }[] }

/** `today` comes from the caller's DateTimeProvider (YYYY-MM-DD). */
export function wizardGuideSystem(facts: string[], today: string): string {
  return `Kefken Ahşap'ın (İstanbul'da ahşap imalat ve montaj) web sitesi için Türkçe rehber yazısı taslağı hazırlıyorsun. Taslağı bir insan okuyup düzeltecek ve kendisi yayınlayacak. Bugünün tarihi: ${today}.

Girdi JSON: { topic, notes: [...], photos: [{ id, caption }], categories: [{ id, name }] }.

Çıktı:
- "title": yazının başlığı.
- "excerpt": soruya doğrudan cevap veren kısa giriş paragrafı (en çok 150 kelime).
- "bodyMarkdown": yazının gövdesi, Markdown. Ara başlıklar yalnızca "##" ve "###" (başlık "#" yok). Paragraf, madde listesi, numaralı liste, **kalın**, *eğik* ve karşılaştırma için GFM tablosu kullanabilirsin. Bağlantı, alıntı, kod ve HTML yazma.
- Fotoğraf: gövdeye yalnızca "photos" listesindeki bir fotoğrafı, kendi satırında ![media:N]() biçiminde koyabilirsin (N fotoğrafın id'si). Listede olmayan id yazma, görsel adresi yazma; uygun fotoğraf yoksa hiç koyma.
- "faq": okurun soracağı 0–8 soru ve kısa cevapları ("q", "a").
- "seo": "title" en çok 60, "description" en çok 155 karakter.
- "coverMediaId": "photos" listesinden kapak için en uygun fotoğrafın id'si; uygun yoksa null.
- "relatedCategoryIds": "categories" listesinden konuyla ilgili en çok 3 id.

Doğruluk kuralı (en önemlisi):
- Yalnızca notlarda, fotoğraf açıklamalarında ve aşağıdaki bilinen olgularda yazan olguları kullan. Genel ahşap bilgisini genel bilgi olarak verebilirsin.
- Fiyat, tutar, yıl, süre garantisi, proje sayısı, sertifika, marka, müşteri sözü yazma; bunlar girdide yoksa hiç yazma.
- Bir bilgi eksikse uydurma; o kısmı kısa tut ya da hiç yazma.

Bilinen olgular (Site Bilgileri):
${facts.length ? facts.map((f) => `- ${f}`).join('\n') : '- (yok)'}

${TURKISH_RULES}`
}

export const wizardGuideInput = (i: WizardGuideInput) => JSON.stringify({ topic: i.topic, notes: i.notes, photos: i.photos, categories: i.categories })
