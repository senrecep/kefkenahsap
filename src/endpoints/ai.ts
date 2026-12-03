import { randomUUID } from 'node:crypto'

import type { UIMessage } from 'ai'
import { addDataAndFileToRequest, type Endpoint } from 'payload'
import { Err, type AppError } from 'tsentials/errors'
import { SystemDateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import { parseAgentBody } from '@/ai/agent/messages'
import { runAgent } from '@/ai/agent/run'
import { aiErrorResponse, aiGate, isJsonRequest, positiveId } from '@/ai/guard'
import { isDraftable, parseNotes } from '@/ai/draft/draft'
import { draftDocument } from '@/ai/draft/run'
import { aiAvailable } from '@/ai/models'
import { retryTagImage } from '@/ai/tagMedia'
import { syncMediaLocales } from '@/ai/translate/media'
import { translateDocument } from '@/ai/translate/run'
import { confirmAgentAction, openUndo } from '@/lib/agent/confirm'
import { saveConversation } from '@/lib/agent/conversations'
import { usageUser } from '@/ai/reserve'
import { isTranslatable } from '@/ai/translate/segments'
import { suggestTagNames } from '@/ai/translate/tagNames'
import { suggestTagAxis } from '@/ai/tagAxis'
import { parseNewTag } from '@/lib/media/tagCreate'

/** POST /api/ai/translate { collection, id }: the "AI ile çevir" button. */
export const aiTranslateEndpoint: Endpoint = {
  path: '/ai/translate',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai translate refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const { collection, id: rawId } = (req.data ?? {}) as { collection?: unknown; id?: unknown }
    const id = positiveId(rawId)
    if (typeof collection !== 'string' || !isTranslatable(collection) || id === undefined)
      return aiErrorResponse(Err.validation('Translate.BadRequest', `collection=${String(collection)} id=${String(rawId)}`), log)
    try {
      const r = await translateDocument({ payload: req.payload, req, collection, id, ...gate.value })
      return r.ok ? Response.json(r.value) : aiErrorResponse(r.errors[0]!, log)
    } catch (e) {
      // Saving the draft can still fail (e.g. the translated slug is taken). Details go to the log only.
      req.payload.logger.error({ err: e, msg: 'ai translate failed' })
      return aiErrorResponse(Err.unexpected('Translate.SaveFailed', 'save failed (see error log)'))
    }
  },
}

/**
 * POST /api/ai/translate-media { id }: "Diğer dillere yeniden çevir" (#203). The owner's explicit action: every non-TR
 * title/alt/caption of the photo is rewritten from the TR text, hand-edited ones too (the UI confirms first).
 */
export const aiTranslateMediaEndpoint: Endpoint = {
  path: '/ai/translate-media',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai translate-media refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const id = positiveId((req.data as { id?: unknown } | undefined)?.id)
    if (id === undefined) return aiErrorResponse(Err.validation('Translate.BadRequest', `id=${String((req.data as { id?: unknown })?.id)}`), log)
    try {
      const r = await syncMediaLocales({ payload: req.payload, req, id, force: true, source: 'button' })
      return r.ok ? Response.json(r.value) : aiErrorResponse(r.errors[0]!, log)
    } catch (e) {
      req.payload.logger.error({ err: e, msg: 'ai translate-media failed' })
      return aiErrorResponse(Err.unexpected('Translate.SaveFailed', 'save failed (see error log)'))
    }
  },
}

/** POST /api/ai/tag-media { id }: "Yeniden dene" on a Galeri card whose AI suggestion failed (#216). Queues tagImage again. */
export const aiTagMediaEndpoint: Endpoint = {
  path: '/ai/tag-media',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai tag-media refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const id = positiveId((req.data as { id?: unknown } | undefined)?.id)
    if (id === undefined) return aiErrorResponse(Err.validation('Translate.BadRequest', `id=${String((req.data as { id?: unknown })?.id)}`), log)
    try {
      const r = await retryTagImage({ payload: req.payload, req, id, aiEnabled: aiAvailable(gate.value.settings.enabled), nowMs: SystemDateTimeProvider.utcNowMs() })
      return r.ok ? Response.json(r.value) : aiErrorResponse(r.errors[0]!, log)
    } catch (e) {
      req.payload.logger.error({ err: e, msg: 'ai tag-media failed' })
      return aiErrorResponse(Err.unexpected('AI.QueueFailed', 'queue failed (see error log)'))
    }
  },
}

/**
 * POST /api/ai/tag-names { name } (#300, decision 91): the new-tag card's "Diğer dilleri öner". Returns the suggested
 * names only; the tag is written by POST /api/tags/quick when the user presses "Oluştur".
 */
export const aiTagNamesEndpoint: Endpoint = {
  path: '/ai/tag-names',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai tag-names refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    // Same name rules as the creation itself; the axis is not needed to translate a name.
    const parsed = parseNewTag({ name: (req.data as { name?: unknown } | undefined)?.name, axis: 'type' })
    if (!parsed.ok) return aiErrorResponse(parsed.errors[0]!, log)
    const r = await suggestTagNames({ payload: req.payload, req, name: parsed.value.name, ...gate.value })
    return r.ok ? Response.json(r.value) : aiErrorResponse(r.errors[0]!, log)
  },
}

/** POST /api/ai/tag-axis { name } (#383, decision 102): the new-tag card's suggested axis; writes nothing. */
export const aiTagAxisEndpoint: Endpoint = {
  path: '/ai/tag-axis',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai tag-axis refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    // Same name rules as the creation; the axis is what is asked for, so a placeholder passes the parser.
    const parsed = parseNewTag({ name: (req.data as { name?: unknown } | undefined)?.name, axis: 'type' })
    if (!parsed.ok) return aiErrorResponse(parsed.errors[0]!, log)
    const r = await suggestTagAxis({ payload: req.payload, req, name: parsed.value.name, ...gate.value })
    return r.ok ? Response.json(r.value) : aiErrorResponse(r.errors[0]!, log)
  },
}

const MAX_PHOTOS = 12

/**
 * POST /api/ai/draft { collection, id, notes, mediaIds? }: the "AI ile taslak" button. Only these four keys are read, so a
 * `_status` or `draft` in the body has no effect; the result is always a draft version (draftUpdateArgs).
 */
export const aiDraftEndpoint: Endpoint = {
  path: '/ai/draft',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai draft refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const { collection, id: rawId, notes, mediaIds } = (req.data ?? {}) as { collection?: unknown; id?: unknown; notes?: unknown; mediaIds?: unknown }
    const id = positiveId(rawId)
    const photos = Array.isArray(mediaIds) ? mediaIds.map(positiveId) : []
    if (typeof collection !== 'string' || !isDraftable(collection) || id === undefined || photos.length > MAX_PHOTOS || photos.some((p) => p === undefined))
      return aiErrorResponse(Err.validation('Draft.BadRequest', `collection=${String(collection)} id=${String(rawId)}`), log)
    const parsed = parseNotes(typeof notes === 'string' ? notes : '')
    if (!parsed.ok) return aiErrorResponse(parsed.errors[0]!, log)
    try {
      const r = await draftDocument({ payload: req.payload, req, collection, id, notes: parsed.value, mediaIds: photos as number[], ...gate.value })
      return r.ok ? Response.json(r.value) : aiErrorResponse(r.errors[0]!, log)
    } catch (e) {
      req.payload.logger.error({ err: e, msg: 'ai draft failed' })
      return aiErrorResponse(Err.unexpected('Draft.SaveFailed', 'save failed (see error log)'))
    }
  },
}

/**
 * POST /api/ai/agent { id?, messages } (useChat body, #306): one assistant message as an AI SDK UI message stream.
 * JSON, staff, rate limit, budget and agent cap are all checked before the stream starts (4xx with a Turkish text);
 * after that, failures arrive as one fixed `error` part. Read tools, and card tools that only open a card (#309).
 */
export const aiAgentEndpoint: Endpoint = {
  path: '/ai/agent',
  method: 'post',
  handler: async (req) => {
    const log = (o: { code: string; detail: string }) => req.payload.logger.warn({ ...o, msg: 'ai agent refused/failed' })
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'), log)
    const gate = await aiGate(req.payload, req)
    if (!gate.ok) return aiErrorResponse(gate.errors[0]!, log)
    await addDataAndFileToRequest(req)
    const body = parseAgentBody(req.data)
    if (!body.ok) return aiErrorResponse(body.errors[0]!, log)
    try {
      const conversationId = body.value.conversationId ?? randomUUID()
      const r = await runAgent({ req, conversationId, messages: body.value.messages, settings: gate.value.settings })
      if (!r.ok) return aiErrorResponse(r.errors[0]!, log)
      const userId = usageUser(req)
      return r.value.result.toUIMessageStreamResponse({
        // #384: the chat is saved for "Geçmiş" when the answer ends (aborted ones too); a failed save is only logged.
        // Saved: the stored row + the user's new text + this reply (nextHistory), never the client's copy of the history.
        originalMessages: (req.data as { messages: UIMessage[] }).messages,
        onEnd: async ({ responseMessage }) => {
          if (userId === undefined) return
          const userMessage = (req.data as { messages: UIMessage[] }).messages.at(-1)!
          const saved = await saveConversation(req.payload, { userId, conversationId, userMessage, response: responseMessage })
          if (!saved.ok) req.payload.logger.error({ conversationId, err: saved.errors[0]?.description }, 'ai agent: chat not saved')
        },
        onError: () => 'Asistan şu an yanıt veremiyor. Biraz sonra tekrar deneyin.',
        // The chat UI shows why an answer ended early (budget or agent cap reached between steps).
        messageMetadata: ({ part }) => (part.type === 'finish' ? { conversationId, stoppedBy: r.value.stoppedBy() ?? null } : undefined),
      })
    } catch (e) {
      req.payload.logger.error({ err: e, msg: 'ai agent failed' })
      return aiErrorResponse(Err.unexpected('AI.AgentFailed', 'agent failed (see error log)'))
    }
  },
}

const AGENT_STATUS: Partial<Record<AppError['type'], number>> = { Validation: 400, Unauthorized: 401, Forbidden: 403, NotFound: 404, Conflict: 409 }
/** Edge mapping for "Evet": the error's own Turkish text, except unexpected ones (logged where they happened). */
function agentFail(e: AppError): Response {
  const status = e.code === 'Agent.TooManyOpen' ? 429 : (AGENT_STATUS[e.type] ?? 500)
  return Response.json({ error: status === 500 ? 'İşlem tamamlanamadı. Tekrar deneyin.' : e.description, code: e.code }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

/**
 * POST /api/ai/agent/confirm { id } (#305, decision 79): "Evet" on an agent card. No model call, so no budget gate:
 * a full budget never blocks an approval. Only the user the card was opened for can run it, once (src/lib/agent/confirm.ts).
 */
export const aiAgentConfirmEndpoint: Endpoint = {
  path: '/ai/agent/confirm',
  method: 'post',
  handler: async (req) => {
    if (!req.user || !roleOf(req.user)) return agentFail(Err.unauthorized('Auth.Required', 'Bu işlem için yönetim paneline giriş yapın.'))
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'))
    await addDataAndFileToRequest(req)
    const id = positiveId((req.data as { id?: unknown } | undefined)?.id)
    if (id === undefined) return agentFail(Err.validation('Agent.BadRequest', 'Geçersiz onay kartı.'))
    try {
      const r = await confirmAgentAction({ req, id, clock: SystemDateTimeProvider })
      return r.ok ? Response.json(r.value, { headers: { 'Cache-Control': 'private, no-store' } }) : agentFail(r.errors[0]!)
    } catch (e) {
      req.payload.logger.error({ err: e, id, msg: 'agent confirm failed' })
      return agentFail(Err.unexpected('Agent.ConfirmFailed', 'see error log'))
    }
  },
}

/**
 * POST /api/ai/agent/undo { id } (#384, decision 104): "Geri al" on a receipt of agent-actions row `id`. Opens the
 * reverse as a new pending card (openUndo); nothing changes until its "Evet". No model call, so no budget gate and no
 * agent on/off check (as /confirm); repeated clicks are capped by the user's open cards (MAX_OPEN_CARDS, 429).
 */
export const aiAgentUndoEndpoint: Endpoint = {
  path: '/ai/agent/undo',
  method: 'post',
  handler: async (req) => {
    if (!req.user || !roleOf(req.user)) return agentFail(Err.unauthorized('Auth.Required', 'Bu işlem için yönetim paneline giriş yapın.'))
    if (!isJsonRequest(req.headers)) return aiErrorResponse(Err.validation('AI.BadContentType', 'non-JSON body'))
    await addDataAndFileToRequest(req)
    const id = positiveId((req.data as { id?: unknown } | undefined)?.id)
    if (id === undefined) return agentFail(Err.validation('Agent.BadRequest', 'Geçersiz işlem.'))
    try {
      const r = await openUndo({ req, id, clock: SystemDateTimeProvider })
      return r.ok ? Response.json(r.value, { headers: { 'Cache-Control': 'private, no-store' } }) : agentFail(r.errors[0]!)
    } catch (e) {
      req.payload.logger.error({ err: e, id, msg: 'agent undo failed' })
      return agentFail(Err.unexpected('Agent.UndoFailed', 'see error log'))
    }
  },
}
