import { once } from 'node:events'
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { backupProject, createDemoProject, createProject, updateNode } from '@inkloom/core'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createInkLoomServer } from '../src/http.js'
import { SnapshotArchive } from '../src/repositories/archive.js'
import { restoreSnapshot, saveSnapshot } from '../src/services/snapshots.js'

const work = fileURLToPath(new URL('../../../.work', import.meta.url))
let local: string

beforeEach(() => {
  mkdirSync(work, { recursive: true })
  if (lstatSync(work).isSymbolicLink()) throw new Error('Refusing to write outside this project')
  local = mkdtempSync(join(work, 'archive-test-'))
})

afterEach(() => {
  if (
    local &&
    dirname(realpathSync(local)) === realpathSync(work) &&
    resolve(local) === realpathSync(local)
  ) {
    rmSync(local, { recursive: true })
  }
})

describe('versioned SQLite backups', () => {
  test('persists both branches across restarts and deduplicates byte-identical versions', () => {
    const path = join(local, 'archive.sqlite')
    let archive = new SnapshotArchive(path)
    try {
      const first = createDemoProject()
      const second = updateNode(first, 'harbor', { contentMd: '换成另一封回信。\n\n保留空行。' })
      expect(saveSnapshot(archive, backupProject(first))).toMatchObject({
        created: true,
        snapshot: { id: 1 },
      })
      expect(saveSnapshot(archive, backupProject(second))).toMatchObject({
        created: true,
        snapshot: { id: 2 },
      })
      expect(saveSnapshot(archive, JSON.stringify(first, null, 2))).toMatchObject({
        created: false,
        snapshot: { id: 1 },
      })
      archive.close()
      archive = new SnapshotArchive(path)
      expect(restoreSnapshot(archive, 1)).toEqual(first)
      expect(restoreSnapshot(archive, 2)).toEqual(second)
      expect(restoreSnapshot(archive, 55)).toBeNull()
    } finally {
      archive.close()
    }
  })

  test('paginates by stable newest-first cursors, excluding manuscript content', () => {
    const archive = new SnapshotArchive(':memory:')
    try {
      for (let i = 0; i < 24; i++)
        saveSnapshot(archive, backupProject(createProject({ id: 'k', title: `第${i}卷` })))
      const first = archive.page(100)
      expect(first.items).toHaveLength(20)
      expect(first.next).toBe(5)
      expect(first.items[0]).toEqual({
        id: 24,
        projectId: 'k',
        title: '第23卷',
        nodeCount: 1,
        savedAt: expect.any(String),
        bytes: expect.any(Number),
      })
      saveSnapshot(archive, backupProject(createProject({ id: 'm', title: '后来的一部作品' })))
      const rest = archive.page(first.next ?? 0)
      expect(rest.next).toBeNull()
      expect(rest.items.map((x) => x.id)).toEqual([4, 3, 2, 1])
    } finally {
      archive.close()
    }
  })

  test('declines unrelated SQLite files and never overwrites a damaged payload', () => {
    const path = join(local, 'archive.sqlite')
    const other = new DatabaseSync(path)
    other.exec('CREATE TABLE existing (value TEXT)')
    other.close()
    expect(() => new SnapshotArchive(path)).toThrow('Unknown archive format')
    const good = join(local, 'own.sqlite')
    const db = new SnapshotArchive(good)
    try {
      const project = backupProject(createDemoProject())
      saveSnapshot(db, project)
      const damaged = new DatabaseSync(good)
      damaged.exec("UPDATE snapshots SET payload='bad data'")
      damaged.close()
      expect(() => restoreSnapshot(db, 1)).toThrow('verification')
      expect(() => saveSnapshot(db, project)).toThrow('verification')
    } finally {
      db.close()
    }
  })
})

describe('loopback archive HTTP service', () => {
  async function withServer(run: (url: string, session: string) => Promise<void>) {
    const archive = new SnapshotArchive(':memory:')
    writeFileSync(join(local, 'index.html'), '<html lang="zh"><head></head><body></body></html>')
    mkdirSync(join(local, 'assets'))
    writeFileSync(join(local, 'assets', 'app.js'), '/* compiled code */')
    writeFileSync(join(local, 'manuscript.json'), 'private')
    writeFileSync(join(local, 'unused.js'), 'unpublished')
    const server = createInkLoomServer(archive, local).listen(0, '127.0.0.1')
    try {
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing server address')
      const url = `http://127.0.0.1:${address.port}`
      const response = await fetch(url)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('content-security-policy')).toContain("connect-src 'self'")
      const session = (await response.text()).match(
        /name="inkloom-session" content="([a-f0-9]{64})"/,
      )?.[1]
      if (!session) throw new Error('Missing application marker')
      await run(url, session)
    } finally {
      server.closeAllConnections()
      server.close()
      archive.close()
    }
  }

  test('serves only public assets and binds a browser session to the local origin', async () => {
    await withServer(async (url, session) => {
      expect((await fetch(`${url}/assets/app.js`)).headers.get('content-type')).toContain(
        'javascript',
      )
      expect((await fetch(`${url}/manuscript.json`)).status).toBe(404)
      expect((await fetch(`${url}/unused.js`)).status).toBe(404)
      expect((await fetch(`${url}/api/v1/health`)).status).toBe(200)
      const api = `${url}/api/v1/snapshots`
      expect((await fetch(api)).status).toBe(403)
      const headers = { 'X-Inkloom-Session': session }
      expect(
        (await fetch(api, { headers: { ...headers, Origin: 'https://unrelated.invalid' } })).status,
      ).toBe(403)
      expect(
        (await fetch(api, { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } })).status,
      ).toBe(403)
      expect((await fetch(api, { headers, method: 'POST', body: '{}' })).status).toBe(403)
      expect((await fetch(api, { headers, method: 'DELETE' })).status).toBe(405)
      expect((await fetch(`${api}?before=0`, { headers })).status).toBe(400)
      expect((await fetch(`${api}/1`, { headers })).status).toBe(404)
    })
  })

  test('validates incoming structure, preserves older revisions, and never echoes invalid input', async () => {
    await withServer(async (url, session) => {
      const api = `${url}/api/v1/snapshots`
      const headers = {
        'X-Inkloom-Session': session,
        'Content-Type': 'application/json',
        Origin: url,
      }
      const post = (body: string) => fetch(api, { headers, method: 'POST', body })
      const project = createDemoProject()
      const broken = { ...project, mainHeadId: 'missing', title: 'do-not-echo-this-title' }
      for (const body of [
        JSON.stringify(broken),
        JSON.stringify({ ...project, providerKey: 'excluded' }),
        '{',
      ]) {
        const result = await post(body)
        expect(result.status).toBe(422)
        expect(await result.json()).toEqual({ error: 'invalid_project' })
      }
      const nonJson = await fetch(api, {
        headers: { ...headers, 'Content-Type': 'text/plain' },
        method: 'POST',
        body: 'test',
      })
      expect(nonJson.status).toBe(415)
      const malformed = await fetch(api, {
        headers,
        method: 'POST',
        body: new Uint8Array([0xff, 0xfe, 0]),
      })
      expect(malformed.status).toBe(400)
      expect(await malformed.json()).toEqual({ error: 'invalid_encoding' })
      expect((await post(backupProject(project))).status).toBe(201)
      expect((await post(backupProject(project))).status).toBe(200)
      expect(await (await fetch(`${api}/1`, { headers })).json()).toEqual(project)
      const index = await (await fetch(api, { headers })).json()
      expect(index.items).toHaveLength(1)
      expect(index.items[0]).not.toHaveProperty('payload')
    })
  })
})
