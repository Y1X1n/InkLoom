import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { aiRequestSchema } from '@inkloom/shared'
import { readCompletion } from './decoder.js'
import { AiError, type AiFailure } from './errors.js'
import { type AiRuntime, configureProviders } from './providers.js'

export type { AiRuntime } from './providers.js'

type Event =
  { type: 'delta'; text: string } | { type: 'done' } | { type: 'error'; error: AiFailure }

function serialize(event: Event) {
  return `${JSON.stringify(event)}\n`
}

function parse(body: string) {
  try {
    return aiRequestSchema.parse(JSON.parse(body))
  } catch {
    throw new AiError('invalid_request')
  }
}

export function createGateway(runtime: AiRuntime) {
  const { settings, connect } = configureProviders(runtime)
  const timeoutMs = Math.min(runtime.timeoutMs ?? 120_000, 120_000)
  const recent = new Map<string, number>()
  let busy = false

  function claim(requestId: string) {
    if (busy) throw new AiError('busy')
    const now = Date.now()
    for (const [key, time] of recent) {
      if (now - time >= 600_000) recent.delete(key)
    }
    if (recent.has(requestId)) throw new AiError('duplicate')
    if (recent.size >= 512) throw new AiError('rate_limited')
    recent.set(requestId, now)
    busy = true
  }

  function configure(raw: string) {
    if (busy) throw new AiError('busy')
    settings.configure(raw)
  }
  function clear(raw: string) {
    if (busy) throw new AiError('busy')
    settings.clear(raw)
  }
  async function generate(raw: string, res: ServerResponse, probe = false) {
    const request = probe ? settings.probe(raw) : parse(raw)
    if (res.destroyed) return
    settings.current(request.provider, request.configId)
    const secrets = settings.secrets()
    claim(request.requestId)
    const controller = new AbortController()
    const { signal } = controller
    const disconnected = () => controller.abort()
    const timedOut = () => controller.abort(new AiError('timeout'))
    res.once('close', disconnected)
    const timer = setTimeout(timedOut, probe ? Math.min(timeoutMs, 25000) : timeoutMs)
    const handshake = setTimeout(timedOut, 15_000)
    try {
      const body = await connect(request, signal)
      clearTimeout(handshake)
      signal.throwIfAborted()
      if (probe) {
        // Consume a fixed, short test completion privately. No manuscript or response is returned.
        for await (const _ of readCompletion(body, signal, secrets)) signal.throwIfAborted()
        signal.throwIfAborted()
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true }))
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders()
      for await (const text of readCompletion(body, signal, secrets)) {
        signal.throwIfAborted()
        if (!res.write(serialize({ type: 'delta', text }))) await once(res, 'drain', { signal })
      }
      signal.throwIfAborted()
      res.end(serialize({ type: 'done' }))
    } catch (err) {
      if (res.destroyed || res.writableEnded) return
      const reason: unknown = signal.aborted ? signal.reason : err
      const failure = reason instanceof AiError ? reason : new AiError('upstream')
      if (!res.headersSent) throw failure
      res.end(serialize({ type: 'error', error: failure.code }))
    } finally {
      clearTimeout(handshake)
      clearTimeout(timer)
      res.off('close', disconnected)
      busy = false
    }
  }
  return { status: settings.status, generate, configure, clear }
}
