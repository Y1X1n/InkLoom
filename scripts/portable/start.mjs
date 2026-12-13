import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const host = '127.0.0.1'
const port = 13721
const authority = `${host}:${port}`
const origin = `http://${authority}`

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

// No filesystem access on request: serve only the build's verified, bounded asset map.
export function allowedAsset(name) {
  return (
    name === 'index.html' ||
    name === 'inkloom.svg' ||
    (/^assets\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name) &&
      extname(name) !== '.html' &&
      Object.hasOwn(contentTypes, extname(name)))
  )
}

function readBounded(root, name, budget) {
  const path = join(root, name)
  if (relative(root, realpathSync(path)).replaceAll('\\', '/') !== name) {
    throw new Error('Unexpected link in bundle')
  }
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > budget) throw new Error('Invalid bundle file')
  return readFileSync(path)
}

export function loadBundle(directory) {
  const root = realpathSync(directory)
  const { revision, assets } = JSON.parse(
    readBounded(root, 'manifest.json', 128 * 1024).toString('utf8'),
  )
  if (
    typeof revision !== 'string' ||
    !/^([a-f0-9]{40}|preview)$/.test(revision) ||
    !assets ||
    typeof assets !== 'object' ||
    Array.isArray(assets) ||
    Object.keys(assets).length > 256
  ) {
    throw new Error('Invalid release metadata')
  }
  const files = new Map()
  let remaining = 64 * 1024 * 1024
  for (const [name, hash] of Object.entries(assets)) {
    if (!allowedAsset(name)) throw new Error('Unexpected portable asset')
    const bytes = readBounded(root, `app/${name}`, remaining)
    remaining -= bytes.byteLength
    if (createHash('sha256').update(bytes).digest('hex') !== hash)
      throw new Error('Damaged portable asset')
    files.set(`/${name}`, { bytes, type: contentTypes[extname(name)] })
  }
  if (!files.has('/index.html')) throw new Error('Missing application shell')
  return { revision, files }
}

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; " +
    "img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; " +
    "base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
}

export function createWorkspace({ revision, files }) {
  return createServer((req, res) => {
    if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== origin)) {
      res.writeHead(403, headers).end()
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end()
      return
    }
    const path = req.url?.split('?')[0]
    const file = files.get(path === '/' ? '/index.html' : path)
    if (!file) {
      res.writeHead(404, headers).end()
      return
    }
    res.writeHead(200, {
      ...headers,
      'X-InkLoom-Revision': revision,
      'Content-Type': file.type,
      'Content-Length': file.bytes.length,
    })
    res.end(req.method === 'HEAD' ? undefined : file.bytes)
  })
}

function launch() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 13)) {
    console.error('请使用 Node.js 22.13.0 或更高版本。')
    process.exitCode = 1
    return
  }
  const bundle = loadBundle(dirname(fileURLToPath(import.meta.url)))
  const server = createWorkspace(bundle)
  server.once('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? '端口 13721 已在使用。请先关闭占用它的程序，墨织不会另开端口或连接已有服务。'
        : '墨织未能在本机启动，请检查本机回环网络权限。',
    )
    process.exitCode = 1
  })
  server.listen(port, host, () => {
    console.log(`墨织 · InkLoom   ${bundle.revision.slice(0, 12)}`)
    console.log(`${origin}/  请使用同一浏览器和个人资料，按 Ctrl+C 停止。`)
    if (process.platform === 'win32' && process.env.SystemRoot && process.argv.includes('--open')) {
      const browser = spawn(join(process.env.SystemRoot, 'explorer.exe'), [`${origin}/`], {
        windowsHide: true,
        stdio: 'ignore',
        detached: true,
      })
      browser.once('error', () => console.log('请在浏览器中打开以上本机地址。'))
      browser.unref()
    }
  })
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    launch()
  } catch {
    console.error('墨织文件缺失或校验失败。请重新解压完整的便携包，不要只复制启动文件。')
    process.exitCode = 1
  }
}
