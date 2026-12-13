import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { allowedAsset, createWorkspace, loadBundle } from './portable/start.mjs'

const sample = '<h1>墨织</h1>'
const sha = createHash('sha256').update(sample).digest('hex')

function fixture(t) {
  const root = realpathSync(process.cwd())
  const scratch = join(root, '.work')
  mkdirSync(scratch, { recursive: true })
  assert.equal(relative(root, realpathSync(scratch)), '.work')
  const directory = mkdtempSync(join(scratch, 'portable-test-'))
  t.after(() => {
    assert.equal(realpathSync(directory), directory)
    assert.match(relative(scratch, directory), /^portable-test-[A-Za-z0-9]+$/)
    rmSync(directory, { recursive: true })
  })
  mkdirSync(join(directory, 'app'))
  writeFileSync(join(directory, 'app', 'index.html'), sample)
  writeFileSync(
    join(directory, 'manifest.json'),
    JSON.stringify({
      revision: 'a'.repeat(40),
      assets: { 'index.html': sha },
    }),
  )
  return directory
}

test('portable workspace: allow only browser assets, never drafts or build metadata', () => {
  assert.ok(allowedAsset('assets/index-Af_312.js'))
  assert.ok(allowedAsset('assets/index-XYZ.css'))
  for (const file of [
    'assets/data.db',
    'draft.inkloom.json',
    'manifest.json',
    'assets/chunk.map',
    'app.html',
    'start.cmd',
  ]) {
    assert.equal(allowedAsset(file), false)
  }
})

test('portable workspace: reject mismatched or damaged files before serving', (t) => {
  const directory = fixture(t)
  assert.equal(loadBundle(directory).files.get('/index.html').bytes.toString(), sample)
  writeFileSync(join(directory, 'app', 'index.html'), 'changed')
  assert.throws(() => loadBundle(directory), /Damaged portable asset/)
})

test('portable workspace: return the verified build only for read-only requests on the expected origin', async (t) => {
  const directory = fixture(t)
  const server = createWorkspace(loadBundle(directory))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  function fetchLocal(path, method = 'GET', host = '127.0.0.1:13721') {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          method,
          path,
          headers: { Host: host },
        },
        (response) => {
          response.setEncoding('utf8')
          let body = ''
          response.on('data', (chunk) => {
            body += chunk
          })
          response.on('end', () =>
            resolve({ status: response.statusCode, headers: response.headers, body }),
          )
        },
      )
      req.on('error', reject)
      req.end()
    })
  }
  const response = await fetchLocal('/')
  assert.equal(response.status, 200)
  assert.equal(response.body, sample)
  assert.equal(response.headers['x-inkloom-revision'], 'a'.repeat(40))
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal((await fetchLocal('/index.html', 'HEAD')).body, '')
  assert.equal((await fetchLocal('/manifest.json')).status, 404)
  assert.equal((await fetchLocal('/api/v1/snapshots')).status, 404)
  assert.equal((await fetchLocal('/', 'GET', 'localhost:13721')).status, 403)
  assert.equal((await fetchLocal('/', 'POST')).status, 405)
})
