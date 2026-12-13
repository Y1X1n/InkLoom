import type { Page } from '@playwright/test'
import { backup, button, editor, newBook, opening, saved, write } from './book.js'
import { checkClient, generationRoute, model, rejectSecrets, sentinel, test } from './provider.js'
import { expect } from './studio.js'

// Work entirely without environment credentials. Never capture the typed
// password field in a trace or screenshot, even with synthetic credentials.
test.use({ configured: false, trace: 'off', screenshot: 'off' })

const dialog = (page: Page) => page.getByRole('dialog', { name: '模型设置', exact: true })
const keyBox = (page: Page) => dialog(page).getByLabel('API 密钥', { exact: true })
const click = (page: Page, name: string) =>
  dialog(page).getByRole('button', { name, exact: true }).click()
const configRoute = '/api/v1/ai/configure'

async function configure(page: Page, opener = button(page, '模型设置')) {
  await opener.click()
  await dialog(page).getByRole('combobox', { name: '服务商', exact: true }).selectOption('openai')
  await expect(keyBox(page)).toHaveAttribute('type', 'password')
  await expect(keyBox(page)).toHaveValue('')
  await dialog(page).getByLabel('模型 ID', { exact: true }).fill(model)
  await keyBox(page).fill(sentinel)
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(configRoute)),
    click(page, '保存配置'),
  ])
  expect(response.ok()).toBe(true)
  const req = response.request()
  expect(req.method()).toBe('POST')
  expect(new URL(req.url()).origin).toBe(new URL(page.url()).origin)
  expect(req.postDataJSON()).toEqual({ provider: 'openai', model, apiKey: sentinel })
  const data = await response.json()
  rejectSecrets(data)
  const active = data.providers.find((p: { id: string }) => p.id === 'openai')
  expect(active).toMatchObject({ model, configured: true, configId: expect.any(String) })
  await expect(keyBox(page)).toHaveValue('')
  await expect(dialog(page).getByRole('status')).toContainText('配置已保存')
  await checkClient(page)
  return active.configId as string
}

test('无需终端：页内配置、显式测试、生成、清除；密钥只发给本机设置接口', async ({
  ai: { page, provider },
}) => {
  await newBook(page)
  await write(page, '夜班', opening)
  const id = await configure(page)
  expect(provider.calls).toHaveLength(0)
  await page.reload()
  await button(page, '模型设置').click()
  await expect(keyBox(page)).toHaveValue('')
  await click(page, '测试连接')
  await expect(dialog(page).getByRole('button', { name: '确认测试' })).toBeVisible()
  expect(provider.calls).toHaveLength(0)
  const connected = page.waitForResponse((r) => r.url().endsWith('/api/v1/ai/test'))
  await click(page, '确认测试')
  const probe = await provider.request()
  expect(probe.payload.messages).toEqual([
    { role: 'system', content: 'Reply with OK.' },
    { role: 'user', content: 'OK' },
  ])
  expect(JSON.stringify(probe.payload)).not.toContain(opening)
  probe.send('OK')
  probe.finish()
  const result = await connected
  expect(result.request().postDataJSON()).toEqual({
    provider: 'openai',
    confirm: true,
    configId: id,
  })
  expect(await result.json()).toEqual({ ok: true })
  await expect(dialog(page).getByRole('status')).toContainText('连接成功')
  await page.keyboard.press('Escape')
  await button(page, 'AI 助手').click()
  await page.getByRole('checkbox', { name: /允许发送本次内容/ }).check()
  await button(page, '开始生成').click()
  const generated = await provider.request(2)
  const continuation = '她回到港口。'
  generated.send(continuation)
  generated.finish()
  await button(page, '采纳草稿').click()
  await expect(editor(page)).toContainText(continuation)
  await expect(saved(page)).toBeVisible()
  const project = await backup(page)
  rejectSecrets(project)
  expect(JSON.stringify(project)).not.toContain(id)
  await checkClient(page)
  await button(page, '模型设置').click()
  await click(page, '清除配置')
  const [cleared] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/v1/ai/clear')),
    click(page, '确认清除'),
  ])
  expect(cleared.request().postDataJSON()).toEqual({ provider: 'openai', configId: id })
  const data = await cleared.json()
  expect(data.providers).toContainEqual(
    expect.objectContaining({ id: 'openai', configured: false, configId: null }),
  )
  rejectSecrets(data)
  await page.reload()
  await expect(editor(page)).toContainText(continuation)
  await button(page, 'AI 助手').click()
  await expect(page.getByRole('status').filter({ hasText: /未配置|没有配置/ })).toBeVisible()
  await expect(button(page, '开始生成')).toBeDisabled()
  expect(provider.calls).toHaveLength(2)
})

test('另一窗口重设相同模型后，旧授权不得自动借用新配置', async ({ ai: { page, provider } }) => {
  await newBook(page)
  await write(page, '夜班', opening)
  const prior = await configure(page)
  await page.keyboard.press('Escape')
  await button(page, 'AI 助手').click()
  await page.getByRole('checkbox', { name: /允许发送本次内容/ }).check()
  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(editor(other)).toHaveText(opening)
  expect(await configure(other)).not.toBe(prior)
  const [declined] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(generationRoute)),
    button(page, '开始生成').click(),
  ])
  expect(declined.request().postDataJSON().configId).toBe(prior)
  expect(declined.status()).toBe(409)
  expect(await declined.json()).toEqual({ error: 'config_changed' })
  await expect(page.getByRole('alert')).toContainText(/配置|重新/)
  await expect(editor(page)).toHaveText(opening)
  expect(provider.calls).toHaveLength(0)
})

test('首次使用：从首页带入一句创意，就地配置后完成独立书稿，不需命令行', async ({
  ai: { page, provider },
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const idea = '在月亮下班之前，小舟要送出最后一封信。'
  await page.getByRole('textbox', { name: '故事创意', exact: true }).fill(idea)
  await button(page, '一键创作').click()
  const creator = page.getByRole('dialog', { name: '一键创作' })
  const input = creator.getByRole('textbox', { name: '故事创意', exact: true })
  await expect(input).toHaveValue(idea)
  await creator.getByRole('spinbutton', { name: '章节数', exact: true }).fill('1')
  const allow = creator.getByRole('checkbox', { name: /允许本次自动创作/ })
  await expect(allow).toBeDisabled()
  const id = await configure(page, creator.getByRole('button', { name: '模型设置', exact: true }))
  await click(page, '关闭')
  await expect(input).toHaveValue(idea)
  await expect(allow).toBeEnabled()
  await expect(allow).not.toBeChecked()
  expect(provider.posts).toHaveLength(0)
  await allow.check()
  await creator.getByRole('button', { name: '开始创作' }).click()
  const planning = await provider.request()
  expect(JSON.stringify(planning.payload.messages)).toContain(idea)
  planning.send(
    JSON.stringify({
      title: '月亮信使',
      synopsis: '一份信件赶在天亮前送达。',
      style: '童话',
      characters: [{ name: '小舟', description: '送信的孩子' }],
      rules: ['月亮会在黎明离开。'],
      chapters: [{ title: '天亮以前', summary: '小舟送出最后一封信。', beats: ['出发', '送达'] }],
    }),
  )
  planning.finish()
  const chapter = await provider.request(2)
  const text = '小舟刚合上信箱，月亮就悄悄地睡着了。'
  chapter.send(text)
  chapter.finish()
  await creator.getByRole('button', { name: '打开书稿' }).click()
  await expect(editor(page)).toHaveText(text)
  expect(provider.posts.map((body) => JSON.parse(body).configId)).toEqual([id, id])
  await checkClient(page)
  await page.reload()
  await expect(editor(page)).toHaveText(text)
})
