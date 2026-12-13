import { readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'

const types: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

export type StaticFile = { type: string; content: Buffer }

export function loadWebsite(directory: string, session: string) {
  const root = realpathSync(directory)
  function read(path: string) {
    const absolute = realpathSync(join(root, path))
    if (relative(root, absolute).replaceAll('\\', '/') !== path || !statSync(absolute).isFile()) {
      throw new Error('Invalid static asset')
    }
    return readFileSync(absolute)
  }
  const raw = read('index.html').toString('utf8')
  if (!raw.includes('</head>')) throw new Error('Missing application shell')
  const content = Buffer.from(
    raw.replace('</head>', `<meta name="inkloom-session" content="${session}"></head>`),
  )

  return (pathname: string): StaticFile | null => {
    if (pathname === '/' || pathname === '/index.html') {
      return { type: 'text/html; charset=utf-8', content }
    }
    if (pathname !== '/inkloom.svg' && !/^\/assets\/[a-zA-Z0-9_][\w.-]*\.[a-z0-9]+$/.test(pathname))
      return null
    const type = types[extname(pathname)]
    if (!type) return null
    try {
      return { type, content: read(pathname.slice(1)) }
    } catch {
      return null
    }
  }
}
