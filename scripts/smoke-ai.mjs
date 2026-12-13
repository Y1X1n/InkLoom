import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, relative } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'
import { allowedAsset } from './portable/start.mjs'
import { simulate, verifyBook } from './smoke-book.mjs'
import { verifyPackage } from './start-ai.mjs'

const source = fileURLToPath(import.meta.url)
const root = realpathSync(dirname(dirname(source)))
// CI exercises the real fixed-port launcher. When an author's workspace is already
// running, --isolated tests the same verified compiled server on a fresh loopback port.
const isolated = process.argv.includes('--isolated')
async function chooseOrigin() {
  if (!isolated || process.argv[2] === '--child') return 'http://127.0.0.1:13723'
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  const closed = once(probe, 'close')
  probe.close()
  await closed
  assert.ok(![13721, 13722, 13723].includes(port))
  return `http://127.0.0.1:${port}`
}
const origin = await chooseOrigin()
const web = 'apps/web/dist/'
const server = 'apps/server/dist/index.mjs'
const launcher = 'scripts/start-ai.mjs'
const marker = 'inkloom-synthetic-probe-only'
const model = 'local-fixture-128'
const upstream = {
  openai: 'https://api.openai.com/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

// The packaged launcher and server run in their own process. Give the provider no
// route to the network, and give the process no access to inherited credentials.
async function child(mode) {
  assert.ok(['local', 'openai', 'deepseek', 'terminal', 'book', 'reopen'].includes(mode))
  const app = realpathSync(process.cwd())
  assert.match(
    relative(root, app).replaceAll('\\', '/'),
    /^\.work\/ai-smoke-[a-zA-Z0-9]+\/墨织 test$/,
  )
  globalThis.fetch =
    mode === 'book' || mode === 'reopen'
      ? simulate(mode, model, marker)
      : async (url, init) => {
          console.log('fake-upstream-call')
          assert.notEqual(mode, 'local')
          assert.equal(url, upstream[mode === 'terminal' ? 'openai' : mode])
          assert.equal(init.redirect, 'error')
          assert.equal(new Headers(init.headers).get('Authorization'), `Bearer ${marker}`)
          const body = JSON.parse(init.body)
          assert.equal(body.model, model)
          if (body.messages[1].content === 'OK') {
            assert.equal(body.messages[0].content, 'Reply with OK.')
          } else assert.equal(body.messages[1].content, '虚构的测试段落')
          assert.ok(!init.body.includes(marker))
          return new Response(
            'data: {"choices":[{"index":0,"delta":{"content":"灯"},"finish_reason":null}]}\n\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { 'Content-Type': 'text/event-stream' } },
          )
        }
  if (isolated) {
    if (mode === 'terminal') {
      process.env.INKLOOM_OPENAI_API_KEY = marker
      process.env.INKLOOM_OPENAI_MODEL = model
    }
    await import(pathToFileURL(join(app, server)).href)
    return
  }
  const { launch } = await import(pathToFileURL(join(app, launcher)).href)
  const input = new PassThrough()
  input.isTTY = true
  input.setRawMode = (active) => {
    input.isRaw = active
  }
  const replies = ['1', model, marker]
  const output = {
    isTTY: true,
    write(text) {
      process.stdout.write(text)
      if (text.endsWith('：')) queueMicrotask(() => input.write(`${replies.shift()}\r`))
    },
  }
  const args = mode === 'terminal' ? ['--terminal'] : mode === 'local' ? ['--local'] : []
  await launch(args, input, output)
  if (mode !== 'terminal') assert.equal(replies.length, 3)
  for (const key of Object.keys(process.env)) assert.ok(!/^INKLOOM_(OPENAI|DEEPSEEK)_/.test(key))
}

function extract(app, revision) {
  const name = `InkLoom-${revision.slice(0, 12)}-ai`
  const path = join(root, 'dist', `${name}.zip`)
  const zip = readFileSync(path)
  const sha = digest(zip)
  assert.equal(readFileSync(`${path}.sha256`, 'utf8').trim(), `${sha}  ${name}.zip`)
  const files = unzipSync(zip)
  const fixed = new Set([
    server,
    launcher,
    'start-ai.cmd',
    'README.txt',
    'manifest.json',
    'THIRD-PARTY-NOTICES.txt',
  ])
  for (const [key, content] of Object.entries(files)) {
    assert.ok(key.startsWith(`${name}/`))
    const file = key.slice(name.length + 1)
    assert.ok(fixed.delete(file) || (file.startsWith(web) && allowedAsset(file.slice(web.length))))
    const target = join(app, file)
    assert.equal(relative(app, target).replaceAll('\\', '/'), file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, { flag: 'wx' })
  }
  assert.equal(fixed.size, 0)
  verifyPackage(app)
  const manifest = JSON.parse(readFileSync(join(app, 'manifest.json'), 'utf8'))
  assert.equal(manifest.revision, revision)
  return { manifest, sha }
}

function ready(proc) {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('AI launch timed out')), 15000)
    const fail = () => {
      clearTimeout(deadline)
      reject(new Error(`AI package did not claim ${origin}. Is the port already in use?`))
    }
    proc.once('exit', fail)
    proc.once('error', fail)
    let text = ''
    proc.stdout.on('data', (bytes) => {
      text += bytes
      if (text.includes(origin)) {
        clearTimeout(deadline)
        proc.off('exit', fail)
        resolve()
      }
    })
  })
}

async function probe(mode, manifest) {
  async function request(path, options = {}) {
    const response = await fetch(origin + path, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    const text = await response.text()
    assert.ok(!text.includes(marker))
    return { status: response.status, text }
  }
  const home = await request('/')
  assert.equal(home.status, 200)
  const token = home.text.match(/name="inkloom-session" content="([0-9a-f]{64})"/)?.[1]
  assert.ok(token)
  const headers = { 'X-InkLoom-Session': token, Origin: origin, 'Content-Type': 'application/json' }
  const providers = '/api/v1/ai/providers'
  assert.equal((await request(providers)).status, 403)
  assert.equal(
    (await request(providers, { headers: { ...headers, Origin: 'http://127.0.0.1:13721' } }))
      .status,
    403,
  )
  assert.equal((await request('/data/inkloom.sqlite')).status, 404)
  assert.equal((await request(`/${server}`)).status, 404)
  const health = await request('/api/v1/health')
  assert.equal(JSON.parse(health.text).storage, 'sqlite')
  const provider = mode === 'terminal' || mode === 'local' ? 'openai' : mode
  const state = (response, active) => {
    assert.equal(response.status, 200)
    const list = JSON.parse(response.text).providers
    const configId = list.find((item) => item.id === provider)?.configId
    if (active) assert.match(configId, /^[a-f\d-]{36}$/i)
    assert.deepEqual(
      list,
      Object.keys(upstream).map((id) => ({
        id,
        configured: active && id === provider,
        model: active && id === provider ? model : null,
        configId: active && id === provider ? configId : null,
      })),
    )
    return configId
  }
  const post = (action, body, customHeaders = headers) =>
    request(`/api/v1/ai/${action}`, {
      method: 'POST',
      headers: customHeaders,
      body: JSON.stringify({ provider, ...body }),
    })
  const generate = (configId, suffix) =>
    post('generate', {
      configId,
      requestId: `portable_smoke_${mode}_${suffix}`,
      task: 'continue',
      messages: [
        { role: 'system', content: '测试' },
        { role: 'user', content: '虚构的测试段落' },
      ],
      maxOutputTokens: 128,
    })
  let configId = state(await request(providers, { headers }), mode === 'terminal')
  if (mode === 'local') {
    for (const [name, hash] of Object.entries(manifest.assets)) {
      if (!name.startsWith(web) || name === `${web}index.html`) continue
      const asset = await fetch(`${origin}/${name.slice(web.length)}`, {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      assert.equal(asset.status, 200)
      assert.equal(digest(Buffer.from(await asset.arrayBuffer())), hash)
    }
    const result = await generate('10000000-0000-4000-8000-000000000001', 'local')
    assert.equal(result.status, 409)
    assert.equal(JSON.parse(result.text).error, 'not_configured')
    return
  }
  if (mode !== 'terminal') {
    const settings = { model, apiKey: marker }
    const wrongOrigin = { ...headers, Origin: 'http://127.0.0.1:13722' }
    assert.equal((await post('configure', settings, wrongOrigin)).status, 403)
    assert.equal(
      (await post('configure', settings, { ...headers, 'X-InkLoom-Session': '' })).status,
      403,
    )
    state(await request(providers, { headers }), false)
    const first = state(await post('configure', settings), true)
    configId = state(await post('configure', settings), true)
    assert.notEqual(first, configId)
    assert.equal((await post('clear', { configId: first })).status, 409)
    assert.equal((await post('test', { configId: first, confirm: true })).status, 409)
    assert.equal((await generate(first, 'stale')).status, 409)
  }
  const confirm = await post('test', { configId, confirm: true })
  assert.equal(confirm.status, 200)
  assert.deepEqual(JSON.parse(confirm.text), { ok: true })
  const result = await generate(configId, 'accepted')
  assert.equal(result.status, 200)
  assert.deepEqual(
    result.text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    [{ type: 'delta', text: '灯' }, { type: 'done' }],
  )
  state(await post('clear', { configId }), false)
  assert.equal((await generate(configId, 'cleared')).status, 409)
}

async function run(app, mode, manifest, visit) {
  const options = {
    cwd: app,
    windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot,
      ...(isolated
        ? { INKLOOM_PORT: new URL(origin).port }
        : {
            INKLOOM_OPENAI_API_KEY: marker,
            INKLOOM_OPENAI_MODEL: 'must-not-inherit',
            INKLOOM_DEEPSEEK_API_KEY: marker,
            INKLOOM_DEEPSEEK_MODEL: 'must-not-inherit',
            INKLOOM_PORT: '0',
          }),
    },
  }
  const proc = spawn(
    process.execPath,
    [source, '--child', mode, ...(isolated ? ['--isolated'] : [])],
    {
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let transcript = ''
  for (const stream of [proc.stdout, proc.stderr])
    stream.on('data', (part) => {
      transcript += part
    })
  try {
    await ready(proc)
    if (mode === 'local') {
      const duplicate = spawnSync(process.execPath, isolated ? [server] : [launcher, '--local'], {
        ...options,
        timeout: 5000,
        encoding: 'utf8',
      })
      assert.equal(duplicate.status, 1)
      assert.match(duplicate.stderr, /端口/)
    }
    if (visit) await visit()
    else await probe(mode, manifest)
  } finally {
    if (proc.pid && proc.exitCode === null && !proc.signalCode) {
      const exited = once(proc, 'exit')
      proc.kill()
      await exited
    }
    assert.ok(!transcript.includes(marker), 'Unexpected token in process output')
  }
  const calls = { local: 0, openai: 2, deepseek: 2, terminal: 2, book: 5, reopen: 0 }
  assert.equal(transcript.match(/fake-upstream-call/g)?.length ?? 0, calls[mode])
  for (const file of readdirSync(join(app, 'data')))
    assert.ok(!readFileSync(join(app, 'data', file)).includes(marker))
}

async function smoke() {
  const rev = process.argv.includes('--preview')
    ? 'preview'
    : execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
        windowsHide: true,
      }).trim()
  assert.match(rev, /^(preview|[a-f0-9]{40})$/)
  const scratch = join(root, '.work')
  mkdirSync(scratch, { recursive: true })
  assert.equal(relative(root, realpathSync(scratch)), '.work')
  const stage = mkdtempSync(join(scratch, 'ai-smoke-'))
  try {
    const app = join(stage, '墨织 test')
    const { manifest, sha } = extract(app, rev)
    for (const mode of ['local', 'openai', 'deepseek', 'terminal']) await run(app, mode, manifest)
    if (process.argv.includes('--with-browser'))
      await verifyBook(origin, model, marker, (mode, visit) => run(app, mode, manifest, visit))
    writeFileSync(join(app, server), 'throw new Error("damaged")')
    assert.throws(() => verifyPackage(app), /Corrupt package/)
    console.log(
      'AI package passed: no-key local mode, port guard, SQLite, same-origin, in-page setup, connection checks, rotation, stale grants, clearing, synthetic streams, secret isolation and integrity checks.',
    )
    console.log(rev, sha, origin, isolated ? 'isolated server' : 'fixed-port launcher')
  } finally {
    assert.equal(realpathSync(stage), stage)
    assert.match(relative(scratch, stage), /^ai-smoke-[a-zA-Z0-9]+$/)
    rmSync(stage, { recursive: true, maxRetries: 4, retryDelay: 150 })
  }
}

if (process.argv[2] === '--child') await child(process.argv[3])
else await smoke()
