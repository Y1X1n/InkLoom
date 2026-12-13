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
import { isBuiltin } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync, zipSync } from 'fflate'
import { thirdPartyNotices } from './notices.mjs'
import { allowedAsset } from './portable/start.mjs'

const scripts = dirname(fileURLToPath(import.meta.url))
const root = realpathSync(dirname(scripts))
const output = join(root, 'dist')
const preview = process.argv.includes('--preview')
const ai = process.argv.includes('--ai')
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
const folder = `InkLoom-${revision.slice(0, 12)}-${ai ? 'ai' : 'portable'}`
const entries = {}
const assets = {}
const dist = 'apps/web/dist/'
const web = ai ? dist : 'app/'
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
  assets[ai ? web + name : name] = digest(bytes)
  add(web + name, bytes)
}
const index = entries[`${folder}/${web}index.html`].toString('utf8')
if (!index.includes('src="/assets/') || !index.includes('href="/assets/')) {
  throw new Error('Expected the production application, not the Vite development page.')
}
for (const match of index.matchAll(/(?:src|href)="\/([^"]+)"/g)) {
  if (!Object.hasOwn(assets, ai ? web + match[1] : match[1]))
    throw new Error(`Missing web resource: ${match[1]}`)
}
function textEntry(name, source) {
  const text = read(source).toString('utf8')
  add(name, Buffer.from(text.replace(/\r?\n/g, name.endsWith('.cmd') ? '\r\n' : '\n')))
}

if (ai) {
  const { build } = await import('esbuild')
  const server = await build({
    absWorkingDir: root,
    entryPoints: ['apps/server/dist/index.js'],
    platform: 'node',
    format: 'esm',
    target: 'node22',
    charset: 'utf8',
    bundle: true,
    write: false,
    minify: true,
    legalComments: 'inline',
    sourcemap: false,
    metafile: true,
    logLevel: 'silent',
  })
  const imports = Object.values(server.metafile.outputs).flatMap((output) => output.imports)
  if (
    server.outputFiles.length !== 1 ||
    imports.some((item) => !item.external || !isBuiltin(item.path))
  ) {
    throw new Error('Server bundle must run with Node built-ins only.')
  }
  for (const path of Object.keys(server.metafile.inputs)) {
    if (
      !/^(?:(?:apps\/server|packages\/(?:core|shared))\/dist\/|node_modules\/)/.test(path) ||
      !/\.(?:[mc]?js|json)$/.test(path)
    ) {
      throw new Error('Unexpected server input, review before packaging')
    }
  }
  add('apps/server/dist/index.mjs', server.outputFiles[0].contents)
  textEntry('scripts/start-ai.mjs', 'scripts/start-ai.mjs')
  textEntry('start-ai.cmd', 'scripts/ai/start-ai.cmd')
  textEntry('README.txt', 'scripts/ai/README.txt')
  for (const name of ['apps/server/dist/index.mjs', 'scripts/start-ai.mjs']) {
    assets[name] = digest(entries[`${folder}/${name}`])
  }
} else {
  for (const name of ['start.mjs', 'start.cmd', 'README.txt'])
    textEntry(name, `scripts/portable/${name}`)
}
const manifest = ai
  ? {
      revision,
      mode: 'ai',
      version: JSON.parse(read('package.json').toString('utf8')).version,
      assets,
    }
  : { revision, assets }
add('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`))
add('THIRD-PARTY-NOTICES.txt', Buffer.from(thirdPartyNotices(root, ai)))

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
