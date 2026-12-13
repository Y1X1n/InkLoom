import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { test as base, expect, type Page } from '@playwright/test'

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

// Serve only the build's static files. Each test gets a private origin, not a
// previously running author workspace, a real database or a model gateway.
function staticApp() {
  const files = new Map<string, { body: Buffer; mime: string }>()
  function collect(folder: string, url: string) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const key = url + encodeURIComponent(entry.name)
      const path = join(folder, entry.name)
      const mime = contentTypes[extname(entry.name)]
      if (entry.isDirectory()) collect(path, `${key}/`)
      else if (entry.isFile() && mime) files.set(key, { body: readFileSync(path), mime })
    }
  }
  collect(resolve('apps/web/dist'), '/')
  if (!files.has('/index.html')) throw new Error('Run pnpm build before the browser tests.')

  return createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const file = files.get(path === '/' ? '/index.html' : path)
    if (!file || req.method !== 'GET') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': file.mime, 'Cache-Control': 'no-store' }).end(file.body)
  })
}

async function openStudio(page: Page, origin: string, use: (page: Page) => Promise<void>) {
  const context = page.context()
  const errors: string[] = []
  context.on('weberror', (error) => errors.push(error.error().message))
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || url.protocol === 'data:') {
      await route.continue()
    } else {
      errors.push(`Unexpected external request: ${url.origin}`)
      await route.abort('blockedbyclient')
    }
  })
  await page.goto(origin)
  await use(page)
  expect(errors, 'No uncaught browser errors or external calls in offline mode').toEqual([])
}

async function serve(
  app: ReturnType<typeof createServer>,
  page: Page,
  use: (page: Page) => Promise<void>,
) {
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  try {
    const address = app.address()
    if (!address || typeof address === 'string') throw new Error('Cannot start a local test origin')
    await openStudio(page, `http://127.0.0.1:${address.port}`, use)
  } finally {
    const closed = once(app, 'close')
    app.close()
    app.closeAllConnections()
    await closed
  }
}

type TestGateway = {
  env: Record<string, string>
  fetch: (url: string, init: RequestInit) => Promise<Response>
}

export async function withArchive(
  page: Page,
  file: string,
  use: (page: Page) => Promise<void>,
  // A live server for snapshots must never inherit real provider credentials.
  gateway: TestGateway = {
    env: {},
    fetch: async () => {
      throw new Error('No provider configured in the offline fixture')
    },
  },
) {
  const { createInkLoomServer } = await import('../../apps/server/src/http.js')
  const { SnapshotArchive } = await import('../../apps/server/src/repositories/archive.js')
  const archive = new SnapshotArchive(file)
  try {
    await serve(createInkLoomServer(archive, resolve('apps/web/dist'), gateway), page, use)
  } finally {
    archive.close()
  }
}

export const test = base.extend<{ studio: Page; freshReader: Page }>({
  studio: async ({ page }, use) => {
    await serve(staticApp(), page, use)
  },
  freshReader: async ({ browser, studio }, use) => {
    // Unlike opening a second tab, a new context does not share the book's database.
    const clean = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      locale: 'zh-CN',
      serviceWorkers: 'block',
    })
    try {
      await openStudio(await clean.newPage(), new URL(studio.url()).origin, use)
    } finally {
      await clean.close()
    }
  },
})

export { expect }
