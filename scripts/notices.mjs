import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

function packageLocation(root, importer, dependency) {
  for (let folder = importer; ; folder = dirname(folder)) {
    const candidate = join(folder, 'node_modules', dependency)
    if (existsSync(join(candidate, 'package.json'))) {
      const resolved = realpathSync(candidate)
      const normalized = relative(root, resolved).replaceAll('\\', '/')
      if (!normalized.startsWith('node_modules/') && !normalized.startsWith('packages/')) {
        throw new Error(`Non-local dependency: ${dependency}`)
      }
      return resolved
    }
    if (folder === root || folder === dirname(folder)) return
  }
}

// Include notices for the complete web dependency graph, including its browser peers.
export function thirdPartyNotices(root, server = false) {
  const seen = new Set()
  const notices = new Map()
  // The two upstream packages omit their repository licenses from npm tarballs.
  // https://github.com/ueberdosis/tiptap/blob/0ed4a30a6cda23799a01881f67d01ad218a2ac6d/LICENSE.md
  // https://github.com/dqbd/tiktoken/blob/4c8b748e07992c00386f3180af5c574b27b65139/LICENSE
  const supplemental = new Set()
  function visit(directory) {
    if (seen.has(directory)) return
    seen.add(directory)
    const info = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    if (!info.name.startsWith('@inkloom/')) {
      const entries = readdirSync(directory, { withFileTypes: true })
        .filter((e) => e.isFile() && /^(licen[cs]e|copying|notice)(?:[-.].*)?$/i.test(e.name))
        .sort((a, b) => a.name.localeCompare(b.name))
      const texts = entries.map((e) => readFileSync(join(directory, e.name), 'utf8').trim())
      const name = `${info.name}@${info.version}`
      if (!texts.length) {
        if (info.name.startsWith('@tiptap/') && info.version === '2.27.3')
          supplemental.add('tiptap')
        else if (name === 'js-tiktoken@1.0.21') supplemental.add('js-tiktoken')
        else throw new Error(`Missing license text: ${name}`)
      }
      notices.set(name, [`${name}  ${info.license || 'See package license'}`, ...texts].join('\n'))
    }
    for (const name of Object.keys({ ...info.dependencies, ...info.peerDependencies }).sort()) {
      if (name.startsWith('@types/')) continue
      const candidate = packageLocation(root, directory, name)
      if (candidate) visit(candidate)
      else if (info.dependencies?.[name] && !info.optionalDependencies?.[name]) {
        throw new Error(`Missing dependency: ${name}`)
      }
    }
  }
  visit(join(root, 'apps', 'web'))
  if (server) visit(join(root, 'apps', 'server'))
  for (const id of supplemental) {
    const license = readFileSync(join(root, 'scripts', 'portable', `${id}.LICENSE.txt`), 'utf8')
    const label = id === 'tiptap' ? '@tiptap/*' : id
    notices.set(label, `${label}\n${license}`)
  }
  return (
    (server
      ? 'InkLoom · Web and local server dependency notices\n\n'
      : 'InkLoom · Web runtime dependency notices\n\n') +
    [...notices.keys()]
      .sort()
      .map((key) => notices.get(key))
      .join('\n\n---\n\n') +
    '\n'
  )
}
