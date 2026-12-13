import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { AiRuntime } from '../src/ai/gateway.js'
import { createInkLoomServer } from '../src/http.js'
import { SnapshotArchive } from '../src/repositories/archive.js'

// These are synthetic canaries. No test reads the operator's environment or uses the network
// except HTTP over a fresh loopback listener. Even an unexpected upstream call hits a stub.
const key = 'fixture-only-openai-canary'
const other = 'fixture-only-deepseek-canary'
const env = {
  INKLOOM_OPENAI_API_KEY: key,
  INKLOOM_OPENAI_MODEL: 'writing-fixture',
  INKLOOM_DEEPSEEK_API_KEY: other,
  INKLOOM_DEEPSEEK_MODEL: 'alternate-fixture',
}
const messages = [
  { role: 'system', content: '只给出草稿。' },
  { role: 'user', content: '请续写：夜里，灯灭了。' },
]
function plan(provider = 'openai') {
  return { requestId: randomUUID(), task: 'continue', provider, messages, maxOutputTokens: 500 }
}
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()))
})

async function open(
  send: NonNullable<AiRuntime['fetch']>,
  settings: AiRuntime['env'] = env,
  timeoutMs = 3000,
) {
  const storage = new SnapshotArchive(':memory:')
  const directory = fileURLToPath(new URL('../../web/', import.meta.url))
  const server = createInkLoomServer(storage, directory, { env: settings, fetch: send, timeoutMs })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanups.push(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
    expect(storage.page(Number.MAX_SAFE_INTEGER).items).toEqual([])
    storage.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test address')
  const origin = `http://127.0.0.1:${address.port}`
  const shell = await (await fetch(origin)).text()
  const session = shell.match(/name="inkloom-session" content="([a-f0-9]+)"/)?.[1]
  if (!session) throw new Error('Missing test session')
  const endpoint = `${origin}/api/v1/ai/`
  const headers = {
    Origin: origin,
    'X-Inkloom-Session': session,
    'Content-Type': 'application/json',
  }
  const generate = (body: unknown = plan(), options: RequestInit = {}) =>
    fetch(`${endpoint}generate`, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
      ...options,
    })
  const list = () => fetch(`${endpoint}providers`, { headers })
  return { generate, list, headers, endpoint }
}

function event(delta: unknown, finish_reason: string | null = null) {
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\r\n\r\n`
}
const end = 'data: [DONE]\r\n\r\n'
const finish = event({}, 'stop') + end
function sse(body: BodyInit) {
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
}
async function frames(r: Response) {
  expect(r.status).toBe(200)
  expect(r.headers.get('content-type')).toContain('application/x-ndjson')
  const raw = await r.text()
  expect(raw).not.toContain(key)
  expect(raw).not.toContain(other)
  return raw
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

describe('local model gateway', () => {
  test('rejects overlap, forwards a cancel mid-stream, then accepts a fresh request', async () => {
    const aborted = vi.fn()
    const cancelled = vi.fn()
    let started = false
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      if (started) return sse(event({ content: '另一个草稿' }) + finish)
      started = true
      init.signal?.addEventListener('abort', aborted, { once: true })
      return sse(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(Buffer.from(event({ content: '未完成' })))
          },
          cancel() {
            cancelled()
          },
        }),
      )
    })
    const { generate } = await open(send)
    const controller = new AbortController()
    const r = await generate(plan(), { signal: controller.signal })
    const reader = r.body?.getReader()
    if (!reader) throw new Error('No response stream')
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toContain('未完成')
    expect(await (await generate()).json()).toEqual({ error: 'busy' })
    expect(send).toHaveBeenCalledTimes(1)
    controller.abort()
    await vi.waitFor(() => {
      expect(aborted).toHaveBeenCalledOnce()
      expect(cancelled).toHaveBeenCalledOnce()
    })
    expect(await frames(await generate())).toEqual([
      { type: 'delta', text: '另一个草稿' },
      { type: 'done' },
    ])
    expect(send).toHaveBeenCalledTimes(2)
  })

  test('stops a silent upstream during connection and after response headers', async () => {
    let connected = false
    const aborted = vi.fn()
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      init.signal?.addEventListener('abort', aborted, { once: true })
      if (!connected) {
        connected = true
        return new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('not public')), {
            once: true,
          })
        })
      }
      return sse(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(Buffer.from(event({ content: '开头' })))
          },
        }),
      )
    })
    const { generate } = await open(send, env, 150)
    const first = await generate()
    expect(first.status).toBe(504)
    expect(await first.json()).toEqual({ error: 'timeout' })
    expect(await frames(await generate())).toEqual([
      { type: 'delta', text: '开头' },
      { type: 'error', error: 'timeout' },
    ])
    expect(aborted).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledTimes(2)
  })

  test('does not wait forever for a transport that ignores a stop signal', async () => {
    let stale: (r: Response) => void = () => {}
    let first = true
    const send = vi.fn(async () => {
      if (first) {
        first = false
        return new Promise<Response>((resolve) => {
          stale = resolve
        })
      }
      return sse(event({ content: 'fresh' }) + finish)
    })
    const api = await open(send, env, 160)
    expect(await (await api.generate()).json()).toEqual({ error: 'timeout' })
    const cancelled = vi.fn()
    stale(
      sse(
        new ReadableStream({
          cancel: () => {
            cancelled()
          },
        }),
      ),
    )
    expect(await frames(await api.generate())).toEqual([
      { type: 'delta', text: 'fresh' },
      { type: 'done' },
    ])
    expect(cancelled).toHaveBeenCalledOnce()
  })

  test('disconnect before upstream headers aborts exactly the in-progress request', async () => {
    const aborted = vi.fn()
    const send = vi.fn(
      async (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener(
            'abort',
            () => {
              aborted()
              reject(new Error('cancelled'))
            },
            { once: true },
          )
        }),
    )
    const { generate } = await open(send)
    const controller = new AbortController()
    const pending = generate(plan(), { signal: controller.signal }).catch(() => null)
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    controller.abort()
    expect(await pending).toBeNull()
    await vi.waitFor(() => expect(aborted).toHaveBeenCalledOnce())
  })

  test('does not discover models by sending a prompt or reveal incomplete credentials', async () => {
    const send = vi.fn(async () => new Response())
    const api = await open(send, {
      ...env,
      INKLOOM_OPENAI_MODEL: other,
      INKLOOM_DEEPSEEK_API_KEY: 'bad\ncredential',
      INKLOOM_DEEPSEEK_MODEL: 'sk-hidden',
      INKLOOM_OPENAI_API_KEY: other,
    })
    const list = await api.list()
    expect(list.headers.get('cache-control')).toBe('no-store')
    expect(await list.json()).toEqual({
      providers: [
        { id: 'openai', model: null, configured: false },
        { id: 'deepseek', model: null, configured: false },
      ],
    })
    expect(await (await api.generate()).json()).toEqual({ error: 'not_configured' })
    expect(send).not.toHaveBeenCalled()
  })

  test('requires the local session, exact origin and strict bounded JSON before contacting a model', async () => {
    const send = vi.fn(async () => new Response())
    const { generate, endpoint, headers } = await open(send)
    expect((await fetch(`${endpoint}providers`)).status).toBe(403)
    for (const changed of [
      { ...headers, Origin: 'https://unrelated.invalid' },
      { ...headers, Origin: 'null' },
      { ...headers, 'X-Inkloom-Session': 'stale-session' },
      { ...headers, 'Sec-Fetch-Site': 'cross-site' },
      { 'X-Inkloom-Session': headers['X-Inkloom-Session'] },
    ])
      expect((await generate(plan(), { headers: changed })).status).toBe(403)
    expect(
      (await generate(plan(), { headers: { ...headers, 'Content-Type': 'text/plain' } })).status,
    ).toBe(415)
    expect((await generate('z'.repeat(256 * 1024 + 1))).status).toBe(413)
    for (const payload of [
      '{',
      plan('custom'),
      { ...plan(), model: 'override' },
      { ...plan(), project: { title: 'other' } },
      { ...plan(), url: 'https://unrelated.invalid' },
      { ...plan(), maxOutputTokens: 4097 },
      { ...plan(), messages: [...messages, ...messages] },
      { ...plan(), messages: [messages[0], { role: 'user', content: key }] },
      { ...plan(), messages: [messages[0], { role: 'user', content: '稿'.repeat(48000) }] },
    ])
      expect(await (await generate(payload)).json()).toEqual({ error: 'invalid_request' })
    expect(send).not.toHaveBeenCalled()
  })

  test.each(['openai', 'deepseek'])(
    'streams %s across split UTF-8 and CRLF with only approved fields',
    async (provider) => {
      const raw =
        ': keepalive\r\n\r\n' +
        event({ role: 'assistant', content: null }) +
        event({ reasoning_content: 'not-for-the-editor' }) +
        event({ content: '月色🌙' }) +
        event({ content: '\n落下。' }) +
        event({}, 'stop') +
        'data: {"choices":[],\n' +
        'data: "usage":{}}\n\n' +
        end
      const send = vi.fn(async (_url: string, _init: RequestInit) =>
        sse(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const byte of Buffer.from(raw)) controller.enqueue(Uint8Array.of(byte))
              controller.close()
            },
          }),
        ),
      )
      const settings = { ...env }
      const { generate, list } = await open(send, settings)
      settings.INKLOOM_OPENAI_API_KEY = ''
      expect(await (await list()).json()).toEqual({
        providers: [
          { id: 'openai', model: env.INKLOOM_OPENAI_MODEL, configured: true },
          { id: 'deepseek', model: env.INKLOOM_DEEPSEEK_MODEL, configured: true },
        ],
      })
      const request = plan(provider)
      expect(await frames(await generate(request))).toEqual([
        { type: 'delta', text: '月色🌙' },
        { type: 'delta', text: '\n落下。' },
        { type: 'done' },
      ])
      expect(await (await generate(request)).json()).toEqual({ error: 'duplicate' })
      expect(send).toHaveBeenCalledOnce()
      const call = send.mock.calls[0]
      if (!call) throw new Error('No upstream request')
      const [url, init] = call
      const primary = provider === 'openai'
      expect(url).toBe(
        primary
          ? 'https://api.openai.com/v1/chat/completions'
          : 'https://api.deepseek.com/chat/completions',
      )
      expect(init).toMatchObject({
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      })
      expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${primary ? key : other}`)
      expect(JSON.parse(String(init.body))).toEqual({
        model: primary ? env.INKLOOM_OPENAI_MODEL : env.INKLOOM_DEEPSEEK_MODEL,
        messages,
        stream: true,
        ...(primary
          ? { max_completion_tokens: 500, store: false }
          : { max_tokens: 500, thinking: { type: 'disabled' } }),
      })
    },
  )

  test('does not surface upstream error bodies, redirects, tokens or credentials', async () => {
    const responses = [401, 403, 402, 404, 429, 500, 307, 200]
    const send = vi.fn(async () => {
      const status = responses.shift()
      if (!status) throw new Error(key)
      return new Response(key, {
        status,
        headers: { Location: 'https://unrelated.invalid', 'Content-Type': 'application/json' },
      })
    })
    const { generate } = await open(send)
    for (const code of [
      'unauthorized',
      'unauthorized',
      'insufficient_balance',
      'model_unavailable',
      'rate_limited',
      'upstream',
      'upstream',
      'upstream',
      'upstream',
    ]) {
      const result = await generate()
      expect(result.headers.get('location')).toBeNull()
      expect(await result.json()).toEqual({ error: code })
    }
    expect(send).toHaveBeenCalledTimes(9)
  })

  test('only a completed, nonblank, plain-text stream may be accepted', async () => {
    let raw = ''
    const { generate } = await open(async () => sse(raw))
    const cases = [
      [finish, 'empty'],
      [event({ content: ' ' }) + finish, 'empty'],
      [event({ content: '草稿' }), 'truncated'],
      [event({ content: '草稿' }) + end, 'truncated'],
      [event({}, 'length') + end, 'truncated'],
      [event({}, 'content_filter') + end, 'refused'],
      [event({ refusal: 'details' }) + finish, 'refused'],
      [event({ tool_calls: [{}] }) + finish, 'upstream'],
      ['data: not JSON\n\n', 'upstream'],
      [event({ content: key.slice(0, 8) }) + event({ content: key.slice(8) }) + finish, 'upstream'],
      [event({ content: '文'.repeat(32001) }) + finish, 'truncated'],
      [`data: ${'x'.repeat(131073)}\n\n`, 'truncated'],
    ] as const
    for (const [value, error] of cases) {
      raw = value
      const result = await frames(await generate())
      expect(result.at(-1)).toEqual({ type: 'error', error })
      expect(result).not.toContainEqual({ type: 'done' })
    }
  })
})
