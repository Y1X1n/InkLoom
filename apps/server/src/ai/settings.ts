import { randomUUID } from 'node:crypto'
import type { AiRequest } from '@inkloom/shared'
import { AiError } from './errors.js'

type Id = AiRequest['provider']
type Credential = { model: string; key: string; configId: string }
export type ProviderStatus = {
  id: Id
  model: string | null
  configured: boolean
  configId: string | null
}
const ids = ['openai', 'deepseek'] as const

function parse(raw: string, fields: string[]) {
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    throw new AiError('invalid_request')
  }
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== fields.length ||
    !fields.every((k) => Object.hasOwn(input, k))
  )
    throw new AiError('invalid_request')
  const row = input as Record<string, unknown>
  const provider = row.provider
  if (provider !== 'openai' && provider !== 'deepseek') throw new AiError('invalid_request')
  return { provider: provider as Id, row }
}

function valid(model: string, key: string) {
  return (
    /^[!-~]{8,512}$/.test(key) &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(model) &&
    !/^(?:sk-|rk-|sess-|gh[opusr]_|github_pat_|AIza|Bearer)/i.test(model) &&
    !model.includes(key) &&
    !key.includes(model)
  )
}

export function createSettings(env: Readonly<Record<string, string | undefined>>) {
  const settings = new Map<Id, Credential>()
  const secrets = () => Array.from(settings.values(), ({ key }) => key)

  function store(provider: Id, model: unknown, key: unknown) {
    if (typeof model !== 'string' || typeof key !== 'string' || !valid(model, key))
      throw new AiError('invalid_credentials')
    for (const [id, c] of settings) {
      if (!valid(model, c.key) || (id !== provider && !valid(c.model, key)))
        throw new AiError('invalid_credentials')
    }
    // A new account using the same model is a new authorization boundary.
    settings.set(provider, { model, key, configId: randomUUID() })
  }
  const initial = ids.map((id) => {
    const prefix = `INKLOOM_${id.toUpperCase()}`
    return { id, key: env[`${prefix}_API_KEY`], model: env[`${prefix}_MODEL`] }
  })
  for (const { id, key, model } of initial) {
    if (!key || !model || !valid(model, key)) continue
    if (initial.some((p) => p.key && /^[!-~]{8,512}$/.test(p.key) && !valid(model, p.key))) continue
    store(id, model, key)
  }
  initial.length = 0
  // Never expose the map or a key fragment in a response.
  function status(): ProviderStatus[] {
    return ids.map((id) => {
      const value = settings.get(id)
      return {
        id,
        configured: !!value,
        model: value?.model ?? null,
        configId: value?.configId ?? null,
      }
    })
  }
  function current(id: Id, configId: unknown) {
    const value = settings.get(id)
    if (!value) throw new AiError('not_configured')
    if (value.configId !== configId) throw new AiError('config_changed')
    return value
  }
  function configure(raw: string) {
    const { provider, row } = parse(raw, ['provider', 'model', 'apiKey'])
    store(provider, row.model, row.apiKey)
  }
  function clear(raw: string) {
    const { provider, row } = parse(raw, ['provider', 'configId'])
    current(provider, row.configId)
    settings.delete(provider)
  }
  function probe(raw: string): AiRequest {
    const { provider, row } = parse(raw, ['provider', 'configId', 'confirm'])
    if (row.confirm !== true) throw new AiError('invalid_request')
    const { configId } = current(provider, row.configId)
    return {
      requestId: randomUUID(),
      task: 'continue',
      provider,
      configId,
      messages: [
        { role: 'system', content: 'Reply with OK.' },
        { role: 'user', content: 'OK' },
      ],
      maxOutputTokens: 64,
    }
  }
  return { configure, clear, probe, current, status, secrets }
}
