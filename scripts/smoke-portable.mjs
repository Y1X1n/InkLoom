import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { unzipSync } from 'fflate'
import { allowedAsset } from './portable/start.mjs'

const root = realpathSync(dirname(dirname(fileURLToPath(import.meta.url))))
const origin = 'http://127.0.0.1:13721'
const preview = process.argv.includes('--preview')
const rev = preview
  ? 'preview'
  : spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
    }).stdout.trim()
assert.match(rev, /^([0-9a-f]{40}|preview)$/)
const folder = `InkLoom-${rev.slice(0, 12)}-portable`
const zip = join(root, 'dist', `${folder}.zip`)
const bytes = readFileSync(zip)
const digest = createHash('sha256').update(bytes).digest('hex')
assert.equal(readFileSync(`${zip}.sha256`, 'utf8').trim(), `${digest}  ${folder}.zip`)
const files = unzipSync(bytes)
const required = new Set([
  'start.mjs',
  'start.cmd',
  'README.txt',
  'manifest.json',
  'THIRD-PARTY-NOTICES.txt',
])
const scratch = join(root, '.work')
mkdirSync(scratch, { recursive: true })
assert.equal(relative(root, realpathSync(scratch)), '.work')
const test = mkdtempSync(join(scratch, 'smoke-'))
const app = join(test, '墨织 test')
let child
let browser

function findBrowser() {
  if (process.platform !== 'win32') return
  for (const base of [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA,
  ]) {
    if (!base) continue
    for (const path of [
      'Google/Chrome/Application/chrome.exe',
      'Microsoft/Edge/Application/msedge.exe',
    ]) {
      if (existsSync(join(base, path))) return join(base, path)
    }
  }
}

function extractVerified() {
  for (const [key, value] of Object.entries(files)) {
    assert.ok(key.startsWith(`${folder}/`))
    const name = key.slice(folder.length + 1)
    const allowed =
      required.delete(name) || (name.startsWith('app/') && allowedAsset(name.slice(4)))
    assert.ok(allowed, 'Unexpected portable entry')
    const path = join(app, name)
    assert.equal(relative(app, path).replaceAll('\\', '/'), name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, value, { flag: 'wx' })
  }
  assert.equal(required.size, 0)
  assert.equal(JSON.parse(readFileSync(join(app, 'manifest.json'), 'utf8')).revision, rev)
}

async function ready(processHandle) {
  let errors = ''
  processHandle.stderr.on('data', (part) => {
    errors += part
  })
  await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('Local launch timed out')), 15000)
    const fail = () => {
      clearTimeout(deadline)
      reject(new Error(errors || 'Could not start the portable application'))
    }
    processHandle.once('exit', fail)
    processHandle.once('error', fail)
    let output = ''
    processHandle.stdout.on('data', (part) => {
      output += part
      if (output.includes(origin)) {
        clearTimeout(deadline)
        processHandle.off('exit', fail)
        resolve()
      }
    })
  })
}

async function testBrowser() {
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
  const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block' })
  const failures = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || url.protocol === 'data:') return route.continue()
    failures.push('Unexpected network request')
    return route.abort('blockedbyclient')
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') failures.push(msg.text())
  })
  const response = await page.goto(origin)
  assert.equal(response.headers()['x-inkloom-revision'], rev)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('新建作品').click()
  await page.getByRole('textbox', { name: '作品名称', exact: true }).fill('离线归档样本')
  await button('创建作品').click()
  const editor = page.getByTestId('prose-editor')
  const sample = '暮色落在纸灯上。'
  await editor.fill(sample)
  await editor.press('ControlOrMeta+s')
  await page.getByText('已保存', { exact: true }).waitFor()
  await page.reload()
  await editor.waitFor()
  assert.equal(await editor.textContent(), sample)
  await button('导出与备份').click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button('导出项目备份').click(),
  ])
  const backup = JSON.parse(readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, ''))
  assert.equal(backup.nodes[0].contentMd, sample)
  assert.deepEqual(failures, [])
}

try {
  extractVerified()
  child = spawn(process.execPath, ['start.mjs'], {
    cwd: app,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await ready(child)
  // The second invocation must fail, not attach to this process or select another origin.
  const second = spawnSync(process.execPath, ['start.mjs'], {
    cwd: app,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(second.status, 1)
  assert.match(second.stderr, /13721/)
  await testBrowser()
  console.log(
    'Portable archive verified: clean launch, port guard, save/reopen/export and no external app requests.',
  )
  console.log(rev, digest)
} finally {
  await browser?.close()
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill()
    await exited
  }
  assert.equal(realpathSync(test), test)
  assert.match(relative(scratch, test), /^smoke-[A-Za-z0-9]+$/)
  rmSync(test, { recursive: true, maxRetries: 4, retryDelay: 150 })
}
