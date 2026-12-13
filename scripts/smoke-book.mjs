import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const concept = '每次退潮，旧邮局都会收到一封从海底寄来的信。'
const outline = {
  title: '低潮来信',
  synopsis: '值夜的邮递员试图送出一封来自水下的信。',
  style: '短句，第三人称。',
  characters: [{ name: '林珊', description: '守在海岸邮局的邮递员。' }],
  rules: ['退潮时才有来信。'],
  chapters: [
    { title: '邮戳', summary: '林珊认出信上的旧邮戳。', beats: ['辨认日期'] },
    { title: '浮桥', summary: '她顺着浮桥找到收件人的名字。', beats: ['发现铜牌'] },
    { title: '回邮', summary: '她赶在潮水回来前寄出回信。', beats: ['写下回信'] },
  ],
}
const chapters = [
  '信封微微发潮，邮戳上却印着明天。',
  '浮桥尽头钉着一块生锈的铜牌。',
  '潮声漫过脚背时，林珊松开了手。',
]

// Inside the disposable test server only. No network fallback is possible.
export function simulate(mode, model, marker) {
  let count = 0
  return async (url, init) => {
    console.log('fake-upstream-call')
    assert.equal(mode, 'book')
    assert.equal(url, 'https://api.openai.com/v1/chat/completions')
    assert.equal(init.redirect, 'error')
    assert.ok(new Headers(init.headers).get('Authorization') === `Bearer ${marker}`)
    assert.ok(!init.body.includes(marker))
    const request = JSON.parse(init.body)
    assert.equal(request.model, model)
    const input = JSON.stringify(request.messages)
    const n = count++
    if (n === 0) assert.equal(request.messages[1].content, 'OK')
    else if (n === 1) assert.ok(input.includes(concept))
    else {
      assert.ok(input.includes(outline.chapters[n - 2].title))
      if (n > 2) assert.ok(input.includes(chapters[n - 3]))
    }
    const reply = ['OK', JSON.stringify(outline), ...chapters][n]
    assert.ok(reply)
    const cut = Math.floor(reply.length / 2)
    const frames = [reply.slice(0, cut), reply.slice(cut)].map((content) => ({
      delta: { content },
      finish_reason: null,
    }))
    frames.push({ delta: {}, finish_reason: 'stop' })
    const stream = frames
      .map((choice) => `data: ${JSON.stringify({ choices: [{ index: 0, ...choice }] })}\n\n`)
      .join('')
    return new Response(`${stream}data: [DONE]\n\n`, {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }
}

function executable() {
  if (process.platform !== 'win32') return
  for (const directory of [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA,
  ]) {
    if (!directory) continue
    for (const path of [
      'Google/Chrome/Application/chrome.exe',
      'Microsoft/Edge/Application/msedge.exe',
    ]) {
      const binary = join(directory, path)
      if (existsSync(binary)) return binary
    }
  }
}

export async function verifyBook(origin, model, marker, run) {
  const { chromium, expect } = await import('@playwright/test')
  const browser = await chromium.launch({ executablePath: executable(), headless: true })
  try {
    // One private browser context stays alive across two separate Node processes.
    const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block' })
    const failures = []
    const tasks = []
    await context.route('**/*', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin && url.protocol !== 'data:') {
        failures.push('Unexpected outbound browser request')
        return route.abort()
      }
      if (
        url.href.includes(marker) ||
        (url.pathname !== '/api/v1/ai/configure' && req.postData()?.includes(marker))
      ) {
        failures.push('Unexpected credential transmission')
        return route.abort()
      }
      if (url.pathname === '/api/v1/ai/generate') tasks.push(req.postDataJSON().task)
      return route.continue()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', () => failures.push('Browser exception'))
    page.on('console', (msg) => {
      if (msg.text().includes(marker)) failures.push('Log leak')
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const dialog = page.getByRole('dialog')
    const field = (name) => dialog.getByLabel(name, { exact: true })
    async function backup() {
      await page.getByText('已保存', { exact: true }).waitFor()
      await button('导出与备份').click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        button('导出项目备份').click(),
      ])
      const raw = readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, '')
      assert.ok(!raw.includes(marker) && !raw.includes('"configId"'))
      const project = JSON.parse(raw)
      assert.equal(project.title, outline.title)
      assert.equal(project.autopilot.status, 'complete')
      assert.equal(project.autopilot.completed, 3)
      assert.deepEqual(
        project.nodes.map((item) => item.contentMd),
        chapters,
      )
      assert.deepEqual(
        project.nodes.map((item) => item.title),
        outline.chapters.map((item) => item.title),
      )
      return project
    }
    let original
    await run('book', async () => {
      await page.goto(origin)
      await button('模型设置').click()
      await dialog.getByRole('combobox', { name: '服务商', exact: true }).selectOption('openai')
      const key = field('API 密钥')
      await expect(key).toHaveAttribute('type', 'password')
      await field('模型 ID').fill(model)
      await key.fill(marker)
      await button('保存配置').click()
      await expect(key).toHaveValue('')
      await button('测试连接').click()
      const [checked] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/v1/ai/test')),
        button('确认测试').click(),
      ])
      assert.deepEqual(await checked.json(), { ok: true })
      await dialog.getByText('连接成功。', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await expect(dialog).not.toBeVisible()
      await button('一键创作').click()
      await field('故事创意').fill(concept)
      await field('章节数').fill('3')
      await field('每章目标字数').fill('300')
      const consent = dialog.getByRole('checkbox', { name: /允许本次自动创作/ })
      await expect(consent).not.toBeChecked()
      await expect(button('开始创作')).toBeDisabled()
      assert.deepEqual(tasks, [])
      await consent.check()
      await button('开始创作').click()
      await dialog
        .getByText(/创作完成/)
        .first()
        .waitFor({ timeout: 20000 })
      await button('打开书稿').click()
      original = await backup()
      assert.deepEqual(tasks, ['plan', 'chapter', 'chapter', 'chapter'])
      await page.goto('about:blank')
    })
    await run('reopen', async () => {
      await page.goto(origin)
      const clear = await page.evaluate(async () => {
        const session = document.querySelector('meta[name="inkloom-session"]').content
        const response = await fetch('/api/v1/ai/providers', {
          headers: { 'X-InkLoom-Session': session },
        })
        const { providers } = await response.json()
        return (
          providers.length === 2 &&
          providers.every((p) => !p.configured && p.model === null && p.configId === null)
        )
      })
      assert.ok(clear)
      const restored = await backup()
      assert.equal(restored.id, original.id)
      assert.deepEqual(restored.nodes, original.nodes)
      assert.deepEqual(restored.autopilot, original.autopilot)
    })
    assert.deepEqual(failures, [])
    console.log(
      'Browser package passed: local setup, synthetic connection check, one plan + three chapters, export, restart with no credentials and all chapters retained.',
    )
  } finally {
    await browser.close()
  }
}
