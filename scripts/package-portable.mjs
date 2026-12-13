import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync, zipSync } from 'fflate'
import { thirdPartyNotices } from './notices.mjs'
import { allowedAsset } from './portable/start.mjs'

const scripts = dirname(fileURLToPath(import.meta.url))
const root = realpathSync(dirname(scripts))
const output = join(root, 'dist')
const preview = process.argv.includes('--preview')
function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
}
function sourceRevision() {
  if (preview) return 'preview'
  if (git('status', '--porcelain', '--untracked-files=normal')) {
    throw new Error(
      'Commit the reviewed sources before packaging a release. Use --preview for local smoke tests.',
    )
  }
  const head = git('rev-parse', 'HEAD')
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('Invalid source revision')
  return head
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function read(name) {
  const path = join(root, name)
  if (
    relative(root, realpathSync(path)).replaceAll('\\', '/') !== name ||
    !lstatSync(path).isFile()
  ) {
    throw new Error(`Unexpected build output: ${name}`)
  }
  return readFileSync(path)
}

const revision = sourceRevision()
const folder = `InkLoom-${revision.slice(0, 12)}-portable`
const entries = {}
const assets = {}
const dist = 'apps/web/dist/'
function add(name, bytes) {
  entries[`${folder}/${name}`] = bytes
}

// No recursive directory copy: avoid shipping local data, source maps and temporary files.
const names = ['index.html', 'inkloom.svg']
for (const node of readdirSync(join(root, dist, 'assets'), { withFileTypes: true })) {
  if (!node.isFile() || !allowedAsset(`assets/${node.name}`)) {
    throw new Error('Unexpected asset; review the web build before packaging.')
  }
  names.push(`assets/${node.name}`)
}
for (const name of names.sort()) {
  const bytes = read(dist + name)
  assets[name] = digest(bytes)
  add(`app/${name}`, bytes)
}
const index = entries[`${folder}/app/index.html`].toString('utf8')
if (!index.includes('src="/assets/') || !index.includes('href="/assets/')) {
  throw new Error('Expected the production application, not the Vite development page.')
}
for (const match of index.matchAll(/(?:src|href)="\/([^"]+)"/g)) {
  if (!Object.hasOwn(assets, match[1])) throw new Error(`Missing web resource: ${match[1]}`)
}
for (const name of ['start.mjs', 'start.cmd', 'README.txt']) {
  const source = read(`scripts/portable/${name}`).toString('utf8')
  add(name, Buffer.from(source.replace(/\r?\n/g, name === 'start.cmd' ? '\r\n' : '\n')))
}
add('manifest.json', Buffer.from(`${JSON.stringify({ revision, assets }, null, 2)}\n`))
add('THIRD-PARTY-NOTICES.txt', Buffer.from(thirdPartyNotices(root)))

const archive = zipSync(entries, { level: 7, mtime: new Date(2000, 0, 1) })
const check = unzipSync(archive)
if (
  Object.keys(check).length !== Object.keys(entries).length ||
  Object.entries(entries).some(([name, bytes]) => digest(bytes) !== digest(check[name]))
) {
  throw new Error('Portable archive integrity check failed')
}
if (revision !== sourceRevision()) throw new Error('Source changed while packaging')
if (!existsSync(output)) mkdirSync(output)
if (relative(root, realpathSync(output)) !== 'dist') throw new Error('Unexpected output directory')
const filename = `${folder}.zip`
const sha256 = digest(archive)
for (const [name, bytes] of [
  [filename, archive],
  [`${filename}.sha256`, Buffer.from(`${sha256}  ${filename}\n`)],
]) {
  const path = join(output, name)
  if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).nlink !== 1)) {
    throw new Error(`Unexpected output file: ${name}`)
  }
  writeFileSync(path, bytes)
}
console.log(`dist/${filename} (${archive.length} bytes) SHA-256: ${sha256}`)
