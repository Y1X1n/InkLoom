import {
  backup,
  beacon,
  button,
  download,
  editor,
  harbor,
  importJson,
  island,
  letter,
  newBook,
  opening,
  saved,
  story,
  title,
  write,
} from './book.js'
import { expect, test, withArchive } from './studio.js'

test('写作与刷新：新书可保存中文、标点，重开不依赖密钥', async ({ studio: page }) => {
  await newBook(page)
  await write(page, '夜班', opening)
  await page.reload()
  await expect(title(page)).toHaveValue('夜班')
  await expect(editor(page)).toContainText(opening)
  await expect(button(page, '切换作品')).toContainText(story)
})

test('分叉 → 采纳 → 撤销 → 再采纳：只导出当前主线，完整备份能恢复两条路径', async ({
  studio: page,
  freshReader,
}) => {
  await newBook(page)
  await write(page, '夜班', opening)
  await button(page, '续写一章').click()
  await write(page, '上岛', island)
  await button(page, '续写一章').click()
  await write(page, '灯塔', beacon)
  await button(page, '打开章节：夜班').click()
  await expect(editor(page)).toContainText(opening)
  await button(page, '新建分支').click()
  await write(page, '留港', harbor)
  await button(page, '续写一章').click()
  await write(page, '回信', letter)

  const initial = await backup(page)
  expect(initial.nodes).toHaveLength(5)
  expect(initial.nodes.find((node) => node.id === initial.mainHeadId)?.title).toBe('灯塔')
  await button(page, '采纳为主线').click()
  await button(page, '撤销主线切换').click()
  const undone = await backup(page)
  expect(undone.mainHeadId).toBe(initial.mainHeadId)
  expect(undone.nodes).toEqual(initial.nodes)
  await button(page, '打开章节：回信').click()
  await button(page, '采纳为主线').click()
  await expect(saved(page)).toBeVisible()
  await page.reload()

  await button(page, '导出与备份').click()
  const txt = await download(page, '导出 TXT', '.txt')
  const md = await download(page, '导出 Markdown', '.md')
  await page.keyboard.press('Escape')
  for (const content of [txt, md]) {
    expect(content).toContain(opening)
    expect(content).toContain(harbor)
    expect(content).toContain(letter)
    expect(content.indexOf(opening)).toBeLessThan(content.indexOf(harbor))
    expect(content.indexOf(harbor)).toBeLessThan(content.indexOf(letter))
    expect(content).not.toContain(island)
    expect(content).not.toContain(beacon)
  }
  const before = await backup(page)
  expect(before.version).toBe(1)
  expect(before.nodes).toHaveLength(5)
  expect(before.nodes.find((node) => node.id === before.mainHeadId)?.title).toBe('回信')
  const chapters = new Map(before.nodes.map((node) => [node.title, node]))
  for (const [name, parent, text, branchStatus] of [
    ['夜班', null, opening, 'mainline'],
    ['上岛', '夜班', island, 'archived'],
    ['灯塔', '上岛', beacon, 'archived'],
    ['留港', '夜班', harbor, 'mainline'],
    ['回信', '留港', letter, 'mainline'],
  ] as const) {
    expect(chapters.get(name)).toMatchObject({
      parentId: parent ? chapters.get(parent)?.id : null,
      contentMd: text,
      branchStatus,
    })
  }
  await expect(button(freshReader, '新建作品')).toBeVisible()
  await expect(button(freshReader, '打开本地书架')).toHaveCount(0)
  await importJson(freshReader, JSON.stringify(before))
  await expect(button(freshReader, '切换作品')).toContainText(`${story}（副本）`)
  await expect(saved(freshReader)).toBeVisible()
  await freshReader.reload()
  await expect(editor(freshReader)).toHaveText(letter)
  const restored = await backup(freshReader)
  expect(restored.id).not.toBe(before.id)
  expect(restored.nodes).toEqual(before.nodes)
  expect(restored.mainHeadId).toBe(before.mainHeadId)
  await importJson(page, JSON.stringify(before))
  await expect(button(page, '切换作品')).toContainText(`${story}（副本）`)
  await expect(saved(page)).toBeVisible()
  await page.reload()
  const copy = await backup(page)
  expect(copy.id).not.toBe(before.id)
  expect(copy.nodes).toEqual(before.nodes)
  expect(copy.mainHeadId).toBe(before.mainHeadId)
  await button(page, '切换作品').click()
  await page.getByText(story, { exact: true }).click()
  expect(await backup(page)).toEqual(before)
})

for (const invalid of ['JSON 语法错误', '错误版本', '叙事树成环'] as const) {
  test(`不合法备份不覆盖原作：${invalid}`, async ({ studio: page }) => {
    await newBook(page)
    await write(page, '夜班', opening)
    const before = await backup(page)
    const corrupted = structuredClone(before)
    const root = corrupted.nodes.find((node) => node.parentId === null)
    if (!root) throw new Error('Initial project did not contain a root chapter')
    if (invalid === '叙事树成环') root.parentId = root.id
    if (invalid === '错误版本') corrupted.version = 999
    await importJson(page, invalid === 'JSON 语法错误' ? '{' : JSON.stringify(corrupted))
    await expect(page.getByRole('alert')).toBeVisible()
    await page.reload()
    await expect(editor(page)).toContainText(opening)
    expect(await backup(page)).toEqual(before)
  })
}

test.describe('窄屏与键盘', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('390px 可建稿、按键保存、打开目录并返回正文', async ({ studio: page }) => {
    await newBook(page)
    await write(page, '夜班', opening)
    await expect(button(page, '目录')).toBeInViewport()
    await button(page, '目录').press('Enter')
    await button(page, '打开章节：夜班').click()
    await expect(editor(page)).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    )
    await page.reload()
    await expect(editor(page)).toContainText(opening)
  })
})
test('跨章快速写作：切换发生在自动保存前，草稿不能写到另一章', async ({ studio: page }) => {
  await newBook(page)
  await title(page).fill('夜班')
  await editor(page).fill(opening)
  await button(page, '续写一章').click()
  await expect(editor(page)).not.toContainText(opening)
  await title(page).fill('上岛')
  await editor(page).fill(island)
  await button(page, '打开章节：夜班').click()
  await expect(editor(page)).toContainText(opening)
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(title(page)).toHaveValue('夜班')
  await expect(editor(page)).toContainText(opening)
  await button(page, '打开章节：上岛').click()
  await expect(editor(page)).toContainText(island)
})

test('两窗口冲突：后保存的旧版本只能另存，原稿不被替换', async ({ studio: first }) => {
  await newBook(first)
  await write(first, '夜班', opening)
  const other = await first.context().newPage()
  await other.goto(first.url())
  await expect(editor(other)).toContainText(opening)
  await write(first, '夜班', island)
  await editor(other).fill(harbor)
  await editor(other).press('ControlOrMeta+s')
  await expect(other.getByRole('alert')).toContainText('其他窗口')
  await expect(editor(other)).toContainText(harbor)
  await button(other, '另存为副本').click()
  await expect(button(other, '切换作品')).toContainText(`${story}（副本）`)
  await expect(saved(other)).toBeVisible()
  await other.reload()
  await expect(editor(other)).toHaveText(harbor)
  const savedCopy = await backup(other)
  expect(savedCopy.nodes[0]?.contentMd).toBe(harbor)
  await button(other, '切换作品').click()
  await other.getByText(story, { exact: true }).click()
  await expect(editor(other)).toHaveText(island)
  const original = await backup(other)
  expect(original.nodes[0]?.contentMd).toBe(island)
  expect(original.id).not.toBe(savedCopy.id)
})

test('存储被禁用时明确警告，仍可将未保存文字导出为备份', async ({ studio: page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined })
  })
  await page.reload()
  await expect(page.getByRole('alert')).toBeVisible()
  await newBook(page)
  await editor(page).fill(opening)
  await editor(page).press('ControlOrMeta+s')
  await expect(page.getByRole('alert')).toContainText('保存失败')
  const rescued = await backup(page)
  expect(rescued.nodes[0]?.contentMd).toContain(opening)
})

test('新建作品对话框不接受空标题，Escape 关闭后没有创建空白稿', async ({ studio: page }) => {
  await button(page, '新建作品').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('textbox', { name: '作品名称', exact: true }).fill('    ')
  await expect(button(page, '创建作品')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await expect(button(page, '新建作品')).toBeVisible()
  await expect(button(page, '打开本地书架')).toHaveCount(0)
})

test('五百章以上备份：还原、定位末章、刷新、导出不截断', async ({ studio: page }) => {
  await newBook(page)
  await write(page, '夜班', opening)
  const template = await backup(page)
  const first = template.nodes[0]
  if (!first) throw new Error('Missing initial chapter')
  const count = 501
  const extended = {
    ...template,
    mainHeadId: `chapter-${count}`,
    nodes: Array.from({ length: count }, (_, i) => ({
      ...first,
      id: `chapter-${i + 1}`,
      parentId: i === 0 ? null : `chapter-${i}`,
      title: `第${i + 1}章`,
      contentMd: `灯塔来信〔${i + 1}〕。`,
      x: i * 300,
      y: 0,
      versions: [],
    })),
  }
  await importJson(page, JSON.stringify(extended))
  await expect(title(page)).toHaveValue('第501章', { timeout: 15_000 })
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(editor(page)).toContainText('灯塔来信〔501〕。', { timeout: 15_000 })
  await button(page, '导出与备份').click()
  const content = await download(page, '导出 TXT', '.txt')
  const chapters = [...content.matchAll(/灯塔来信〔([0-9]+)〕。/gu)].map((match) =>
    Number(match[1]),
  )
  expect(chapters).toEqual(Array.from({ length: count }, (_, index) => index + 1))
})
test('本机版本库：重复保存去重，重开 SQLite 后在新书架恢复副本', async ({
  browser,
  page,
}, info) => {
  const file = info.outputPath('archive.sqlite')
  const firstTitle = '雾港手稿'
  const differentTitle = '值班日历'
  const firstDraft = '海风翻过十八张日历。'
  await withArchive(page, file, async (author) => {
    await newBook(author, firstTitle)
    await write(author, '夜班', opening)
    await button(author, '续写一章').click()
    await write(author, '上岛', island)
    await button(author, '导出与备份').click()
    await expect(author.getByText('尚无本机版本。')).toBeVisible()
    await button(author, '保存本机版本').click()
    await expect(author.getByText('已保存到本机版本库。')).toBeVisible()
    await button(author, '保存本机版本').click()
    await expect(author.getByText('内容与已有版本相同，未重复保存。')).toBeVisible()
    await expect(author.getByRole('option')).toHaveCount(2)
  })

  const clean = await browser.newContext({
    serviceWorkers: 'block',
    locale: 'zh-CN',
    viewport: { width: 1440, height: 960 },
  })
  try {
    await withArchive(await clean.newPage(), file, async (reader) => {
      await newBook(reader, differentTitle)
      await write(reader, '一月', firstDraft)
      await button(reader, '导出与备份').click()
      const archive = reader.getByRole('combobox', { name: '选择要恢复的版本（所有作品）' })
      await expect(archive.getByRole('option')).toHaveCount(2)
      await expect(archive.getByRole('option').last()).toContainText(`${firstTitle} · 2 章`)
      await archive.selectOption({ index: 1 })
      await button(reader, '恢复为新作品').click()
      await expect(button(reader, '切换作品')).toContainText(`${firstTitle}（副本）`)
      await expect(saved(reader)).toBeVisible()
      await reader.reload()
      await expect(editor(reader)).toHaveText(island)
      const restored = await backup(reader)
      expect(restored.nodes.map((node) => node.contentMd)).toEqual([opening, island])
      await button(reader, '切换作品').click()
      await reader.getByText(differentTitle, { exact: true }).click()
      await expect(editor(reader)).toHaveText(firstDraft)
    })
  } finally {
    await clean.close()
  }

  const empty = await browser.newContext({ serviceWorkers: 'block', locale: 'zh-CN' })
  try {
    await withArchive(await empty.newPage(), file, async (reader) => {
      await expect(button(reader, '打开本地书架')).toHaveCount(0)
      await button(reader, '从本机版本恢复').click()
      const archive = reader.getByRole('combobox', { name: '选择要恢复的版本（所有作品）' })
      await expect(archive.getByRole('option')).toHaveCount(2)
      await archive.selectOption({ index: 1 })
      await button(reader, '恢复为新作品').click()
      await expect(button(reader, '切换作品')).toContainText(`${firstTitle}（副本）`)
      await expect(saved(reader)).toBeVisible()
      await reader.reload()
      await expect(editor(reader)).toHaveText(island)
      await button(reader, '打开章节：夜班').click()
      await expect(editor(reader)).toHaveText(opening)
    })
  } finally {
    await empty.close()
  }
})
