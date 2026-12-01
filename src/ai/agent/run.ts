import { type ModelMessage, stepCountIs, streamText } from 'ai'
import type { PayloadRequest } from 'payload'
import { Result } from 'tsentials/result'
import { type DateTimeProvider, SystemDateTimeProvider } from 'tsentials/time'

import type { AiSetting } from '@/payload-types'

import { modelPrices } from '../catalog'
import { aiModel, MAX_OUTPUT_TOKENS, resolveChain } from '../models'
import { AGENT_SYSTEM } from '../prompts/agent'
import { alertSafely, extendReservation, reserveBudget, settleUsage, usageUser } from '../reserve'
import { firstStepInputTokens, nextStepInputTokens, stepCost, stepEstimate } from './budget'
import { chainModel } from './chain'
import { agentTools } from './tools'

/** Decision 89: at most 6 model calls per message (parallel tool calls in one call are one step). */
export const AGENT_MAX_STEPS = 6

type Args = {
  req: PayloadRequest
  conversationId: string
  messages: ModelMessage[]
  settings: Pick<AiSetting, 'agent' | 'monthlyBudgetUsd' | 'agentMonthlyCapUsd'>
  clock?: DateTimeProvider
}

/**
 * One agent message (#306). The reservation for step 1 is made before anything streams, so a full budget, the agent
 * cap or the rate limit still answer with a 4xx. After each step the same ai_usage row is moved to the real cost so
 * far plus the next step's worst case (extendReservation); when that no longer fits, the loop stops. The row is
 * settled at the real cost when the stream ends; when it fails or is aborted, at the reservation (a step that was running may be billed). No `toolApproval`: no client part can run a tool.
 */
export async function runAgent(a: Args) {
  const { req, conversationId, messages, settings, clock = SystemDateTimeProvider } = a
  const { payload } = req
  const chain = resolveChain('agent', { agent: settings.agent }, process.env)
  // resolveChain never returns an empty chain (defaults); every provider model is a V4 model.
  const models = (await Promise.all(chain.map(aiModel('agent')))) as unknown as Parameters<typeof chainModel>[0]
  const prices = await modelPrices()
  const maxOutputTokens = MAX_OUTPUT_TOKENS.agent
  const limits = { budgetUsd: settings.monthlyBudgetUsd, capUsd: settings.agentMonthlyCapUsd ?? null, clock }
  // #271: a budget refusal (not the agent cap, AI.AgentCap*) tells the owner, as budgetedRun does.
  const alertIfRefused = async (code: string | undefined) => {
    if (code?.startsWith('AI.Budget')) await alertSafely(payload, limits.budgetUsd, clock, true)
  }

  let nextInput = firstStepInputTokens(AGENT_SYSTEM, messages)
  let held = stepEstimate(chain, prices, nextInput, maxOutputTokens)
  const reserved = await reserveBudget(payload, { ...limits, task: 'agent', source: 'agent', userId: usageUser(req), conversationId, estimateUsd: held })
  if (!reserved.ok) {
    await alertIfRefused(reserved.errors[0]?.code)
    return reserved
  }
  const usageId = reserved.value.id

  const used = { costUsd: 0, inputTokens: 0, outputTokens: 0, model: undefined as string | undefined }
  let stoppedBy: string | undefined
  const settle = async (error?: unknown) => {
    // Aborted or failed: the running step may already be billed, so its reservation stays counted (as the TTL sweep does).
    const failed = error === undefined ? {} : { costUsd: Math.max(used.costUsd, held), error: String((error as Error)?.message ?? error).slice(0, 300) }
    const s = await Result.tryAsync(() => settleUsage(payload, usageId, held, { ok: error === undefined, ...used, ...failed }))
    if (!s.ok) payload.logger.error({ usageId, err: s.errors[0]?.description }, 'ai budget: agent settle failed')
    await alertSafely(payload, limits.budgetUsd, clock)
  }

  const result = streamText({
    model: chainModel(models),
    // Anthropic cache breakpoint: the tool definitions and this constant text are read from cache on every later step.
    system: { role: 'system', content: AGENT_SYSTEM, providerOptions: { openrouter: { cacheControl: { type: 'ephemeral' } } } },
    messages,
    tools: agentTools(req, { conversationId, usageId }),
    maxOutputTokens,
    // The chain is the fallback; an SDK retry would run the whole chain again, past the step's reserved worst case.
    maxRetries: 0,
    // A closed tab aborts the run (onAbort settles) instead of leaving the row reserved until the TTL sweep.
    abortSignal: req.signal,
    stopWhen: [
      stepCountIs(AGENT_MAX_STEPS),
      async ({ steps }) => {
        if (steps.length >= AGENT_MAX_STEPS) return false
        const last = steps.at(-1)!
        const toolResultChars = last.toolResults.reduce((n, r) => n + JSON.stringify(r.output ?? '').length, 0)
        nextInput = nextStepInputTokens({ inputTokens: last.usage.inputTokens, outputTokens: last.usage.outputTokens, toolResultChars }, nextInput, maxOutputTokens)
        const totalUsd = used.costUsd + stepEstimate(chain, prices, nextInput, maxOutputTokens)
        const grown = await extendReservation(payload, { ...limits, id: usageId, source: 'agent', totalUsd })
        if (grown.ok) {
          held = totalUsd
          return false
        }
        stoppedBy = grown.errors[0]!.code
        await alertIfRefused(stoppedBy)
        payload.logger.warn({ usageId, code: stoppedBy, detail: grown.errors[0]!.description }, 'ai agent: stopped before the next step')
        return true
      },
    ],
    onStepFinish: (step) => {
      used.costUsd += stepCost({ modelId: step.response.modelId, usage: step.usage, providerMetadata: step.providerMetadata }, prices)
      used.inputTokens += step.usage.inputTokens ?? 0
      used.outputTokens += step.usage.outputTokens ?? 0
      used.model = step.response.modelId
    },
    onFinish: () => settle(),
    onAbort: () => settle('aborted'),
    onError: ({ error }) => {
      payload.logger.error({ usageId, err: String((error as Error)?.message ?? error).slice(0, 300) }, 'ai agent: stream failed')
      return settle(error)
    },
  })
  return Result.success({ result, conversationId, stoppedBy: () => stoppedBy })
}
