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
import { expect, test } from './studio.js'

async function visibleBranches(page: Page) {
  const links = page.locator('.react-flow__edge-path')
  await expect(links).toHaveCount(2)
  for (const edge of await links.all()) await expect(edge).toBeInViewport({ ratio: 0.9 })
  // Paths can have normal bounds even when their SVG viewport renders at 0×0.
  const surfaces = page.locator('.react-flow__edges svg:has(.react-flow__edge-path)')
  await expect(surfaces).toHaveCount(2)
  for (const svg of await surfaces.all()) {
    await expect(svg).toBeVisible()
    const box = await svg.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(0)
    expect(box?.height ?? 0).toBeGreaterThan(0)
  }
  const lines = await links.evaluateAll((paths) =>
    paths.map((path) => {
      const style = getComputedStyle(path)
      return { color: style.stroke, dashed: style.strokeDasharray !== 'none' }
    }),
  )
  expect(new Set(lines.map(({ color }) => color)).size).toBe(2)
  expect(lines.map(({ dashed }) => dashed).sort()).toEqual([false, true])
}

test('排版可撤销和重做，刷新保留布局；定位末章切回实际章节', async ({ studio: page }) => {
  await button(page, '体验示例').click()
  await expect(title(page)).toHaveValue('上岛')
  await visibleBranches(page)
  const initial = await backup(page)
  await button(page, '画布排版').click()
  await button(page, '纵向排版').click()
  await expect(saved(page)).toBeVisible()
  const layout = await backup(page)
  expect(layout.nodes).not.toEqual(initial.nodes)
  const positions = layout.nodes.map(({ x, y }) => [x, y])
  expect(new Set(positions.map((point) => point.join(','))).size).toBe(layout.nodes.length)
  await button(page, '画布排版').click()
  await button(page, '撤销位置').click()
  expect((await backup(page)).nodes).toEqual(initial.nodes)
  const menu = button(page, '画布排版')
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click()
  await button(page, '重做位置').click()
  await expect(saved(page)).toBeVisible()
  await page.reload()
  expect((await backup(page)).nodes).toEqual(layout.nodes)
  await button(page, '打开章节：留港').click()
  await expect(editor(page)).toContainText('蓝灯')
  await button(page, '定位主线末章').click()
  await expect(title(page)).toHaveValue('上岛')
  await expect(editor(page)).toContainText('紫色船票')
})

test('正文版本恢复不吞掉后写的版本，章节大纲与正文分别保存', async ({ studio: page }) => {
  await newBook(page)
  await write(page, '夜班', opening)
  await button(page, '大纲节拍').click()
  const beats = page.getByRole('textbox', { name: '每行一个节拍' })
  await beats.fill('上岛\n敲钟')
  await beats.press('ControlOrMeta+s')
  await expect(saved(page)).toBeVisible()
  await button(page, '正文').click()
  await write(page, '夜班', island)
  await button(page, '章节历史').click()
  const restoredVersion = page
    .getByRole('dialog')
    .locator('details')
    .filter({ hasText: '上岛 / 敲钟' })
    .filter({ hasText: opening })
  await restoredVersion.locator('summary').click()
  await restoredVersion.getByRole('button', { name: '恢复此版' }).click()
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(editor(page)).toHaveText(opening)
  const chapter = (await backup(page)).nodes[0]
  expect(chapter?.beats).toEqual(['上岛', '敲钟'])
  expect(chapter?.versions.some((row) => row.contentMd === island)).toBe(true)
})

test('搜索可找回已归档的旧主线，显示或隐藏归档不会删除任何正文', async ({ studio: page }) => {
  await newBook(page)
  await write(page, '夜班', opening)
  await button(page, '续写一章').click()
  await write(page, '上岛', island)
  await button(page, '打开章节：夜班').click()
  await button(page, '新建分支').click()
  await write(page, '留港', harbor)
  await button(page, '采纳为主线').click()
  await button(page, '隐藏归档').click()
  await button(page, '查找章节').click()
  await page.getByRole('searchbox', { name: '搜索章节' }).fill('紫票登船')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /上岛.*已归档/ })
    .click()
  await expect(editor(page)).toHaveText(island)
  await button(page, '显示归档').click()
  const data = await backup(page)
  expect(data.nodes).toHaveLength(3)
  expect(data.nodes.find((node) => node.id === data.mainHeadId)?.contentMd).toBe(harbor)
  expect(data.nodes.find((node) => node.title === '上岛')?.branchStatus).toBe('archived')
})

test('确认门禁与精准回查：提案不影响下游，采纳后只标出引用角色的章节', async ({ studio: page }) => {
  await newBook(page)
  await write(page, '夜班', opening)
  await button(page, '设定库').click()
  await page.getByRole('textbox', { name: '角色名称' }).fill('汪笛')
  await page.getByRole('textbox', { name: '初始位置' }).fill('灯塔山脚')
  await button(page, '保存设定').click()
  await button(page, '世界红线').click()
  await page.getByRole('textbox', { name: '世界观红线' }).fill('每夜只敲十二次钟。')
  await button(page, '添加红线').click()
  await page.keyboard.press('Escape')
  await button(page, '续写一章').click()
  await write(page, '上岛', '汪笛沿着山路上岸。')
  await button(page, '打开章节：夜班').click()
  await button(page, '新建分支').click()
  await write(page, '留港', harbor)
  await button(page, '打开章节：夜班').click()
  await button(page, '审校与状态').click()
  await page.getByRole('textbox', { name: '新位置（可选）' }).fill('藏书阁')
  await button(page, '加入待确认').click()
  await expect(page.getByText('需复核的后续章节：上岛', { exact: true })).toBeVisible()
  const pending = await backup(page)
  expect(pending.nodes.find((row) => row.title === '夜班')).toMatchObject({
    pendingDelta: { characterUpdates: [{ location: '藏书阁' }] },
    committedDelta: null,
  })
  await button(page, '打开章节：上岛').click()
  await button(page, '上下文').click()
  const detail = page.getByRole('region', { name: '写作面板' }).locator('details pre')
  await expect(detail).toHaveCount(7)
  const before = (await detail.allTextContents()).join('\n')
  expect(before).toContain('每夜只敲十二次钟。')
  expect(before).toContain('灯塔山脚')
  expect(before).not.toContain('藏书阁')
  expect(before).not.toContain(harbor)

  await button(page, '打开章节：夜班').click()
  await button(page, '审校与状态').click()
  await button(page, '确认变更').click()
  await expect(saved(page)).toBeVisible()
  await page.reload()
  const confirmed = await backup(page)
  expect(confirmed.nodes.find((row) => row.title === '夜班')).toMatchObject({
    pendingDelta: null,
    committedDelta: { characterUpdates: [{ location: '藏书阁' }] },
  })
  expect(confirmed.nodes.find((row) => row.title === '上岛')).toMatchObject({
    consistencyStatus: 'impacted',
  })
  expect(confirmed.nodes.find((row) => row.title === '留港')).toMatchObject({
    consistencyStatus: 'clean',
  })
  await button(page, '打开章节：上岛').click()
  await button(page, '上下文').click()
  await expect(detail).toHaveCount(7)
  expect((await detail.allTextContents()).join('\n')).toContain('藏书阁')
})

test('同检索词切换不同分支，只能看见直系章节上的物品、正文与位置', async ({ studio: page }) => {
  await button(page, '体验示例').click()
  await button(page, '续写一章').click()
  await write(page, '甲板', '林渡靠在船舷。')
  await button(page, '大纲节拍').click()
  await page.getByRole('combobox', { name: '叙述视角' }).selectOption('third_limited')
  await button(page, '保存章节').click()
  const inspect = async () => {
    await button(page, '上下文').click()
    await page.getByRole('textbox', { name: '上文检索词' }).fill('紫色船票')
    const detail = page.getByRole('region', { name: '写作面板' }).locator('details pre')
    await expect(detail).toHaveCount(7)
    return (await detail.allTextContents()).join('\n')
  }
  const aboard = await inspect()
  expect(aboard).toContain('紫色船票')
  expect(aboard).toContain('离岸的渡轮')
  expect(aboard).toContain('认知边界')
  expect(aboard).not.toContain('蓝灯')
  await button(page, '打开章节：留港').click()
  await button(page, '续写一章').click()
  await write(page, '回信', '林渡在值班室。')
  const ashore = await inspect()
  expect(ashore).toContain('蓝灯')
  expect(ashore).not.toContain('紫色船票')
  expect(ashore).not.toContain('离岸的渡轮')
})

test('离线提示只在作者确认后加入大纲，不改正文且能自动保存', async ({ studio: page }) => {
  await newBook(page)
  await write(page, '夜班', opening)
  await button(page, '离线提示').click()
  await page.getByRole('textbox', { name: '想探索的方向' }).fill('寻找停摆的怀表')
  await button(page, '给我提示').click()
  expect((await backup(page)).nodes[0]?.beats).toEqual([])
  await button(page, '加入大纲').click()
  await expect(page.getByRole('textbox', { name: '每行一个节拍' })).toHaveValue(/寻找停摆的怀表/)
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(editor(page)).toHaveText(opening)
  expect((await backup(page)).nodes[0]?.beats.join('\n')).toContain('寻找停摆的怀表')
})

test.describe('隐藏画布首次显示', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('手机从写作切到画布无需手动缩放，三张卡片均可见、可直接选中分支', async ({
    studio: page,
  }) => {
    await button(page, '体验示例').click()
    await expect(editor(page)).toBeInViewport()
    await button(page, '画布').tap()
    for (const name of ['夜班', '上岛', '留港']) {
      const card = page.getByRole('group', { name: `画布章节：${name}` })
      await expect(card).toBeInViewport({ ratio: 0.9 })
      await expect.poll(async () => (await card.boundingBox())?.width ?? 0).toBeGreaterThan(80)
    }
    await visibleBranches(page)
    await page.getByRole('group', { name: '画布章节：留港' }).tap()
    await expect(title(page)).toHaveValue('留港')
    await expect(editor(page)).toContainText('蓝灯')
  })
})

test('从外部粘贴纯文本：空行、缩进与字面的标签保留，重开仍是原文', async ({ studio: page }) => {
  await newBook(page)
  const prose = editor(page)
  const source = '首行\r\n\r\n  <script>安全</script>剧情\r\n末行'
  const expected = source.replaceAll('\r\n', '\n')
  // An in-page transfer exercises the editor's real paste handler without reading or
  // overwriting the machine's clipboard (including under a headed local browser).
  await prose.focus()
  await prose.evaluate((element, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
  }, source)
  const paragraphs = prose.locator('p')
  await expect(paragraphs).toHaveCount(4)
  expect(await paragraphs.allTextContents()).toEqual(expected.split('\n'))
  await expect(prose.locator('script')).toHaveCount(0)
  await prose.press('ControlOrMeta+s')
  await expect(saved(page)).toBeVisible()
  await page.reload()
  await expect(paragraphs).toHaveCount(4)
  expect(await paragraphs.allTextContents()).toEqual(expected.split('\n'))
  expect((await backup(page)).nodes[0]?.contentMd).toBe(expected)
})
