import { existsSync, lstatSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInkLoomServer } from './http.js'
import { SnapshotArchive } from './repositories/archive.js'

const webDir = fileURLToPath(new URL('../../web/dist/', import.meta.url))
const dataDir = fileURLToPath(new URL('../../../data/', import.meta.url))
const port = Number(process.env.INKLOOM_PORT ?? 13722)

function start() {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Invalid port')
  }
  if (!existsSync(join(webDir, 'index.html'))) throw new Error('No web build')
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  if (lstatSync(dataDir).isSymbolicLink()) throw new Error('Unexpected storage path')
  const filename = join(dataDir, 'inkloom.sqlite')
  for (const item of [filename, `${filename}-wal`, `${filename}-shm`, `${filename}-journal`]) {
    const stat = lstatSync(item, { throwIfNoEntry: false })
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Unexpected archive file')
  }

  const archive = new SnapshotArchive(filename)
  const server = createInkLoomServer(archive, webDir, { env: process.env })
  server.once('error', () => {
    console.error('无法启动本机服务。请检查端口是否被占用，或设置 INKLOOM_PORT 后重试。')
    archive.close()
    process.exitCode = 1
  })
  const close = () => {
    // Stop in-flight model requests on shutdown instead of waiting for generation to finish.
    server.close(() => archive.close())
    server.closeAllConnections()
  }
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
  server.listen(port, '127.0.0.1', () => {
    console.info(`InkLoom · http://127.0.0.1:${port} · 仅本机访问，按 Ctrl+C 退出。`)
  })
}

try {
  start()
} catch {
  console.error('启动失败。请先运行 pnpm build，确认 data 目录可写，端口为 1024–65535。')
  process.exitCode = 1
}
