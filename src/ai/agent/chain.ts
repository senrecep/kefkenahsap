import { APICallError, wrapLanguageModel } from 'ai'

type Model = ReturnType<typeof wrapLanguageModel>

/**
 * The agent's model chain as one model (#306, decision 89). A model that fails to start a step (its doStream rejects,
 * i.e. before any chunk reached the client) hands that step to the next one. Once a step streams, it is never switched:
 * the client already shows its text. 402 (no OpenRouter credit) stops the chain, as in runStructured.
 */
export function chainModel([first, ...rest]: readonly [Model, ...Model[]]): Model {
  if (!rest.length) return first
  const next = chainModel(rest as [Model, ...Model[]])
  return wrapLanguageModel({
    model: first,
    middleware: {
      wrapStream: async ({ doStream, params }) => {
        try {
          return await doStream()
        } catch (e) {
          if (APICallError.isInstance(e) && e.statusCode === 402) throw e
          return next.doStream(params)
        }
      },
    },
  })
}
