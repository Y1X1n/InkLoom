import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { LIMITS } from '@inkloom/shared'
import { AiError } from './ai/errors.js'
import { type AiRuntime, createGateway } from './ai/gateway.js'
import type { SnapshotArchive } from './repositories/archive.js'
import { InvalidSnapshot, restoreSnapshot, saveSnapshot } from './services/snapshots.js'
import { loadWebsite } from './static.js'

const base = '/api/v1/snapshots'
const ai = '/api/v1/ai/'

class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(reason)
  }
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function id(value: string) {
  const n = Number(value)
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(n)) throw new RequestError(400, 'bad_id')
  return n
}

async function readBody(req: IncomingMessage, limit: number = LIMITS.backup) {
  if (
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '') ||
    req.headers['content-encoding']
  )
    throw new RequestError(415, 'expect_json')

  const chunks: Buffer[] = []
  let size = 0
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413, 'too_large')
  // Keep the socket open long enough to send a 413 instead of a connection error.
  for await (const data of req.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
    size += chunk.length
    if (size > limit) throw new RequestError(413, 'too_large')
    chunks.push(chunk)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw new RequestError(400, 'invalid_encoding')
  }
}

function guard(req: IncomingMessage, session: string) {
  const host = `127.0.0.1:${req.socket.localPort}`
  const site = req.headers['sec-fetch-site']
  const origin = req.headers.origin
  // A cross-site navigation may open the app, but it cannot read backups or invoke a model.
  const landing =
    req.method === 'GET' &&
    req.headers['sec-fetch-mode'] === 'navigate' &&
    req.headers['sec-fetch-dest'] === 'document' &&
    (req.url === '/' || req.url === '/index.html')
  if (
    req.socket.localAddress !== '127.0.0.1' ||
    req.socket.remoteAddress !== '127.0.0.1' ||
    req.headers.host !== host ||
    (!landing && site && site !== 'same-origin' && site !== 'none') ||
    (origin !== undefined && origin !== `http://${host}`)
  ) {
    throw new RequestError(403, 'local_only')
  }
  if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) {
    throw new RequestError(400, 'bad_request')
  }
  const url = new URL(req.url, `http://${host}`)
  if (url.pathname === base || url.pathname.startsWith(`${base}/`) || url.pathname.startsWith(ai)) {
    if (req.headers['x-inkloom-session'] !== session || (req.method === 'POST' && !origin)) {
      throw new RequestError(403, 'reload_session')
    }
  }
  return url
}

export function createInkLoomServer(
  archive: SnapshotArchive,
  directory: string,
  runtime: AiRuntime = { env: {} },
) {
  const gateway = createGateway(runtime)
  const session = randomBytes(32).toString('hex')
  const website = loadWebsite(directory, session)
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'",
    )
    try {
      const url = guard(req, session)
      if (url.pathname.startsWith(ai)) {
        if (url.search) throw new RequestError(400, 'invalid_request')
        if (url.pathname === `${ai}providers` && req.method === 'GET') {
          json(res, 200, { providers: gateway.status() })
          return
        }
        if (
          req.method === 'POST' &&
          (url.pathname === `${ai}configure` || url.pathname === `${ai}clear`)
        ) {
          const data = await readBody(req, 4096)
          if (res.destroyed) return
          if (url.pathname === `${ai}configure`) gateway.configure(data)
          else gateway.clear(data)
          json(res, 200, { providers: gateway.status() })
          return
        }
        if (req.method === 'POST' && url.pathname === `${ai}test`) {
          await gateway.generate(await readBody(req, 4096), res, true)
          return
        }
        if (url.pathname === `${ai}generate` && req.method === 'POST') {
          await gateway.generate(await readBody(req, 256 * 1024), res)
          return
        }
        throw new RequestError(404, 'not_found')
      }
      if (req.method === 'POST' && url.pathname === base) {
        const result = saveSnapshot(archive, await readBody(req))
        json(res, result.created ? 201 : 200, result)
        return
      }
      if (req.method !== 'GET') throw new RequestError(405, 'method_not_allowed')
      if (url.pathname === '/api/v1/health') {
        json(res, 200, { ok: true, storage: 'sqlite' })
        return
      }
      if (url.pathname === base) {
        const value = url.searchParams.get('before')
        json(res, 200, archive.page(value === null ? Number.MAX_SAFE_INTEGER : id(value)))
        return
      }
      if (url.pathname.startsWith(`${base}/`)) {
        const project = restoreSnapshot(archive, id(url.pathname.slice(base.length + 1)))
        if (!project) throw new RequestError(404, 'not_found')
        json(res, 200, project)
        return
      }
      const file = website(url.pathname)
      if (!file) throw new RequestError(404, 'not_found')
      res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.content.length })
      res.end(file.content)
    } catch (err) {
      if (res.headersSent || res.destroyed) return
      if (!req.complete) res.setHeader('Connection', 'close')
      if (err instanceof AiError) json(res, err.status, { error: err.code })
      else if (err instanceof InvalidSnapshot) json(res, 422, { error: 'invalid_project' })
      else if (err instanceof RequestError) json(res, err.status, { error: err.reason })
      else json(res, 500, { error: 'archive_unavailable' })
    }
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 30_000
  return server
}
