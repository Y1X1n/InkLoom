import type { AiRequest } from '@inkloom/shared'
import { AiError } from './errors.js'

type ProviderId = AiRequest['provider']
export type ProviderStatus = { id: ProviderId; model: string | null; configured: boolean }
export type AiRuntime = {
  env: Readonly<Record<string, string | undefined>>
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  timeoutMs?: number
}

// These are the only destinations. Neither a request nor a project can provide a URL.
const providers = {
  openai: { prefix: 'INKLOOM_OPENAI', url: 'https://api.openai.com/v1/chat/completions' },
  deepseek: { prefix: 'INKLOOM_DEEPSEEK', url: 'https://api.deepseek.com/chat/completions' },
} as const
const ids = ['openai', 'deepseek'] as const
function credential(env: AiRuntime['env'], id: ProviderId) {
  const key = env[`${providers[id].prefix}_API_KEY`]
  return key && /^[!-~]{8,512}$/.test(key) ? key : null
}
export function configureProviders({ env, fetch: send = globalThis.fetch }: AiRuntime) {
  const secrets = ids.map((id) => credential(env, id)).filter((key) => key !== null)
  const settings = new Map<ProviderId, { model: string; key: string }>()
  const status = ids.map((id): ProviderStatus => {
    const key = credential(env, id)
    const model = env[`${providers[id].prefix}_MODEL`]
    if (
      !key ||
      !model ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(model) ||
      /^(?:sk-|rk-|sess-|gh[opusr]_|github_pat_|AIza|Bearer)/i.test(model) ||
      secrets.some((secret) => model.includes(secret) || secret.includes(model))
    )
      return { id, model: null, configured: false }
    settings.set(id, { key, model })
    return { id, model, configured: true }
  })

  async function connect(request: AiRequest, signal: AbortSignal) {
    const { provider, messages, maxOutputTokens } = request
    const config = settings.get(provider)
    if (!config) throw new AiError('not_configured')
    // No request ID, task label, hidden prompts, project metadata or unreviewed options.
    const body = JSON.stringify({
      model: config.model,
      messages,
      stream: true,
      ...(provider === 'openai'
        ? { max_completion_tokens: maxOutputTokens, store: false }
        : { max_tokens: maxOutputTokens, thinking: { type: 'disabled' } }),
    })
    if (
      messages.some((m) => secrets.some((secret) => m.content.includes(secret))) ||
      secrets.some((secret) => body.includes(secret))
    )
      throw new AiError('invalid_request')
    const pending = send(providers[provider].url, {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${config.key}`,
        'Content-Type': 'application/json',
      },
      body,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal,
    })
    // A custom test transport may ignore AbortSignal. The caller must still be released.
    const response = await new Promise<Response>((resolve, reject) => {
      const stop = () => reject(signal.reason)
      if (signal.aborted) stop()
      else signal.addEventListener('abort', stop, { once: true })
      pending.then(
        (value) => {
          signal.removeEventListener('abort', stop)
          if (signal.aborted) void value.body?.cancel().catch(() => {})
          else resolve(value)
        },
        (error: unknown) => {
          signal.removeEventListener('abort', stop)
          reject(error)
        },
      )
    })
    if (
      response.status !== 200 ||
      response.redirected ||
      !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      !response.body
    ) {
      // Never expose a response body, diagnostic, redirect or header to the browser.
      void response.body?.cancel().catch(() => {})
      if (response.status === 401 || response.status === 403) throw new AiError('unauthorized')
      if (response.status === 402) throw new AiError('insufficient_balance')
      if (response.status === 404) throw new AiError('model_unavailable')
      if (response.status === 429) throw new AiError('rate_limited')
      throw new AiError('upstream')
    }
    return response.body
  }
  return { status, connect, secrets }
}
