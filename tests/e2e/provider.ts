import type { Page } from '@playwright/test'
import { test as base, expect, withArchive } from './studio.js'

export const generationRoute = '/api/v1/ai/generate'
export const model = 'mock-writer'
export const alternate = 'mock-deepseek'
const sentinel = 'local-only-inkloom-test-sentinel'
const encoder = new TextEncoder()

// Stub only the transport. The production HTTP handler, provider selection,
// SSE decoder and NDJSON stream run as usual. Nothing is forwarded to a model.
class Reply {
  #stream!: ReadableStreamDefaultController<Uint8Array>
  readonly body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      this.#stream = controller
    },
    cancel: () => {
      this.cancelled = true
    },
  })
  cancelled = false
  readonly payload: Record<string, unknown>
  readonly signal: AbortSignal | null

  constructor(init: RequestInit) {
    this.signal = init.signal ?? null
    this.payload = JSON.parse(String(init.body))
  }

  send(text: string) {
    const chunk = { choices: [{ delta: { content: text }, finish_reason: null }] }
    const bytes = encoder.encode(`data: ${JSON.stringify(chunk)}\r\n\r\n`)
    // Break inside a multibyte glyph, not just between SSE events.
    const part = bytes.findIndex((code) => code > 127) + 1
    if (part > 0) this.#stream.enqueue(bytes.slice(0, part))
    this.#stream.enqueue(bytes.slice(part))
  }

  finish() {
    this.#stream.enqueue(
      encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'),
    )
    this.#stream.close()
  }

  disconnect() {
    this.#stream.error(new Error(`simulated upstream interruption: ${sentinel}`))
  }
}

class FakeProvider {
  readonly calls: Reply[] = []
  readonly faults: string[] = []
  readonly posts: string[] = []
  nextStatus = 200

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const reply = new Reply(init)
    const secondary = reply.payload.model === alternate
    const expectedURL = secondary
      ? 'https://api.deepseek.com/chat/completions'
      : 'https://api.openai.com/v1/chat/completions'
    const expectedKey = secondary ? `${sentinel}-alternate` : sentinel
    if (
      url !== expectedURL ||
      init.method !== 'POST' ||
      new Headers(init.headers).get('authorization') !== `Bearer ${expectedKey}`
    ) {
      this.faults.push('Unexpected model, method or test credential')
      throw new Error('Unexpected test transport')
    }
    this.calls.push(reply)
    const status = this.nextStatus
    this.nextStatus = 200
    if (status !== 200)
      return Response.json(
        { error: { message: `private upstream detail ${sentinel}` } },
        { status },
      )
    return new Response(reply.body, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    })
  }

  async request(n = 1) {
    await expect.poll(() => this.calls.length).toBe(n)
    const call = this.calls[n - 1]
    if (!call) throw new Error('Missing model request')
    return call
  }
}

type AssistedStudio = { page: Page; provider: FakeProvider }

export const test = base.extend<{ ai: AssistedStudio; configured: boolean }>({
  configured: [true, { option: true }],
  ai: async ({ page, configured }, use) => {
    const provider = new FakeProvider()
    const env: Record<string, string> = configured
      ? {
          INKLOOM_OPENAI_API_KEY: sentinel,
          INKLOOM_OPENAI_MODEL: model,
          INKLOOM_DEEPSEEK_API_KEY: `${sentinel}-alternate`,
          INKLOOM_DEEPSEEK_MODEL: alternate,
        }
      : {}
    const leaks: string[] = []
    const checks: Promise<void>[] = []
    page.on('response', (res) => {
      if (res.url().endsWith('/api/v1/ai/providers')) {
        checks.push(
          res
            .text()
            .then((text) => {
              if (text.includes(sentinel)) leaks.push('provider listing')
            })
            .catch(() => {}),
        )
      }
    })
    page.on('request', (req) => {
      if (req.url().endsWith(generationRoute)) provider.posts.push(req.postData() ?? '')
      if (JSON.stringify([req.url(), req.headers(), req.postData()]).includes(sentinel))
        leaks.push('request')
    })
    page.on('console', (line) => {
      if (line.text().includes(sentinel)) leaks.push('console')
    })
    // Persistent state is scoped to this new browser context and synthetic data.
    await withArchive(
      page,
      ':memory:',
      async () => {
        await use({ page, provider })
        const storage = await page.context().storageState({ indexedDB: true })
        const session = await page.evaluate(() => JSON.stringify(sessionStorage))
        rejectSecrets([storage, session, await page.content()])
        await Promise.all(checks)
        expect(leaks).toEqual([])
        expect(provider.faults).toEqual([])
      },
      { env, fetch: provider.fetch },
    )
  },
})

export function rejectSecrets(data: unknown) {
  expect(JSON.stringify(data)).not.toContain(sentinel)
}
