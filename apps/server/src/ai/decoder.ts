import { GENERATION_LIMITS } from '@inkloom/shared'
import { AiError } from './errors.js'

type Body = NonNullable<Response['body']>
const maxStream = 4 * 1024 * 1024
const maxEvent = 128 * 1024
const maxEvents = 8192

// Network chunks may split UTF-8 code points, CRLF pairs or JSON events.
async function* events(body: Body, signal: AbortSignal) {
  const reader = body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let bytes = 0
    let lines = 0
    let count = 0
    let buffer = ''
    let data = ''
    let endedCR = false
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxStream) throw new AiError('truncated')
      let text = decoder.decode(value, { stream: true })
      if (!text) continue
      if (endedCR && text.startsWith('\n')) text = text.slice(1)
      endedCR = text.endsWith('\r')
      text = text.replace(/\r\n?/g, '\n')
      let from = 0
      for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', from)) {
        const line = buffer + text.slice(from, i)
        buffer = ''
        from = i + 1
        if (++lines > maxEvents * 6 || line.length > maxEvent) throw new AiError('truncated')
        if (line.startsWith('data:')) {
          const part = line.slice(line[5] === ' ' ? 6 : 5)
          data = data ? `${data}\n${part}` : part
          if (data.length > maxEvent) throw new AiError('truncated')
        } else if (!line && data) {
          if (++count > maxEvents) throw new AiError('truncated')
          yield data
          data = ''
        }
      }
      buffer += text.slice(from)
      if (buffer.length > maxEvent) throw new AiError('truncated')
    }
    decoder.decode()
    // An incomplete stream never becomes an accepted draft.
    throw new AiError('truncated')
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AiError('upstream')
  return value as Record<string, unknown>
}

// Retain only suffixes that could start a credential split across SSE frames.
function safePrefix(text: string, secrets: string[]) {
  let length = text.length
  for (const secret of secrets) {
    if (text.includes(secret)) throw new AiError('upstream')
    for (let i = Math.max(0, text.length - secret.length + 1); i < length; i++) {
      if (text[i] === secret[0] && secret.startsWith(text.slice(i))) {
        length = i
        break
      }
    }
  }
  return length
}

export async function* readCompletion(body: Body, signal: AbortSignal, secrets: string[]) {
  let stopped = false
  let nonempty = false
  let length = 0
  let pending = ''
  for await (const data of events(body, signal)) {
    if (data.trim() === '[DONE]') {
      if (!stopped) throw new AiError('truncated')
      if (!nonempty) throw new AiError('empty')
      if (pending) yield pending
      return
    }
    const packet = object(JSON.parse(data))
    const choices = packet.choices
    if (packet.error || !Array.isArray(choices)) throw new AiError('upstream')
    if (choices.length === 0 && stopped && packet.usage) continue
    if (stopped || choices.length !== 1) throw new AiError('upstream')
    const choice = object(choices[0])
    if (choice.index !== undefined && choice.index !== 0) throw new AiError('upstream')
    const reason = choice.finish_reason
    const delta = object(choice.delta)
    if (reason === 'content_filter' || delta.refusal) throw new AiError('refused')
    if (reason === 'length') throw new AiError('truncated')
    if (delta.tool_calls || delta.function_call || (reason != null && reason !== 'stop')) {
      throw new AiError('upstream')
    }
    stopped = reason === 'stop'
    // In particular, never emit reasoning_content, usage or tool results as prose.
    const content = delta.content
    if (content == null) continue
    if (typeof content !== 'string' || content.includes('\0')) throw new AiError('upstream')
    length += content.length
    if (length > GENERATION_LIMITS.result) throw new AiError('truncated')
    if (content.trim()) nonempty = true
    pending += content
    const prefix = safePrefix(pending, secrets)
    if (prefix) yield pending.slice(0, prefix)
    pending = pending.slice(prefix)
  }
}
