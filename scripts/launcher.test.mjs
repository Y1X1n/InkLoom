import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { clearProviders, launch, promptProvider } from './start-ai.mjs'

function terminal(lines) {
  const input = new PassThrough()
  input.isTTY = true
  input.setRawMode = (active) => {
    input.isRaw = active
  }
  let transcript = ''
  const output = {
    isTTY: true,
    write(text) {
      transcript += text
      if (text.endsWith('：')) {
        const line = lines.shift()
        queueMicrotask(() => input.write(line === undefined ? '\x03' : `${line}\r`))
      }
    },
  }
  return { input, output, transcript: () => transcript }
}

test('AI launcher: Enter and 0 keep all providers disabled; inherited environment keys are dropped', async () => {
  for (const choice of ['', '0']) {
    const { input, output } = terminal([choice])
    assert.equal(await promptProvider(input, output), null)
    assert.equal(input.isRaw, false)
  }
  const env = {
    INKLOOM_OPENAI_API_KEY: 'dummy',
    INKLOOM_OPENAI_MODEL: 'demo',
    INKLOOM_DEEPSEEK_API_KEY: 'dummy',
    INKLOOM_DEEPSEEK_MODEL: 'demo',
    OPENAI_API_KEY: 'dummy',
    DEEPSEEK_API_KEY: 'dummy',
    OTHER: 'preserved',
  }
  clearProviders(env)
  assert.deepEqual(env, { OTHER: 'preserved' })
})

test('AI launcher: require a real raw terminal, refuse secrets on the command line', async () => {
  await assert.rejects(promptProvider({ isTTY: false }, { isTTY: false }), /交互终端/)
  const { input, output } = terminal(['1'])
  input.setRawMode = () => {}
  await assert.rejects(promptProvider(input, output), /交互终端/)
  for (const args of [
    ['--key', 'synthetic-token'],
    ['--port', '13722'],
    ['--open', '--terminal'],
    ['--env-file'],
  ]) {
    await assert.rejects(launch(args, input, output), /不接受命令行/)
  }
})

test('AI launcher: suppress all model and key echo, restore terminal and reject interrupted input', async () => {
  for (const [code, provider] of [
    ['1', 'OPENAI'],
    ['2', 'DEEPSEEK'],
  ]) {
    const key = 'synthetic-key-only'
    const model = 'test-model.2'
    const { input, output, transcript } = terminal([code, model, key])
    assert.deepEqual(await promptProvider(input, output), { provider, key, model })
    assert.ok(!transcript().includes(model) && !transcript().includes(key))
    assert.equal(input.isRaw, false)
  }
  const { input, output } = terminal(['1', 'test-model'])
  await assert.rejects(promptProvider(input, output), /取消/)
  assert.equal(input.isRaw, false)
})

test('AI launcher: reject a misplaced key or invalid configuration without printing the field', async () => {
  for (const answers of [
    ['3'],
    ['1', 'sk-fake-hidden-value'],
    ['2', 'model', 'contains spaces'],
    ['1', 'model', 'prefix-model-end'],
  ]) {
    const value = answers.at(-1)
    const { input, output, transcript } = terminal(answers)
    await assert.rejects(promptProvider(input, output), (error) => !error.message.includes(value))
    assert.ok(!transcript().includes(value))
    assert.equal(input.isRaw, false)
  }
})
