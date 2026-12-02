import { z } from 'zod'

import type { Axis } from '@/lib/media/taxonomy'

export const SUGGEST_TAG_AXIS_PROMPT_VERSION = 'suggestTagAxis@1'

// #383 (decision 102): the Tags.axis values, in the same order as the Tags field.
const AXES = ['type', 'wood', 'setting', 'finish', 'stage'] as const satisfies readonly Axis[]

export const SuggestTagAxisSchema = z.object({ axis: z.enum(AXES) })
export type SuggestTagAxisOutput = z.infer<typeof SuggestTagAxisSchema>

export const suggestTagAxisSystem = () => `Sen bir ahşap dekorasyon firmasının (Kefken Ahşap Dekorasyon, İstanbul) fotoğraf etiketlerini düzenleyen bir editörsün.
Görev: Kullanıcının yazdığı yeni etiketin adına bakıp etiketin türünü (eksen) seç. Yalnızca şu değerlerden birini ver:
- "type": ürün türü (deck, pergola, kamelya, çardak, korkuluk, cephe kaplaması…)
- "wood": ahşap türü (iroko, teak, çam, emprenyeli çam, thermowood…)
- "setting": mekan (havuz kenarı, bahçe, teras, balkon, villa, otel…)
- "finish": renk ya da cila (doğal, ceviz rengi, yağlı, vernikli…)
- "stage": aşama (öncesi, sonrası, süreç, detay)
Emin değilsen adın en çok neyi anlattığına göre en yakın türü seç. Yalnızca istenen alanı doldur.`

/** The user message: the name as JSON, so quotes or line breaks in it stay data. */
export const suggestTagAxisInput = (name: string) => JSON.stringify({ name })
