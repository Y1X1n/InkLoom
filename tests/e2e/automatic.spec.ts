import type { Page } from '@playwright/test'
import { backup, button, editor, importJson, saved, title, write } from './book.js'
import {
  alternate,
  type FakeProvider,
  generationRoute,
  model,
  rejectSecrets,
  sentinel,
  test,
} from './provider.js'
import { expect } from './studio.js'

// The rotation scenario types synthetic credentials in another tab.
test.use({ trace: 'off', screenshot: 'off' })

const premise = '凌晨两点，失物招领处总会收到明天才会丢失的东西。今晚许灯收到了自己的钥匙。'
const plan = {
  title: '明天的钥匙',
  synopsis: '许灯试图在黎明前归还一把尚未遗失的钥匙。',
  style: '第三人称，克制，短句。',
  characters: [{ name: '许灯', description: '留守旧站的夜班值守员。' }],
  rules: ['失物只能保管一夜。'],
  chapters: [
    { title: '没有失主', summary: '一把铜钥匙落在柜面。', beats: ['辨认划痕', '核对失物单'] },
    { title: '旧车票', summary: '许灯循着票根回到候车室。', beats: ['找到纸条'] },
    { title: '日出以前', summary: '她找到了归还钥匙的办法。', beats: ['开门', '交接班'] },
  ],
}
const bodies = [
  '凌晨两点，许灯认出了那道月牙形的划痕。',
  '候车室最后一排，旧票根背面有行淡字。',
  '许灯把钥匙放在明天的信箱里。',
]
const unfinished = '这句半截文字不应进入任何章节。'
const dialog = (page: Page) => page.getByRole('dialog')
const consent = (page: Page) => dialog(page).getByRole('checkbox', { name: /允许本次自动创作/ })
const action = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true })

async function prepare(page: Page) {
  await button(page, '一键创作').click()
  await dialog(page).getByRole('textbox', { name: '故事创意', exact: true }).fill(premise)
}

async function budget(page: Page, calls: number) {
  const meter = dialog(page).getByTestId('auto-budget')
  await expect(meter).toBeVisible()
  await expect(meter).toContainText(`最多 ${calls} 次请求`)
}

async function authorize(page: Page, label = '开始创作') {
  await expect(consent(page)).not.toBeChecked()
  await expect(action(page, label)).toBeDisabled()
  await consent(page).check()
  await action(page, label).click()
}

async function deliver(provider: FakeProvider, n: number, text: string, context: string) {
  const call = await provider.request(n)
  expect(JSON.stringify(call.payload.messages)).toContain(context)
  const split = Math.floor(text.length / 2)
  call.send(text.slice(0, split))
  call.send(text.slice(split))
  call.finish()
}

async function completed(page: Page, expectedPlan = plan) {
  await expect(
    dialog(page)
      .getByText(/创作完成/)
      .first(),
  ).toBeVisible()
  await action(page, '打开书稿').click()
  await expect(dialog(page)).not.toBeVisible()
  await expect(saved(page)).toBeVisible()
  const book = await backup(page)
  rejectSecrets(book)
  expect(book).toMatchObject({
    synopsis: expectedPlan.synopsis,
    stylePrompt: expectedPlan.style,
    autopilot: {
      version: 1,
      status: 'complete',
      completed: 3,
      plan: { chapters: expectedPlan.chapters },
    },
    entities: expect.arrayContaining([expect.objectContaining(expectedPlan.characters[0] ?? {})]),
    rules: expect.arrayContaining([expect.objectContaining({ content: expectedPlan.rules[0] })]),
  })
  expect(book.nodes).toHaveLength(3)
  expect(book.mainHeadId).toBe(book.nodes[2]?.id)
  for (const [i, chapter] of expectedPlan.chapters.entries()) {
    expect(book.nodes[i]).toMatchObject({
      ...chapter,
      contentMd: bodies[i],
      parentId: i === 0 ? null : book.nodes[i - 1]?.id,
      branchStatus: 'mainline',
    })
  }
  return book
}

test('只输创意：限制章数和字数，一次授权后串行完成全书，重开可以人工续改', async ({
  ai: { page, provider },
}) => {
  await prepare(page)
  const count = dialog(page).getByLabel('章节数', { exact: true })
  const words = dialog(page).getByLabel('每章目标字数', { exact: true })
  await expect(count).toHaveValue('3')
  await expect(words).toHaveValue('1200')
  await expect(dialog(page).getByRole('checkbox', { name: /总纲完成后先停/ })).not.toBeChecked()
  await consent(page).check()
  await count.fill('11')
  await expect(consent(page)).not.toBeChecked()
  await expect(consent(page)).toBeDisabled()
  await count.fill('3')
  await words.fill('299')
  await expect(consent(page)).toBeDisabled()
  await words.fill('300')
  await budget(page, 4)
  await dialog(page).locator('summary').filter({ hasText: '查看首个请求' }).click()
  const preview = dialog(page).getByTestId('auto-request')
  await expect(preview).toBeVisible()
  await expect(preview).toContainText(premise)
  const disclosed = await preview.textContent()
  expect(provider.posts).toHaveLength(0)
  await authorize(page)
  // From here through the last stop event the user takes no further action.
  await deliver(provider, 1, JSON.stringify(plan), premise)
  for (const [i, chapter] of plan.chapters.entries()) {
    const reply = await provider.request(i + 2)
    const prompt = JSON.stringify(reply.payload.messages)
    expect(prompt).toContain(chapter.title)
    if (i > 0) expect(prompt).toContain(bodies[i - 1])
    reply.send(bodies[i] ?? '')
    reply.finish()
  }
  const book = await completed(page)
  expect(book.title).toBe(plan.title)
  const requests = provider.posts.map((raw) => JSON.parse(raw))
  const [system, user] = requests[0].messages
  expect([system.content, user.content].join('\n\n')).toBe(disclosed)
  expect(provider.calls[0]?.payload.messages).toEqual(requests[0].messages)
  expect(requests.map((r) => r.task)).toEqual(['plan', 'chapter', 'chapter', 'chapter'])
  expect(new Set(requests.map((r) => r.requestId)).size).toBe(4)
  expect(new Set(requests.map((r) => r.configId)).size).toBe(1)
  expect(JSON.stringify(book)).not.toContain(requests[0].configId)
  await button(page, '打开章节：旧车票').click()
  const manual = '票根背面，作者新添了一道铅笔痕。'
  await write(page, '旧车票', manual)
  await page.reload()
  await expect(title(page)).toHaveValue('旧车票')
  await expect(editor(page)).toHaveText(manual)
  expect((await backup(page)).nodes.map((n) => n.contentMd)).toEqual([bodies[0], manual, bodies[2]])
  expect(provider.calls).toHaveLength(4)
})

for (const interruption of ['暂停', '断流'] as const) {
  test(`${interruption === '暂停' ? '暂停' : '断流后由备份恢复副本'}：保存整章，重新授权从断点续写，不重复规划或写入已完成章`, async ({
    ai: { page, provider },
  }) => {
    await prepare(page)
    const custom = '只剩一夜'
    await dialog(page).getByLabel('作品名称', { exact: true }).fill(custom)
    await authorize(page)
    await deliver(provider, 1, JSON.stringify(plan), premise)
    await deliver(provider, 2, bodies[0] ?? '', '没有失主')
    const failed = await provider.request(3)
    await expect(dialog(page).getByTestId('auto-progress')).toContainText('已写 1/3 章')
    failed.send(unfinished)
    await expect(dialog(page).getByTestId('auto-stream')).toContainText(unfinished)
    if (interruption === '暂停') {
      await action(page, '暂停创作').click()
      await expect.poll(() => failed.signal?.aborted || failed.cancelled).toBe(true)
    } else failed.disconnect()
    await expect(action(page, '继续创作')).toBeVisible()
    await expect(consent(page)).not.toBeChecked()
    expect(provider.calls).toHaveLength(3)
    await page.reload()
    await expect(button(page, '继续创作')).toBeVisible()
    const checkpoint = await backup(page)
    expect(checkpoint).toMatchObject({
      title: custom,
      autopilot: { status: 'paused', completed: 1, plan: { title: custom } },
    })
    expect(checkpoint.nodes.map((n) => n.contentMd)).toEqual([bodies[0], '', ''])
    expect(JSON.stringify(checkpoint)).not.toContain(unfinished)
    expect(provider.posts).toHaveLength(3)
    if (interruption === '断流') {
      await importJson(page, JSON.stringify(checkpoint))
      await expect(button(page, '切换作品')).toContainText(`${custom}（副本）`)
      await expect(saved(page)).toBeVisible()
      await page.reload()
      const copy = await backup(page)
      expect(copy.id).not.toBe(checkpoint.id)
      expect(copy.nodes).toEqual(checkpoint.nodes)
      expect(provider.posts).toHaveLength(3)
    }
    await button(page, '继续创作').click()
    await budget(page, 2)
    await expect(action(page, '编辑总纲')).not.toBeVisible()
    await authorize(page, '继续创作')
    await deliver(provider, 4, bodies[1] ?? '', '旧车票')
    await deliver(provider, 5, bodies[2] ?? '', '日出以前')
    const book = await completed(page)
    expect(book.title).toBe(custom)
    if (interruption === '暂停') expect(book.id).toBe(checkpoint.id)
    else {
      expect(book.id).not.toBe(checkpoint.id)
      await button(page, '切换作品').click()
      await dialog(page).getByText(custom, { exact: true }).click()
      expect(await backup(page)).toEqual(checkpoint)
    }
    expect(book.nodes.map((n) => n.id)).toEqual(checkpoint.nodes.map((n) => n.id))
    expect(book.nodes[0]).toEqual(checkpoint.nodes[0])
    expect(JSON.stringify(book)).not.toContain(unfinished)
    const calls = provider.posts.map((raw) => JSON.parse(raw))
    expect(calls.map((c) => c.task)).toEqual(['plan', 'chapter', 'chapter', 'chapter', 'chapter'])
    expect(new Set(calls.map((c) => c.requestId)).size).toBe(5)
  })
}

test('规划章数与授权不符：不生成正文，不隐式重试，也不覆盖先前作品', async ({
  ai: { page, provider },
}) => {
  await button(page, '体验示例').click()
  await expect(saved(page)).toBeVisible()
  const original = await backup(page)
  await prepare(page)
  await authorize(page)
  await deliver(
    provider,
    1,
    JSON.stringify({ ...plan, chapters: plan.chapters.slice(0, 2) }),
    premise,
  )
  await expect(action(page, '继续创作')).toBeVisible()
  await expect(consent(page)).not.toBeChecked()
  expect(provider.posts).toHaveLength(1)
  expect(provider.calls).toHaveLength(1)
  await page.reload()
  await button(page, '切换作品').click()
  await page.getByText(original.title, { exact: true }).click()
  expect(await backup(page)).toEqual(original)
  expect(provider.calls).toHaveLength(1)
})

test('先审总纲：只请求规划，作者改完摘要和规则后，才按新设定连续写三章', async ({
  ai: { page, provider },
}) => {
  await prepare(page)
  await dialog(page)
    .getByRole('checkbox', { name: /总纲完成后先停/ })
    .check()
  await budget(page, 1)
  await authorize(page)
  await deliver(provider, 1, JSON.stringify(plan), premise)
  await expect(action(page, '编辑总纲')).toBeVisible()
  await budget(page, 3)
  await expect(consent(page)).not.toBeChecked()
  expect(provider.calls).toHaveLength(1)
  await action(page, '编辑总纲').click()
  const changed = structuredClone(plan)
  const summary = '匿名来信让许灯在空站台寻找一道银色车辙。'
  const rule = '月光下所有钥匙只能转动一圈。'
  changed.chapters = changed.chapters.map((chapter, i) =>
    i === 0 ? { ...chapter, summary } : chapter,
  )
  changed.rules = [rule]
  await dialog(page).getByRole('textbox', { name: '第 1 章摘要', exact: true }).fill(summary)
  await dialog(page).getByRole('textbox', { name: '世界规则（每行一条）', exact: true }).fill(rule)
  await action(page, '保存总纲').click()
  await expect(action(page, '继续创作')).toBeVisible()
  expect(provider.posts).toHaveLength(1)
  await authorize(page, '继续创作')
  const first = await provider.request(2)
  const text = JSON.stringify(first.payload.messages)
  expect(text).toContain(summary)
  expect(text).toContain(rule)
  expect(text).not.toContain(plan.chapters[0]?.summary)
  expect(text).not.toContain(plan.rules[0])
  first.send(bodies[0] ?? '')
  first.finish()
  await deliver(provider, 3, bodies[1] ?? '', rule)
  await deliver(provider, 4, bodies[2] ?? '', rule)
  await completed(page, changed)
  expect(provider.posts).toHaveLength(4)
})

test.describe('自动创作中切换凭据', () => {
  test('下一章出站前另一窗口更换配置，不向新账户发送后续稿件', async ({
    ai: { page, provider },
  }) => {
    const other = await page.context().newPage()
    await other.goto(page.url())
    await button(other, '模型设置').click()
    const modelBox = dialog(other).getByLabel('模型 ID', { exact: true })
    await expect(modelBox).toHaveValue(model)

    // Reproduce a queued request that reaches the server *after* the credential
    // was replaced. Only hold this page's third request, never change the data.
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    await page.route(`**${generationRoute}`, async (route) => {
      if (++calls === 3) await gate
      await route.fallback()
    })
    try {
      await prepare(page)
      await authorize(page)
      await deliver(provider, 1, JSON.stringify(plan), premise)
      await deliver(provider, 2, bodies[0] ?? '', '没有失主')
      await expect.poll(() => calls).toBe(3)
      await dialog(other).getByLabel('API 密钥', { exact: true }).fill(`${sentinel}-new-owner`)
      await action(other, '保存配置').click()
      await expect(dialog(other).getByRole('status')).toContainText('配置已保存')
    } finally {
      release()
    }
    await expect(action(page, '继续创作')).toBeVisible()
    await expect(consent(page)).not.toBeChecked()
    await expect(dialog(page)).toContainText(/配置.*(变|更新|切换)/)
    await page.reload()
    const book = await backup(page)
    expect(book.nodes.map((n) => n.contentMd)).toEqual([bodies[0], '', ''])
    expect(book).toMatchObject({ autopilot: { status: 'paused', completed: 1 } })
    expect(provider.calls).toHaveLength(2)
  })
})

test('320px 长总纲：同屏确认服务商、模型、最多请求数和费用，续写按剩余章数授权', async ({
  ai: { page, provider },
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const summary = dialog(page).getByTestId('auto-consent-scope')
  async function checkScope(label: string, vendor: string, id: string, limit: number) {
    await expect(summary).toContainText(`发送本书内容至 ${vendor} · ${id}`)
    await expect(summary).toContainText(`最多 ${limit} 次请求 · 可能收费`)
    await expect(consent(page)).not.toBeChecked()
    await expect(action(page, label)).toBeDisabled()
    // Viewport assertions must not scroll to a disclosure elsewhere in the dialog.
    for (const control of [consent(page), summary, action(page, label)]) {
      await expect(control).toBeInViewport({ ratio: 0.98 })
    }
  }
  await prepare(page)
  await checkScope('开始创作', 'OpenAI', model, 4)
  await authorize(page)
  const longPlan = {
    ...plan,
    chapters: plan.chapters.map((ch) => ({
      ...ch,
      summary: ch.summary + '追查旧车站的收件记录。'.repeat(16),
    })),
  }
  await deliver(provider, 1, JSON.stringify(longPlan), premise)
  await deliver(provider, 2, bodies[0] ?? '', '没有失主')
  const writing = await provider.request(3)
  await action(page, '暂停创作').click()
  await expect.poll(() => writing.signal?.aborted || writing.cancelled).toBe(true)
  await expect(action(page, '继续创作')).toBeVisible()
  await page.reload()
  await button(page, '继续创作').click()
  await expect(dialog(page).getByTestId('auto-budget')).not.toBeInViewport()
  await checkScope('继续创作', 'OpenAI', model, 2)
  await consent(page).check()
  await dialog(page).getByRole('combobox', { name: 'AI 模型' }).selectOption('deepseek')
  await checkScope('继续创作', 'DeepSeek', alternate, 2)
  await authorize(page, '继续创作')
  const resumed = await provider.request(4)
  expect(resumed.payload.model).toBe(alternate)
  await action(page, '暂停创作').click()
  await expect.poll(() => resumed.signal?.aborted || resumed.cancelled).toBe(true)
  await checkScope('继续创作', 'DeepSeek', alternate, 2)
})
