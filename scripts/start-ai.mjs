import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = realpathSync(dirname(dirname(fileURLToPath(import.meta.url))))
const application = 'apps/server/dist/index.mjs'
class StartupError extends Error {}

function bytes(folder, name, budget) {
  const path = join(folder, name)
  const item = lstatSync(path)
  if (
    !item.isFile() ||
    item.size > budget ||
    relative(folder, realpathSync(path)).replaceAll('\\', '/') !== name
  )
    throw new Error('Invalid package file')
  return readFileSync(path)
}

// Validate the exact distribution before collecting any credentials. Never load code from data/.
export function verifyPackage(folder) {
  const { mode, revision, assets } = JSON.parse(
    bytes(folder, 'manifest.json', 128 * 1024).toString('utf8'),
  )
  if (
    mode !== 'ai' ||
    typeof revision !== 'string' ||
    !/^(preview|[0-9a-f]{40})$/.test(revision) ||
    !assets ||
    typeof assets !== 'object' ||
    Array.isArray(assets) ||
    Object.keys(assets).length > 256
  )
    throw new Error('Invalid release manifest')
  const required = new Set([
    application,
    'scripts/start-ai.mjs',
    'apps/web/dist/index.html',
    'apps/web/dist/inkloom.svg',
  ])
  let budget = 64 * 1024 * 1024
  for (const [name, hash] of Object.entries(assets)) {
    if (
      !required.delete(name) &&
      !/^apps\/web\/dist\/assets\/[a-zA-Z0-9_][\w.-]*\.(?:js|css|svg|png|webp|ico|woff2)$/.test(
        name,
      )
    )
      throw new Error('Unexpected package file')
    const content = bytes(folder, name, budget)
    budget -= content.length
    if (createHash('sha256').update(content).digest('hex') !== hash)
      throw new Error('Corrupt package')
  }
  if (required.size !== 0) throw new Error('Incomplete package')
}

function entryPoint() {
  if (existsSync(join(root, 'manifest.json')) || existsSync(join(root, application))) {
    verifyPackage(root)
    return join(root, application)
  }
  const dist = 'apps/server/dist/index.js'
  if (
    !existsSync(join(root, 'package.json')) ||
    JSON.parse(bytes(root, 'package.json', 64 * 1024).toString('utf8')).name !== 'inkloom' ||
    !existsSync(join(root, dist)) ||
    !existsSync(join(root, 'apps/web/dist/index.html'))
  ) {
    throw new StartupError(
      '缺少应用文件。请完整解压 AI 版，或在源码目录先运行 corepack pnpm build。',
    )
  }
  return join(root, dist)
}

// Silence every field, including the model ID: a key pasted into the wrong field
// must not be echoed, put in readline history or included in a diagnostic.
export async function promptProvider(input, output) {
  const noTTY = '--terminal 需要交互终端。可直接运行启动器，再到本机页面里配置模型。'
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function')
    throw new StartupError(noTTY)
  const sink = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const rl = createInterface({ input, output: sink, terminal: true, historySize: 0 })
  function ask(label) {
    if (input.isRaw !== true) throw new StartupError(noTTY)
    return new Promise((resolve, reject) => {
      const clear = () => {
        rl.off('SIGINT', stop)
        rl.off('close', stop)
      }
      function stop() {
        clear()
        reject(new StartupError('启动已取消。'))
      }
      rl.once('SIGINT', stop)
      rl.once('close', stop)
      rl.question('', (answer) => {
        clear()
        output.write('\n')
        resolve(answer)
      })
      output.write(label)
    })
  }
  try {
    output.write('墨织 · AI 与本机版本库\n仅本次运行有效，输入不回显。按 Ctrl+C 取消。\n')
    const choice = await ask('1 OpenAI  /  2 DeepSeek  /  0 或回车仅本地：')
    if (choice === '0' || choice === '') return null
    if (choice !== '1' && choice !== '2') throw new StartupError('请选择 1、2 或 0。')
    const provider = choice === '1' ? 'OPENAI' : 'DEEPSEEK'
    const model = await ask(`${provider === 'OPENAI' ? 'OpenAI' : 'DeepSeek'} 模型 ID（不回显）：`)
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(model) ||
      /^(?:sk-|rk-|sess-|gh[opusr]_|github_pat_|AIza|Bearer)/i.test(model)
    ) {
      throw new StartupError('模型 ID 无效，请重新启动并输入服务商提供的模型 ID。')
    }
    const key = await ask('API Key（不回显，仅在本次运行中使用）：')
    if (!/^[!-~]{8,512}$/.test(key) || model.includes(key) || key.includes(model)) {
      throw new StartupError('配置未完成。请重新启动，分开输入模型 ID 和有效密钥。')
    }
    return { provider, model, key }
  } finally {
    rl.close()
    sink.end()
  }
}

export function clearProviders(env) {
  for (const provider of ['OPENAI', 'DEEPSEEK']) {
    delete env[`INKLOOM_${provider}_API_KEY`]
    delete env[`INKLOOM_${provider}_MODEL`]
    delete env[`${provider}_API_KEY`]
    delete env[`${provider}_MODEL`]
  }
}

export async function launch(args, input, output) {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 13))
    throw new StartupError('请使用 Node.js 22.13.0 或更高版本。')
  if (
    args.length > 1 ||
    (args.length === 1 && !['--local', '--terminal', '--open'].includes(args[0]))
  )
    throw new StartupError(
      '不接受命令行密钥、模型或端口。请直接运行启动器，或单独指定 --terminal、--local 或 --open。',
    )
  // Explicit opt-in: never inherit a provider or silently change the browser's origin.
  clearProviders(process.env)
  process.env.INKLOOM_PORT = '13723'
  const entry = entryPoint()
  const choice = args[0] === '--terminal' ? await promptProvider(input, output) : null
  try {
    if (choice) {
      process.env[`INKLOOM_${choice.provider}_MODEL`] = choice.model
      process.env[`INKLOOM_${choice.provider}_API_KEY`] = choice.key
      output.write('已临时配置模型。测试连接或生成会向服务商发送请求，可能产生费用。\n')
    } else {
      output.write('未载入任何模型凭据。可离线写作，或在本机页面中配置模型。\n')
    }
    output.write('这里与旧版 13721、13722 的书架相互独立。请从原书架导出项目备份后再导入。\n')
    await import(pathToFileURL(entry).href)
  } finally {
    clearProviders(process.env)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await launch(process.argv.slice(2), process.stdin, process.stdout)
  } catch (error) {
    console.error(
      error instanceof StartupError
        ? error.message
        : '启动失败。请检查 Node.js 版本、解压目录及发行包完整性。',
    )
    process.exitCode = 1
  }
}
