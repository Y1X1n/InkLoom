import type { Page } from '@playwright/test'
import {
  backup,
  button,
  editor,
  harbor,
  island,
  newBook,
  opening,
  saved,
  title,
  write,
} from './book.js'
import { alternate, generationRoute, model, rejectSecrets, test } from './provider.js'
import { expect } from './studio.js'

const ask = (page: Page) => page.getByRole('textbox', { name: '写作要求', exact: true })
const allow = (page: Page) => page.getByRole('checkbox', { name: /允许发送本次内容/ })
const draft = (page: Page) => page.getByTestId('ai-draft')
const start = (page: Page) => button(page, '开始生成')
const accept = (page: Page) => button(page, '采纳草稿')
const restored = '守塔人收到了第十三封回信。'
const first = '晨雾褪去，'
const last = '钟声沉入海底。'

async function create(page: Page) {
  await newBook(page)
  await write(page, '夜班', opening)
}

async function open(page: Page, mode: '生成大纲' | '续写正文' | '改写选段' = '续写正文') {
  await button(page, 'AI 助手').click()
  await button(page, mode).click()
  await expect(ask(page)).toBeVisible()
}

async function send(page: Page) {
  await expect(allow(page)).not.toBeChecked()
  await expect(start(page)).toBeDisabled()
  await allow(page).check()
  await start(page).click()
}

async function noAcceptance(page: Page) {
  await expect
    .poll(async () => (await accept(page).isVisible()) && (await accept(page).isEnabled()))
    .toBe(false)
}

// Chromium can evict an NDJSON body as soon as a consumer cancels after an
// error frame. Read a clone for these two failure cases; the app keeps its
// original stream. Cancellation tests run separately without this observer.
async function watchFailure(page: Page) {
  await page.evaluate((path) => {
    const request = window.fetch
    window.fetch = async (...args) => {
      const response = await request(...args)
      if (response.url.endsWith(path)) {
        window.fetch = request
        Object.defineProperty(window, 'observedFailure', { value: response.clone().text() })
      }
      return response
    }
  }, generationRoute)
  return () => page.evaluate(() => Reflect.get(window, 'observedFailure') as Promise<string>)
}

async function apply(page: Page) {
  await accept(page).click()
  await expect(page.getByText('已采纳草稿', { exact: true })).toBeVisible()
  await expect(saved(page)).toBeVisible()
}

async function selectWord(page: Page, word: string, end = true) {
  await editor(page).focus()
  await editor(page)
    .locator('p')
    .last()
    .evaluate(
      (p, phrase) => {
        const node = p.firstChild
        if (!(node instanceof Text)) throw new Error('Expected text in the active paragraph')
        const offset = phrase.end
          ? node.data.lastIndexOf(phrase.word)
          : node.data.indexOf(phrase.word)
        if (offset < 0) throw new Error('Test phrase not present')
        window.getSelection()?.setBaseAndExtent(node, offset, node, offset + phrase.word.length)
      },
      { word, end },
    )
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(word)
}

test('续写：只发送展示并同意的本支内容，逐块预览，采纳前原稿不变', async ({
  ai: { page, provider },
}) => {
  await create(page)
  await button(page, '续写一章').click()
  await write(page, '上岛', island)
  await button(page, '打开章节：夜班').click()
  await button(page, '新建分支').click()
  const old = '旧稿暗号：候鸟返航。'
  await write(page, '留港', old)
  await write(page, '留港', harbor)
  await button(page, '续写一章').click()
  await write(page, '回信', restored)
  await button(page, '打开章节：留港').click()
  const before = await backup(page)
  expect(
    before.nodes.find((x) => x.title === '留港')?.versions.some((v) => v.contentMd === old),
  ).toBe(true)
  await open(page)
  await ask(page).fill('等待下一封信。')
  await allow(page).check()
  const direction = '寻找白色候船室。'
  await ask(page).fill(direction)
  await expect(allow(page)).not.toBeChecked()
  await page.locator('summary').filter({ hasText: '查看发送内容' }).click()
  const plain = page.locator('.writer-plain')
  await expect(plain).toBeVisible()
  await page.locator('summary').filter({ hasText: '查看原始请求 JSON' }).click()
  const disclosed = page.getByTestId('ai-request')
  await expect(disclosed).toContainText(direction)
  const raw = await disclosed.innerText()
  const approved = JSON.parse(raw)
  const [system, user] = approved.messages
  expect(await plain.textContent()).toBe([system.content, user.content].join('\n\n'))
  expect(raw).toContain(opening)
  expect(raw).toContain(harbor)
  for (const hidden of [old, island, restored]) expect(raw).not.toContain(hidden)
  expect(provider.posts).toHaveLength(0)
  expect(provider.calls).toHaveLength(0)
  await send(page)
  const response = await provider.request()
  expect(provider.posts).toHaveLength(1)
  const posted = JSON.parse(provider.posts[0] ?? '{}')
  expect(posted).toEqual(approved)
  expect(posted.configId).toEqual(expect.any(String))
  expect(Object.keys(posted).sort()).toEqual([
    'configId',
    'maxOutputTokens',
    'messages',
    'provider',
    'requestId',
    'task',
  ])
  expect(posted).toMatchObject({ provider: 'openai', task: 'continue' })
  expect(response.payload).toEqual({
    model,
    stream: true,
    messages: posted.messages,
    max_completion_tokens: posted.maxOutputTokens,
    store: false,
  })
  rejectSecrets(response.payload)
  response.send(first)
  await expect(draft(page)).toHaveText(first)
  await noAcceptance(page)
  await expect(editor(page)).toHaveText(harbor)
  response.send(last)
  await expect(draft(page)).toHaveText(first + last)
  await noAcceptance(page)
  response.finish()
  await expect(accept(page)).toBeEnabled()
  await expect(editor(page)).toHaveText(harbor)
  expect(await backup(page)).toEqual(before)
  await apply(page)
  await page.reload()
  await expect(title(page)).toHaveValue('留港')
  const persisted = await backup(page)
  rejectSecrets(persisted)
  const chapter = persisted.nodes.find((node) => node.title === '留港')
  expect(chapter?.contentMd).toBe(`${harbor}\n\n${first}${last}`)
  expect(chapter?.versions.at(-1)?.contentMd).toBe(harbor)
  expect(persisted.nodes.filter((n) => n.title !== '留港')).toEqual(
    before.nodes.filter((n) => n.title !== '留港'),
  )
  expect(provider.calls).toHaveLength(1)
})

test('大纲：只追加可用节拍，不替换已有大纲或正文', async ({ ai: { page, provider } }) => {
  await create(page)
  await button(page, '大纲节拍').click()
  await page.getByRole('textbox', { name: '每行一个节拍' }).fill('交接班')
  await button(page, '保存章节').click()
  await expect(saved(page)).toBeVisible()
  await button(page, '正文').click()
  await open(page, '生成大纲')
  await send(page)
  const response = await provider.request()
  expect(JSON.parse(provider.posts[0] ?? '{}').task).toBe('outline')
  response.send('1. 寻找失物\r\n\r\n- 送还船票')
  response.finish()
  await apply(page)
  await page.reload()
  await expect(editor(page)).toHaveText(opening)
  const chapter = (await backup(page)).nodes[0]
  expect(chapter?.beats).toEqual(['交接班', '寻找失物', '送还船票'])
  expect(chapter?.contentMd).toBe(opening)
})

test('改写：前有 emoji、同词重复，仅第二处选区被替换，版本保留原稿', async ({
  ai: { page, provider },
}) => {
  const original = '城中🌕有两盏雾灯，第二盏雾灯不亮。'
  await newBook(page)
  await write(page, '夜班', original)
  await selectWord(page, '雾灯')
  await open(page, '改写选段')
  await ask(page).fill('只改写本词')
  await send(page)
  const response = await provider.request()
  expect(JSON.parse(provider.posts[0] ?? '{}').task).toBe('rewrite')
  response.send('航标')
  response.finish()
  await expect(accept(page)).toBeEnabled()
  await expect(editor(page)).toHaveText(original)
  await apply(page)
  await page.reload()
  await expect(editor(page)).toHaveText('城中🌕有两盏雾灯，第二盏航标不亮。')
  expect((await backup(page)).nodes[0]?.versions.at(-1)?.contentMd).toBe(original)
})

test('正文改动后旧预览不可采纳，刷新只保留作者最新手稿', async ({ ai: { page, provider } }) => {
  await create(page)
  await open(page)
  await send(page)
  const response = await provider.request()
  response.send(first + last)
  response.finish()
  await expect(accept(page)).toBeEnabled()
  await editor(page).fill(restored)
  await noAcceptance(page)
  await editor(page).press('ControlOrMeta+s')
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(editor(page)).toHaveText(restored)
  expect(JSON.stringify(await backup(page))).not.toContain(first)
})

test('另一窗口只改了标题，旧窗口也不能用相同正文越过版本校验', async ({
  ai: { page, provider },
}) => {
  await create(page)
  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(editor(other)).toHaveText(opening)
  await open(page)
  await send(page)
  const response = await provider.request()
  response.send(restored)
  response.finish()
  await expect(accept(page)).toBeEnabled()
  await title(other).fill('凌晨换班')
  await title(other).press('ControlOrMeta+s')
  await expect(saved(other)).toBeVisible()
  await expect(editor(other)).toHaveText(opening)
  await accept(page).click()
  await expect(page.getByText(/过期|其他窗口|发生变化|已更新/).first()).toBeVisible()
  await expect(editor(page)).toHaveText(opening)
  await page.reload()
  await expect(title(page)).toHaveValue('凌晨换班')
  await expect(editor(page)).toHaveText(opening)
  expect(JSON.stringify(await backup(page))).not.toContain(restored)
})

test('改写：变更为另一处相同文字后，已生成的改稿不能误贴到新选区', async ({
  ai: { page, provider },
}) => {
  const original = '看见白帆，又看见白帆。'
  await newBook(page)
  await write(page, '夜班', original)
  await selectWord(page, '白帆')
  await open(page, '改写选段')
  await send(page)
  const response = await provider.request()
  response.send('乌篷')
  response.finish()
  await expect(accept(page)).toBeEnabled()
  await selectWord(page, '白帆', false)
  await noAcceptance(page)
  await page.reload()
  await expect(editor(page)).toHaveText(original)
})

test('停止生成会中断上游；首块与后续内容都不进入本地稿件', async ({ ai: { page, provider } }) => {
  await create(page)
  const before = await backup(page)
  await open(page)
  await send(page)
  const response = await provider.request()
  response.send(first)
  await expect(draft(page)).toHaveText(first)
  await button(page, '停止生成').click()
  await expect.poll(() => response.signal?.aborted || response.cancelled).toBe(true)
  await noAcceptance(page)
  if (!response.cancelled) {
    response.send(last)
    response.finish()
  }
  await expect(editor(page)).toHaveText(opening)
  await expect(draft(page)).not.toHaveText(first + last)
  await page.reload()
  expect(await backup(page)).toEqual(before)
})

test('切换章节时取消生成，不能把原章的迟到回复写进新章', async ({ ai: { page, provider } }) => {
  await create(page)
  await button(page, '续写一章').click()
  await write(page, '上岛', island)
  const before = await backup(page)
  await open(page)
  await send(page)
  const response = await provider.request()
  response.send(first)
  await expect(draft(page)).toHaveText(first)
  await button(page, '打开章节：夜班').click()
  await expect.poll(() => response.signal?.aborted || response.cancelled).toBe(true)
  await expect(editor(page)).toHaveText(opening)
  await expect(draft(page)).not.toBeVisible()
  await noAcceptance(page)
  expect(await backup(page)).toEqual(before)
})

for (const failure of ['限流', '半途断流'] as const) {
  test(`${failure}：不伪造成功或自动重发，重新授权后可重试和丢弃`, async ({
    ai: { page, provider },
  }) => {
    await create(page)
    const before = await backup(page)
    await open(page)
    if (failure === '限流') provider.nextStatus = 429
    const observed = await watchFailure(page)
    await send(page)
    const reply = await provider.request()
    if (failure === '半途断流') {
      reply.send(first)
      await expect(draft(page)).toHaveText(first)
      reply.disconnect()
    }
    await expect(button(page, '重试')).toBeVisible()
    const body = await observed()
    expect(body).toContain(failure === '限流' ? 'rate_limited' : 'upstream')
    rejectSecrets(body)
    await expect(page.getByRole('alert')).toContainText(failure === '限流' ? '限流' : '未能完成')
    rejectSecrets(await page.content())
    await noAcceptance(page)
    expect(provider.posts).toHaveLength(1)
    expect(provider.calls).toHaveLength(1)
    await expect(allow(page)).not.toBeChecked()
    await allow(page).check()
    await button(page, '重试').click()
    const retry = await provider.request(2)
    retry.send(restored)
    retry.finish()
    await expect(draft(page)).toHaveText(restored)
    await expect(accept(page)).toBeEnabled()
    await button(page, '丢弃草稿').click()
    await noAcceptance(page)
    await page.reload()
    expect(await backup(page)).toEqual(before)
  })
}

test.describe('无模型凭据', () => {
  test.use({ configured: false })
  test('本机没有配置时明确不可用，不降级成伪 AI，不妨碍手写', async ({
    ai: { page, provider },
  }) => {
    await create(page)
    await open(page)
    await expect(start(page)).toBeDisabled()
    await expect(page.getByRole('status').filter({ hasText: /未配置|没有配置/ })).toBeVisible()
    await noAcceptance(page)
    await button(page, '关闭 AI 助手').click()
    await write(page, '夜班', restored)
    await page.reload()
    await expect(editor(page)).toHaveText(restored)
    expect(provider.posts).toHaveLength(0)
    expect(provider.calls).toHaveLength(0)
  })
})

test('纯浏览器模式：标明离线、禁止调用，不阻断普通写作', async ({ studio: page }) => {
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith(generationRoute)) posts.push(r.url())
  })
  await create(page)
  await button(page, 'AI 助手').click()
  await expect(
    page.getByRole('status').filter({ hasText: /离线编辑器|本机 AI 服务/ }),
  ).toBeVisible()
  await noAcceptance(page)
  await button(page, '关闭 AI 助手').click()
  await write(page, '夜班', restored)
  await page.reload()
  await expect(editor(page)).toHaveText(restored)
  expect(posts).toHaveLength(0)
})

test('390px 授权仅限本次模型和任务，切换至 DeepSeek 或改模式后须重新勾选', async ({
  ai: { page, provider },
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await create(page)
  await open(page)
  const select = page.getByRole('combobox', { name: 'AI 模型' })
  await expect(select).toHaveValue('openai')
  await expect(select).toBeInViewport()
  await expect(allow(page)).toBeInViewport()
  await expect(start(page)).toBeInViewport()
  await allow(page).check()
  await select.selectOption('deepseek')
  await expect(allow(page)).not.toBeChecked()
  await expect(start(page)).toBeDisabled()
  await allow(page).check()
  await button(page, '生成大纲').click()
  await expect(allow(page)).not.toBeChecked()
  expect(provider.calls).toHaveLength(0)
  expect(provider.posts).toHaveLength(0)
  await send(page)
  const reply = await provider.request()
  const posted = JSON.parse(provider.posts[0] ?? '{}')
  expect(posted).toMatchObject({ provider: 'deepseek', task: 'outline' })
  expect(reply.payload).toEqual({
    model: alternate,
    stream: true,
    messages: posted.messages,
    max_tokens: posted.maxOutputTokens,
    thinking: { type: 'disabled' },
  })
  reply.send('寻找失物')
  reply.finish()
  await expect(accept(page)).toBeEnabled()
  await expect(accept(page)).toBeInViewport()
  await expect(button(page, '丢弃草稿')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await apply(page)
  await expect(page.getByRole('textbox', { name: '每行一个节拍' })).toHaveValue('寻找失物')
  await button(page, '撤销采纳').click()
  await expect(page.getByRole('textbox', { name: '每行一个节拍' })).toHaveValue('')
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(editor(page)).toHaveText(opening)
  expect((await backup(page)).nodes[0]?.beats).toEqual([])
})
