import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect } from './studio.js'

const story = '雾港的第十三声'
const opening = '夜班将尽，港钟响了十三下。'
const island = '她握着紫票登船。'
const beacon = '灯塔从海雾中升起。'
const harbor = '港口的蓝灯三闪。'
const letter = '明早请把回信交给我。'

type Backup = {
  version: number
  id: string
  title: string
  mainHeadId: string
  nodes: Array<{
    id: string
    parentId: string | null
    title: string
    contentMd: string
    branchStatus: string
    x: number
    y: number
    beats: string[]
    versions: Array<{ contentMd: string; beats: string[] }>
  }>
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByRole('textbox', { name: '章节标题', exact: true })
const editor = (page: Page) => page.getByTestId('prose-editor')
const saved = (page: Page) => page.getByText('已保存', { exact: true })

async function newBook(page: Page, bookTitle = story) {
  await button(page, '新建作品').click()
  await page.getByRole('textbox', { name: '作品名称', exact: true }).fill(bookTitle)
  await button(page, '创建作品').click()
  await expect(title(page)).toBeVisible()
}

async function write(page: Page, chapter: string, text: string) {
  await title(page).fill(chapter)
  await editor(page).fill(text)
  await editor(page).press('ControlOrMeta+s')
  await expect(saved(page)).toBeVisible()
  await expect(editor(page)).toContainText(text)
}

async function download(page: Page, action: string, suffix: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, action).click()])
  expect(file.suggestedFilename()).toMatch(new RegExp(`${suffix.replaceAll('.', '\\.')}$`, 'i'))
  const path = await file.path()
  if (!path) throw new Error('Download was not persisted')
  return (await readFile(path, 'utf8')).replace(/^\uFEFF/, '')
}

async function backup(page: Page) {
  await button(page, '导出与备份').click()
  const raw = await download(page, '导出项目备份', '.inkloom.json')
  await page.keyboard.press('Escape')
  expect(raw).not.toMatch(/"(?:api_?key\w*|providers?|master_?key|credentials?)"\s*:/i)
  return JSON.parse(raw) as Backup
}

async function importJson(page: Page, text: string) {
  await page.getByTestId('import-backup').setInputFiles({
    name: 'fog.inkloom.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text, 'utf8'),
  })
}

export {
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
}
