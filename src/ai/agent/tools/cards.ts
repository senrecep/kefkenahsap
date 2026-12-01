import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { SystemDateTimeProvider } from 'tsentials/time'

import { type AgentTool, MAX_TARGETS, TOOL_ARGS } from '@/lib/agent/actions'
import { openAgentAction } from '@/lib/agent/confirm'

import { toolResult } from '../result'

/** Where a card tool's pending row points: the chat and the ai_usage row of this message. */
export type CardContext = { conversationId?: string; usageId?: number }

const DESCRIPTIONS: Record<AgentTool, string> = {
  trashDocs: `Kayıtları çöp kutusuna taşımak için onay kartı aç (en çok ${MAX_TARGETS}). Kart, fotoğrafların kullanıldığı yerleri gösterir.`,
  restoreFromTrash: `Çöp kutusundaki kayıtları geri yüklemek için onay kartı aç (en çok ${MAX_TARGETS}). Geri yüklenen kayıt çöpten önceki hâline döner; yayındaysa yeniden yayına çıkar.`,
  publish: `Projeleri, yazıları, sayfaları ya da kategorileri tek bir dilde yayınlamak için onay kartı aç (en çok ${MAX_TARGETS}). Dil belirtilmediyse tr.`,
  unpublish: `Projeleri, yazıları, sayfaları ya da kategorileri yayından kaldırmak (taslağa almak) için onay kartı aç (en çok ${MAX_TARGETS}). Kayıt tüm dillerde yayından kalkar.`,
  approveMedia: `Fotoğrafları onaylayıp sitede göstermek için onay kartı aç (en çok ${MAX_TARGETS}). Türkçe alt metni olmayan fotoğraf onaylanmaz.`,
  setCategory: `Fotoğrafların kategorisini değiştirmek için onay kartı aç (en çok ${MAX_TARGETS}).`,
  addTags: `Fotoğraflara var olan etiketleri eklemek için onay kartı aç (en çok ${MAX_TARGETS}); mevcut etiketler kalır.`,
  updateMediaFields: `Fotoğrafların Türkçe başlığını (title), alt metnini (alt) ya da açıklamasını (caption) değiştirmek için onay kartı aç (en çok ${MAX_TARGETS}).`,
  createTag: 'Yeni bir etiket oluşturmak için onay kartı aç: Türkçe ad, eksen ve kullanıcının onayladığı diğer dil adları (names, ör. {"en": "..."}).',
}

/**
 * #309 (decision 79): the card tools. `execute` never changes data: it opens a pending `agent-actions` card
 * (openAgentAction re-validates the args and reads the targets with the user's access); "Evet" runs it at
 * POST /api/ai/agent/confirm. The answer is the card as the server read it, between the result markers.
 */
export function cardTools(req: PayloadRequest, ctx: CardContext = {}) {
  const card = (name: AgentTool) =>
    tool({
      description: DESCRIPTIONS[name],
      inputSchema: TOOL_ARGS[name],
      execute: async (args: unknown) => {
        const opened = await Result.tryAsync(
          () => openAgentAction({ req, tool: name, args, conversationId: ctx.conversationId, usageId: ctx.usageId, clock: SystemDateTimeProvider }),
          (e) => Err.unexpected('Agent.ToolFailed', String((e as Error)?.message ?? e).slice(0, 300)),
        ).then((r) => (r.ok ? r.value : r))
        if (!opened.ok) {
          const e = opened.errors[0]!
          // openAgentAction's own errors are Turkish and safe to show; anything unexpected stays in the log.
          if (e.type === 'Unexpected') req.payload.logger.error({ tool: name, err: e.description }, 'agent card tool failed')
          return toolResult({ hata: e.type === 'Unexpected' ? 'Onay kartı açılamadı. Tekrar deneyin.' : e.description })
        }
        const { id, preview, details, expiresAt } = opened.value
        return toolResult({
          kart: { id, islem: name, girdi: args, hedefler: preview, ayrintilar: details, sonOnay: expiresAt },
          not: 'Onay kartı açıldı. Kullanıcı kartta “Evet” demeden hiçbir şey değişmez; işi yapılmış gibi anlatma.',
        })
      },
    })
  return {
    trashDocs: card('trashDocs'),
    restoreFromTrash: card('restoreFromTrash'),
    publish: card('publish'),
    unpublish: card('unpublish'),
    approveMedia: card('approveMedia'),
    setCategory: card('setCategory'),
    addTags: card('addTags'),
    updateMediaFields: card('updateMediaFields'),
    createTag: card('createTag'),
  }
}
