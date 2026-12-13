import { type AiRequest, GENERATION_LIMITS } from '@inkloom/shared'

export type ProviderId = 'openai' | 'deepseek'
export type Provider = {
  id: ProviderId
  model: string | null
  configured: boolean
  configId: string | null
}
export const providerNames = { openai: 'OpenAI', deepseek: 'DeepSeek' }
const path = '/api/v1/ai/'
const maxStream = 2 * 1024 * 1024
const maxText = 128 * 1024
const errors: Record<string, string> = {
  reload_session: '本机服务已重启。请先保存原稿，再刷新页面。',
  invalid_request: '请求格式有误或内容过长，请精简写作要求或选段。',
  not_configured: '请打开「模型设置」，输入模型 ID 和密钥并保存。',
  invalid_credentials: '请检查模型 ID 和 API 密钥格式，确认没有多余空格。',
  config_changed: '模型配置已变化。请重新打开设置核对配置，再确认发送。',
  duplicate: '请求已处理过，请确认后重新生成。',
  busy: '本机服务正在生成另一份草稿，请稍后重试。',
  unauthorized: '模型服务拒绝了凭据。请检查本机服务的配置。',
  insufficient_balance: '模型服务账户余额不足，请检查服务商账户。',
  model_unavailable: '模型不存在或当前账户无权使用，请核对模型名称与权限。',
  rate_limited: '模型服务暂时限流，或账户额度不足。请稍后重试。',
  upstream: '模型服务未能完成本次请求，请稍后重试。',
  timeout: '等待生成超时。可以缩短写作要求后重试。',
  truncated: '输出未完整结束，不能采纳。请缩短写作要求后重试。',
  refused: '模型未接受这次写作请求，请调整要求。',
  empty: '模型没有返回可用文字，请调整写作要求。',
  interrupted: '连接中断，未收到完整草稿。原文未改变。',
  offline: '当前是离线编辑器。请从本机 AI 服务打开作品。',
}

export class GenerationFailure extends Error {}

function failure(code: unknown) {
  // Never surface a provider response, prompt, credential or raw HTTP error.
  const key = typeof code === 'string' && Object.hasOwn(errors, code) ? code : 'upstream'
  return new GenerationFailure(errors[key])
}

export function friendlyFailure(error: unknown) {
  return error instanceof GenerationFailure
    ? error.message
    : '无法连接本机 AI 服务。请确认服务仍在运行，保存后刷新再试。'
}

async function localRequest(
  endpoint: 'generate' | 'providers' | 'configure' | 'clear' | 'test',
  signal: AbortSignal,
  body?: string,
) {
  const session = document.querySelector<HTMLMetaElement>('meta[name="inkloom-session"]')?.content
  if (!session) throw failure('offline')
  const headers = new Headers({ 'X-Inkloom-Session': session })
  const options: RequestInit = {
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal,
    headers,
  }
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
    options.method = 'POST'
    options.body = body
  }
  const response = await fetch(path + endpoint, options)
  if (!response.ok) {
    const issue: unknown = await response.json().catch(() => null)
    throw failure(issue && typeof issue === 'object' && 'error' in issue ? issue.error : 'upstream')
  }
  return response
}

function isProvider(value: unknown): value is Provider {
  const p = value as Partial<Provider> | null
  return (
    (p?.id === 'openai' || p?.id === 'deepseek') &&
    typeof p.configured === 'boolean' &&
    (p.model === null || (typeof p.model === 'string' && p.model.length <= 200)) &&
    (p.configured
      ? !!p.model?.trim() && typeof p.configId === 'string' && !!p.configId
      : p.configId === null)
  )
}

type SettingChange =
  | { action: 'configure'; provider: ProviderId; model: string; apiKey: string }
  | { action: 'clear'; provider: ProviderId; configId: string }

export async function testProvider(provider: ProviderId, configId: string, signal: AbortSignal) {
  const response = await localRequest(
    'test',
    signal,
    JSON.stringify({ provider, configId, confirm: true }),
  )
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' || !('ok' in data) || data.ok !== true)
    throw failure('upstream')
}

export async function readProviders(
  signal: AbortSignal,
  change?: SettingChange,
): Promise<Provider[]> {
  const payload = change
    ? change.action === 'configure'
      ? { provider: change.provider, model: change.model, apiKey: change.apiKey }
      : { provider: change.provider, configId: change.configId }
    : null
  const response = await localRequest(
    change?.action ?? 'providers',
    signal,
    payload ? JSON.stringify(payload) : undefined,
  )
  const data: unknown = await response.json()
  if (
    !data ||
    typeof data !== 'object' ||
    !('providers' in data) ||
    !Array.isArray(data.providers) ||
    !data.providers.every(isProvider) ||
    new Set(data.providers.map((p) => p.id)).size !== data.providers.length
  )
    throw failure('upstream')
  return data.providers.map(({ id, model, configId, configured }) => ({
    id,
    model,
    configId,
    configured,
  }))
}

type Frame = { type: 'done' } | { type: 'delta'; text: string }

function decodeLine(raw: string): Frame {
  let frame: unknown
  try {
    frame = JSON.parse(raw)
  } catch {
    throw failure('interrupted')
  }
  if (!frame || typeof frame !== 'object' || !('type' in frame)) throw failure('interrupted')
  if (frame.type === 'error' && 'error' in frame) throw failure(frame.error)
  if (frame.type === 'done') return { type: 'done' }
  if (frame.type === 'delta' && 'text' in frame && typeof frame.text === 'string')
    return { type: 'delta', text: frame.text }
  throw failure('interrupted')
}

// Keep the prompt, partial output and abort handle entirely in memory. A network
// EOF is not success: only an explicit terminal 'done' permits manual acceptance.
export async function generate(
  request: AiRequest,
  signal: AbortSignal,
  progress: (text: string) => void,
): Promise<string> {
  const response = await localRequest('generate', signal, JSON.stringify(request))
  if (
    !response.body ||
    response.headers.get('Content-Type')?.split(';')[0]?.trim() !== 'application/x-ndjson'
  )
    throw failure('interrupted')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const encoder = new TextEncoder()
  let buffer = '',
    text = '',
    bytes = 0,
    size = 0,
    finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      bytes += value?.byteLength ?? 0
      if (bytes > maxStream) throw failure('truncated')
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = done ? '' : (lines.pop() ?? '')
      for (const line of lines) {
        if (!line.trim()) continue
        if (finished) throw failure('interrupted')
        const frame = decodeLine(line)
        if (frame.type === 'done') {
          finished = true
          continue
        }
        size += encoder.encode(frame.text).byteLength
        if (size > maxText || text.length + frame.text.length > GENERATION_LIMITS.result)
          throw failure('truncated')
        text += frame.text
      }
      if (text) progress(text)
      if (done) break
    }
    if (!finished) throw failure('interrupted')
    if (!text.trim()) throw failure('empty')
    return text
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error instanceof GenerationFailure ? error : failure('interrupted')
  } finally {
    reader.releaseLock()
  }
}
