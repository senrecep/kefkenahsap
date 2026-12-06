import type { LanguageModel } from 'ai'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

import { type Locale, routing } from '@/i18n/routing'

import type { AiTask } from './models'

/** Fixed cost per fake call, so budget and cost-panel paths see real numbers. */
export const FAKE_COST_USD = 0.0042

// tagImage@4 answers in every site locale; locales other than TR/EN get a "[RU] <EN text>" marker, easy to assert.
const inAll = (tr: string, en: string) => ({ ...Object.fromEntries(routing.locales.map((l) => [l, `[${l.toUpperCase()}] ${en}`])), tr, en }) as Record<Locale, string>
export const FAKE_TAG_IMAGE = {
  title: inAll('Havuz kenarı ahşap deck', 'Poolside timber deck'),
  alt: inAll('Havuz kenarında açık renkli ahşap deck zemin', 'Light timber decking beside a pool'),
  caption: inAll('Bahçe havuzu çevresine döşenen deck.', 'Decking laid around a garden pool.'),
  seoFilename: 'havuz-kenari-ahsap-deck',
  tags: { type: [] as string[], wood: [], setting: ['havuz kenarı'], finish: ['doğal'], stage: ['finished'] },
  categoryAgrees: true,
  confidence: 0.9,
}

/** The part of the provider call a responder reads: the prompt messages (system + user). */
export type FakeCall = { prompt: { role: string; content: unknown }[] }
type Responder = (call: FakeCall) => unknown

const userText = (call: FakeCall) =>
  call.prompt
    .filter((m) => m.role === 'user')
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .map((p: { type?: string; text?: string }) => (p.type === 'text' ? p.text : ''))
    .join('')

const RESPONDERS: Partial<Record<AiTask, Responder>> = {
  // #171: answers with the first offered product type plus an invented one, which the job must drop.
  tagImage: (call) => {
    const offered = /Ürün türleri: (\[.*\])/.exec(userText(call))?.[1]
    const first = offered ? (JSON.parse(offered) as string[])[0] : undefined
    return { ...FAKE_TAG_IMAGE, tags: { ...FAKE_TAG_IMAGE.tags, type: [...(first ? [first] : []), 'Uydurma tür'] } }
  },
  // "[EN] <source text, trimmed like a real model would>" per segment and target locale: deterministic and easy to assert.
  translate: (call) => {
    const input = JSON.parse(userText(call)) as { targets: string[]; segments: { id: string; text: string }[] }
    return {
      items: input.segments.map((s) => ({ id: s.id, ...Object.fromEntries(input.targets.map((t) => [t, `[${t.toUpperCase()}] ${s.text.trim()}`])) })),
    }
  },
  // Drafts restate the notes; the extra `_status` proves the caller drops anything outside the schema.
  draftGuide: (call) => {
    const input = JSON.parse(userText(call)) as { title: string; notes: string[] }
    return { excerpt: `Taslak: ${input.title}`, sections: [{ heading: input.notes[0], paragraphs: input.notes, bullets: [] }], _status: 'published' }
  },
  draftProjectStory: (call) => {
    const input = JSON.parse(userText(call)) as { notes: string[]; photos: string[] }
    return { paragraphs: [input.notes.join(' '), ...(input.photos.length ? [`Fotoğraflar: ${input.photos.join('; ')}`] : [])], _status: 'published' }
  },
  // #296: the first offered photo and category plus an id the server never offered (photo 999999), which the job must
  // drop; `_status` proves the guide is built field by field.
  wizardGuide: (call) => {
    const input = JSON.parse(userText(call)) as { topic: string; notes: string[]; photos: { id: number }[]; categories: { id: number }[] }
    const photo = input.photos[0]?.id
    return {
      title: input.topic,
      excerpt: `Taslak: ${input.topic}`,
      bodyMarkdown: [`## ${input.topic}`, ...input.notes, ...(photo ? [`![media:${photo}]()`] : []), '![media:999999]()'].join('\n\n'),
      faq: [{ q: `${input.topic} nasıl yapılır?`, a: input.notes[0] ?? 'Notlara göre.' }],
      seo: { title: input.topic.slice(0, 60), description: `Taslak: ${input.topic}`.slice(0, 155) },
      coverMediaId: photo ?? 999999,
      relatedCategoryIds: [...input.categories.slice(0, 1).map((c) => c.id), 999999],
      _status: 'published',
    }
  },
  // #299: the story restates the narration; the künye has sourced values for "Beykoz'da 40 m² iroko", plus a city the
  // source does not say and an invented year (both must come back as questions); testimonial, price and `_status`
  // prove the project is built field by field. The cover is the second offered photo.
  draftProject: (call) => {
    const input = JSON.parse(userText(call)) as { story: string; photos: { id: number }[] }
    return {
      title: `Proje: ${input.photos.length} fotoğraf`,
      storyMarkdown: input.story,
      coverMediaId: input.photos[1]?.id ?? input.photos[0]?.id ?? null,
      facts: {
        city: { value: 'İstanbul', source: "Beykoz'da" },
        district: { value: 'Beykoz', source: "Beykoz'da" },
        year: { value: 2020, source: '2020' },
        area: { value: 40, unit: 'm2', source: '40 m²' },
        wood: { value: 'iroko', source: 'iroko' },
      },
      testimonial: { quote: 'Harika iş', author: 'Ali' },
      price: '50.000 TL',
      _status: 'published',
    }
  },
  // #302: ~330 words (inside 300–600 for short notes); the table row and image prove the job cleans the body, and
  // `priceGuide`/`_status` prove the draft is built field by field.
  draftCategory: (call) => {
    const input = JSON.parse(userText(call)) as { name: string; notes: string[]; photos: string[] }
    const filler = Array.from({ length: 35 }, () => 'Bu cümle kategori için hazırlanan deneme metninin bir parçasıdır.').join(' ')
    return {
      shortDesc: `Taslak: ${input.name}`,
      bodyMarkdown: [`## ${input.name}`, ...input.notes, filler, '| Fiyat | 100 TL |', '![media:999999]()'].join('\n\n'),
      faq: [{ q: `${input.name} nasıl yapılır?`, a: input.notes[0] ?? 'Notlara göre.' }],
      priceGuide: { min: 1, max: 2 },
      _status: 'published',
    }
  },
  // #383: a wood name is "wood", anything else "setting"; `name` proves the caller keeps only the axis.
  suggestTagAxis: (call) => {
    const { name } = JSON.parse(userText(call)) as { name: string }
    return { axis: /iroko|teak|çam|thermowood|meşe/iu.test(name) ? 'wood' : 'setting', name }
  },
}

/** Tests only: runs before the fake answers, e.g. a person saving while the model is working (#203). */
export const fakeHooks: { beforeAnswer?: (task: AiTask) => Promise<void> } = {}

/** The last fake calls (system prompt, model id, file parts sent), newest last; tests read what the model was told. */
export const fakeCalls: { task: AiTask; model: string; system: string; files: number }[] = []
const fileCount = (call: FakeCall) =>
  call.prompt.flatMap((m) => (m.role === 'user' && Array.isArray(m.content) ? m.content : [])).filter((p: { type?: string }) => p.type === 'file').length
const systemText = (call: FakeCall) =>
  call.prompt.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n')

/**
 * The agent's fake (#306). Tests set `respond`: the tool calls for the n-th model call (0-based, counted in `calls`);
 * none (the default) answers in text, so local dev gets a reply. It may be async (e.g. to spend budget mid-message). `prompts` keeps what each call was sent, newest last.
 */
type FakeToolCall = { toolName: string; input: unknown }

type PromptPart = { type?: string; text?: string; toolName?: string; output?: { value?: unknown } }
type PromptMessage = { role: string; content: unknown }
const COUNTS: Record<string, number> = { birini: 1, ikisini: 2, üçünü: 3, dördünü: 4, beşini: 5 }
const partsOf = (m: PromptMessage) => (Array.isArray(m.content) ? (m.content as PromptPart[]) : [])
const resultValue = (p: PromptPart) => {
  const v = String(p.output?.value ?? '').replace(/^<arac_sonucu>\n?|\n?<\/arac_sonucu>$/g, '')
  try {
    return JSON.parse(v) as { items?: { id: number; name?: string }[] }
  } catch {
    return {}
  }
}

/**
 * #310: the agent fake's default when a test set no `respond`, so the E2E (another process) can drive a card:
 * "<kategori> fotoğraflarından ikisini sil" → listCategories → searchMedia → trashDocs → text. Only the last request
 * (after the last user message) is read; anything else answers "Tamam.".
 */
export function agentScript(prompt: PromptMessage[]): { tools: FakeToolCall[] } | { text: string } {
  const lastUser = prompt.map((m) => m.role).lastIndexOf('user')
  const ask = lastUser < 0 ? '' : partsOf(prompt[lastUser]!).map((p) => (p.type === 'text' ? p.text : '')).join('')
  const m = /^\s*(.+?)\s+fotoğraflarından\s+(\S+)\s+sil/iu.exec(ask)
  if (!m) return { text: 'Tamam.' }
  const result = prompt.slice(lastUser + 1).flatMap(partsOf).filter((p) => p.type === 'tool-result').at(-1)
  if (!result) return { tools: [{ toolName: 'listCategories', input: {} }] }
  const items = resultValue(result).items ?? []
  if (result.toolName === 'listCategories') {
    const word = m[1]!.toLocaleLowerCase('tr')
    const cat = items.find((c) => (c.name ?? '').toLocaleLowerCase('tr').startsWith(word))
    const limit = COUNTS[m[2]!.toLocaleLowerCase('tr')] ?? (Number.parseInt(m[2]!, 10) || 2)
    return cat ? { tools: [{ toolName: 'searchMedia', input: { categoryId: cat.id, limit } }] } : { text: 'Bu kategoriyi bulamadım.' }
  }
  if (result.toolName === 'searchMedia')
    return items.length ? { tools: [{ toolName: 'trashDocs', input: { collection: 'media', ids: items.map((i) => i.id) } }] } : { text: 'Fotoğraf bulamadım.' }
  return { text: 'Onay kartını hazırladım, onaylarsanız yapılacak.' }
}

export const fakeAgent: { respond?: (call: number) => FakeToolCall[] | Promise<FakeToolCall[]>; calls: number; prompts: unknown[] } = { calls: 0, prompts: [] }

function fakeAgentModel(id: string): LanguageModel {
  return new MockLanguageModelV4({
    provider: 'fake',
    modelId: id,
    doStream: async (call) => {
      const n = fakeAgent.calls++
      fakeAgent.prompts.push(call.prompt)
      if (fakeAgent.prompts.length > 20) fakeAgent.prompts.shift()
      const script = fakeAgent.respond ? { tools: await fakeAgent.respond(n) } : agentScript(call.prompt as PromptMessage[])
      const tools = 'tools' in script ? script.tools : []
      const text = 'text' in script ? script.text : 'Tamam.'
      return {
        stream: simulateReadableStream({
          initialDelayInMs: null,
          chunkDelayInMs: null,
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            ...(tools.length
              ? tools.map((t, i) => ({ type: 'tool-call' as const, toolCallId: `fake-${n}-${i}`, toolName: t.toolName, input: JSON.stringify(t.input) }))
              : [{ type: 'text-start' as const, id: 't' }, { type: 'text-delta' as const, id: 't', delta: text }, { type: 'text-end' as const, id: 't' }]),
            {
              type: 'finish' as const,
              finishReason: { unified: tools.length ? ('tool-calls' as const) : ('stop' as const), raw: undefined },
              usage: { inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } },
              providerMetadata: { openrouter: { usage: { cost: FAKE_COST_USD } } },
            },
          ],
        }),
      }
    },
  })
}

/** Deterministic stand-in for an OpenRouter model (AI_FAKE_PROVIDER=1). Answers with the model id it was asked for. */
export function fakeModel(task: AiTask, id: string): LanguageModel {
  if (task === 'agent') return fakeAgentModel(id)
  return new MockLanguageModelV4({
    provider: 'fake',
    modelId: id,
    doGenerate: async (call) => {
      const respond = RESPONDERS[task]
      if (!respond) throw new Error(`No fake response for task ${task}`)
      await fakeHooks.beforeAnswer?.(task)
      fakeCalls.push({ task, model: id, system: systemText(call as FakeCall), files: fileCount(call as FakeCall) })
      if (fakeCalls.length > 20) fakeCalls.shift()
      return {
        content: [{ type: 'text', text: JSON.stringify(respond(call as FakeCall)) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 200, text: 200, reasoning: 0 },
        },
        warnings: [],
        providerMetadata: { openrouter: { usage: { cost: FAKE_COST_USD } } },
      }
    },
  })
}
