import { describe, expect, it } from 'vitest'
import {
  AUTO_LIMITS,
  type AutoPlan,
  type AutoProject,
  acceptAutoStep,
  addNode,
  aiRequestSchema,
  autoBudget,
  backupProject,
  buildAutoStep,
  createAutoProject,
  createDemoProject,
  estimateTokens,
  exportMainline,
  type NewAutoProject,
  parseAutoPlan,
  parseBackup,
  pauseAutoProject,
  resumeAutoProject,
  reviseAutoPlan,
  undoAutoPlan,
  updateNode,
  validateProject,
} from '../src/index.js'

const premise = '许灯在失物招领处收到了明天才会丢失的钥匙。'
const fresh = (options: Partial<NewAutoProject> = {}) =>
  createAutoProject({
    id: 'book-not-for-provider',
    premise,
    ...options,
  })
function proposal(chapterCount = 3): AutoPlan {
  return {
    title: '明天失物招领处',
    synopsis: '许灯在清晨前尝试归还一把钥匙。',
    style: '第三人称，朴素，对话克制。',
    characters: [{ name: '许灯', description: '深夜仍在岗的接待员。' }],
    rules: ['不能提前交还失物。'],
    chapters: Array.from({ length: chapterCount }, (_, i) => ({
      title: `站台第${i + 1}夜`,
      summary: `发现第${i + 1}封信。`,
      beats: [`留下线索${i + 1}`, '按下收音机开关'],
    })),
  }
}
const planned = (options: Partial<NewAutoProject> = {}) => {
  const p = fresh(options)
  return acceptAutoStep(
    p,
    buildAutoStep(p, 'plan-1'),
    JSON.stringify(proposal(p.autopilot.spec.chapterCount)),
  )
}
const write = (p: AutoProject, text: string, id = 'write-1') =>
  acceptAutoStep(p, buildAutoStep(p, id), text)

describe('自动创作：串行任务与披露上限', () => {
  it('一个创意建新书，总纲落盘成设定库和单父章节，之后逐章成稿', () => {
    let p = fresh()
    expect(autoBudget(p)).toEqual({
      remainingRequests: 4,
      maxInputTokens: 48000,
      maxOutputTokens: 16384,
    })
    expect(p.autopilot.spec).toMatchObject({ chapterCount: 3, targetWords: 1200 })
    const start = buildAutoStep(p, 'plan-1')
    expect(start.chapterIndex).toBeNull()
    expect(start.request.task).toBe('plan')
    expect(start.request.messages[1].content).toContain(premise)
    expect(start.request.messages[1].content).toContain('章节数：3')
    expect(start.request.messages[0].content).toContain('JSON')
    const plan = proposal()
    p = acceptAutoStep(p, start, `\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``)
    expect(p).toMatchObject({
      title: plan.title,
      synopsis: plan.synopsis,
      stylePrompt: plan.style,
      mainHeadId: 'chapter-3',
    })
    expect(p.entities[0]).toMatchObject(plan.characters[0] ?? {})
    expect(p.rules[0]).toMatchObject({ enabled: true, content: plan.rules[0] })
    expect(p.nodes.map((n) => n.parentId)).toEqual([null, 'root', 'chapter-2'])
    for (const [i, n] of p.nodes.entries())
      expect(n).toMatchObject({ ...plan.chapters[i], contentMd: '', branchStatus: 'mainline' })
    for (let i = 0; i < 3; i++) {
      const step = buildAutoStep(p, `next-${i}`)
      expect(step).toMatchObject({
        chapterIndex: i,
        nodeId: p.nodes[i]?.id,
        request: { task: 'chapter', maxOutputTokens: 4096 },
      })
      const serialized = step.request.messages.map((m) => m.content).join('')
      expect(serialized).toContain('不能提前交还失物')
      expect(serialized).toContain(`留下线索${i + 1}`)
      expect(serialized).not.toContain(`留下线索${i + 2}`)
      expect(serialized).not.toMatch(
        /book-not-for-provider|requestIds|plan-1|configId|previousPlan/u,
      )
      if (i > 0) expect(serialized).toContain(`上一夜的正文标记${i - 1}`)
      expect(step.preview.totalTokens).toBe(
        step.request.messages.reduce((n, m) => n + estimateTokens(m.content), 0),
      )
      expect(step.preview.characters).toBe(serialized.length)
      expect(step.preview.totalTokens).toBeLessThanOrEqual(12000)
      expect(
        aiRequestSchema.safeParse({
          ...step.request,
          provider: 'openai',
          configId: '8d1098d4-87ed-4216-b000-0a4e03e30417',
        }).success,
      ).toBe(true)
      p = acceptAutoStep(p, step, `上一夜的正文标记${i}。`)
      expect(p.autopilot.completed).toBe(i + 1)
      expect(autoBudget(p).remainingRequests).toBe(2 - i)
      expect(parseBackup(backupProject(p))).toEqual(p)
    }
    expect(exportMainline(p)).toContain('上一夜的正文标记2。')
    expect(p.autopilot.status).toBe('complete')
    expect(pauseAutoProject(p)).toEqual(p)
    expect(() => resumeAutoProject(p)).toThrow()
    expect(() => buildAutoStep(p, 'excess')).toThrow()
  })

  it('拒绝越界参数、旧书和无效请求，不向已有手动作品加入自动字段', () => {
    for (const patch of [
      { premise: '   ' },
      { premise: '长'.repeat(2001) },
      { title: '书'.repeat(161) },
      { genre: '悬'.repeat(81) },
      { chapterCount: 0 },
      { chapterCount: 11 },
      { chapterCount: 1.5 },
      { targetWords: 299 },
      { targetWords: 1801 },
    ]) {
      expect(() => fresh(patch)).toThrow()
    }
    expect(() => buildAutoStep(createDemoProject(), 'old-manuscript')).toThrow(/独立/)
    expect(() => buildAutoStep(fresh(), ' ')).toThrow(/请求/)
    const p = planned({ title: '作者的书名', chapterCount: 1, targetWords: 300, genre: '悬疑' })
    expect(p.title).toBe('作者的书名')
    expect(p.autopilot.plan?.title).toBe(p.title)
    expect(buildAutoStep(p, 'sample').request.messages[1].content).toContain('题材：悬疑')
    expect(write(p, '她在门前停下。').autopilot.status).toBe('complete')
  })

  it('无效总纲、项目补丁、章节数不匹配均不动草稿，重试只在新授权后发起', () => {
    const p = fresh()
    const start = buildAutoStep(p, 'bad-plan')
    const plan = proposal()
    for (const raw of [
      '',
      '这不是JSON',
      `前言${JSON.stringify(plan)}`,
      'x'.repeat(32001),
      JSON.stringify(proposal(2)),
      JSON.stringify({ ...plan, requestId: 'overwrite' }),
      JSON.stringify({ ...plan, rules: [] }),
      JSON.stringify({ ...plan, characters: [...plan.characters, ...plan.characters] }),
      JSON.stringify({
        ...plan,
        chapters: [
          ...plan.chapters.slice(1),
          { title: '补丁', summary: '覆盖', beats: [], patch: {} },
        ],
      }),
    ])
      expect(() => acceptAutoStep(p, start, raw)).toThrow()
    expect(p.autopilot.plan).toBeNull()
    expect(p.autopilot.requestIds).toEqual([])
    const paused = pauseAutoProject(p)
    const retry = resumeAutoProject(paused)
    expect(retry.autopilot.status).toBe('planning')
    expect(() => acceptAutoStep(retry, start, JSON.stringify(plan))).toThrow(/过期/)
    expect(
      acceptAutoStep(retry, buildAutoStep(retry, 'new'), JSON.stringify(plan)).autopilot.plan,
    ).toEqual(plan)
  })

  it('上限十章的长文首尾记忆有界，只传本章任务和已保存原文，丢弃旧稿和无关书', () => {
    let p = planned({ chapterCount: 10, targetWords: 1800 })
    expect(autoBudget(p)).toEqual({
      remainingRequests: 10,
      maxInputTokens: 120000,
      maxOutputTokens: 40960,
    })
    for (let i = 0; i < 9; i++) {
      p = write(p, `早晨${i}${'雨'.repeat(12000)}夜间记忆${i}`, `long-${i}`)
    }
    const step = buildAutoStep(p, 'long-9')
    const body = step.request.messages[1].content
    expect(body).toContain('夜间记忆8')
    expect(body).toContain('夜间记忆0')
    expect(body).toContain('早晨0')
    expect(body).not.toContain('雨'.repeat(2000))
    expect(step.preview.totalTokens).toBeLessThanOrEqual(AUTO_LIMITS.inputTokens)
    expect(step.preview.characters).toBeLessThanOrEqual(48000)
    expect(step.request.maxOutputTokens).toBe(4096)
  })

  it('过长世界观无法保留衔接前文时拒绝计划', () => {
    const giant: AutoPlan = {
      ...proposal(),
      synopsis: '甲'.repeat(700),
      style: '乙'.repeat(250),
      characters: Array.from({ length: 8 }, (_, i) => ({
        name: '角'.repeat(60) + i,
        description: '人'.repeat(300),
      })),
      rules: Array(8).fill('规'.repeat(180)),
      chapters: Array.from({ length: 3 }, () => ({
        title: '章'.repeat(160),
        summary: '摘'.repeat(300),
        beats: Array(6).fill('拍'.repeat(120)),
      })),
    }
    const spec = fresh({ premise: '念'.repeat(2000) }).autopilot.spec
    expect(() => parseAutoPlan(JSON.stringify(giant), spec)).toThrow(/过长/)
  })
})

describe('自动创作：原稿保护、断点和修订', () => {
  it('相同回包重放幂等，竞争回包和跨书应用均拒绝', () => {
    const p = planned()
    const first = buildAutoStep(p, 'first')
    const racing = buildAutoStep(p, 'second')
    const committed = acceptAutoStep(p, first, '已经落盘。')
    expect(acceptAutoStep(committed, first, '晚到的副本。')).toBe(committed)
    expect(() => write(committed, '已经落盘。', 'duplicate')).toThrow(/重复写入/)
    expect(() => acceptAutoStep(committed, racing, '迟到。')).toThrow(/过期/)
    expect(() => acceptAutoStep(planned({ id: 'other' }), first, '另一部书。')).toThrow(/另一部/)
    expect(() => buildAutoStep(committed, 'first')).toThrow(/重复/)
    expect(() => acceptAutoStep(p, { ...first, nodeId: 'chapter-2' }, '误投。')).toThrow(/目标/)
    expect(acceptAutoStep(committed, buildAutoStep(fresh(), 'plan-1'), '{}')).toEqual(committed)
    expect(committed.nodes[0]?.contentMd).toBe('已经落盘。')
  })

  it('暂停中断、断点备份和重新授权从首个空章继续，不复用进行中的响应', () => {
    const started = write(planned(), '保留这句话。')
    const interrupted = buildAutoStep(started, 'stream-id')
    const stopped = pauseAutoProject(started)
    expect(pauseAutoProject(stopped)).toEqual(stopped)
    expect(() => buildAutoStep(stopped, 'other')).toThrow(/暂停/)
    expect(() => acceptAutoStep(stopped, interrupted, '中断响应')).toThrow()
    const resumed = resumeAutoProject(parseBackup(backupProject(stopped)))
    expect(() => acceptAutoStep(resumed, interrupted, '停止后回包')).toThrow(/过期/)
    const step = buildAutoStep(resumed, 'restart')
    expect(step.chapterIndex).toBe(1)
    const next = acceptAutoStep(resumed, step, '这是重新生成的第二章。')
    expect(next.nodes[0]).toEqual(started.nodes[0])
    expect(next.nodes.map((n) => n.contentMd)).toEqual([
      '保留这句话。',
      '这是重新生成的第二章。',
      '',
    ])
    expect(next.autopilot.requestIds).toEqual(['plan-1', 'write-1', 'restart'])
  })

  it('拒绝把手改章节、已写空章、旧状态或改动后的前文当作原始基线', () => {
    const p = planned()
    const draft = updateNode(p, 'chapter-2', { contentMd: '手动写的第二章。' })
    expect(() => resumeAutoProject(draft)).toThrow(/不能|无法/)
    expect(() => resumeAutoProject(updateNode(draft, 'chapter-2', { contentMd: '' }))).toThrow(
      /历史/,
    )
    expect(() =>
      buildAutoStep(addNode(p, { id: 'side', parentId: 'root', title: '旁支' }), 'other'),
    ).toThrow(/结构/)
    expect(() => resumeAutoProject(updateNode(p, 'root', { title: '新标题' }))).toThrow()
    const started = write(p, '已经完成。')
    expect(() => resumeAutoProject(updateNode(started, 'root', { contentMd: '' }))).toThrow(
      /缺少正文/,
    )
    const step = buildAutoStep(started, 'w2')
    const edited = updateNode(started, 'root', { contentMd: '作者修改。' })
    expect(() => acceptAutoStep(edited, step, '旧上下文')).toThrow(/过期/)
    const updated = buildAutoStep(resumeAutoProject(edited), 'retry')
    expect(updated.request.messages[1].content).toContain('作者修改。')
    expect(updated.request.messages[1].content).not.toContain('已经完成。')
  })

  it('拒绝空结果、无效字符、超长正文和项目补丁，维护空章和断点原样', () => {
    const p = planned()
    for (const text of [
      '',
      '\u0000',
      '\ud800',
      '文'.repeat(32001),
      '{"contentMd":"覆盖"}',
      '```json\n{}```',
    ])
      expect(() => write(p, text)).toThrow()
    expect(p.autopilot.completed).toBe(0)
    expect(p.nodes[0]?.contentMd).toBe('')
  })

  it('快照拒绝假进度、重复编号、缺计划的已完成和未知配置字段', () => {
    const p = write(planned(), '正文第一章。')
    for (const mutation of [
      { completed: 3 },
      { completed: -1 },
      { requestIds: ['p', 'p'] },
      { plan: null },
      { plan: proposal(2) },
      { status: 'complete' },
      { revision: 0 },
      { configId: 'bad' },
      { previousPlan: proposal() },
    ]) {
      const candidate = { ...p, autopilot: { ...p.autopilot, ...mutation } }
      expect(() => validateProject(candidate)).toThrow(/autopilot/)
      expect(() => parseBackup(JSON.stringify(candidate))).toThrow()
    }
  })

  it('暂停修订总纲与章节是单次事务，支持撤销；已有正文后禁止重建', () => {
    const original = planned()
    const paused = pauseAutoProject(original)
    const updated = {
      ...proposal(),
      title: '凌晨两点',
      synopsis: '明天的时钟突然失灵。',
      rules: ['时钟不可拨回。'],
    }
    const first = updated.chapters[0]
    if (first) first.summary = '手动调整的第一章。'
    const revised = reviseAutoPlan(paused, updated)
    expect(revised.nodes[0]?.summary).toBe('手动调整的第一章。')
    expect(revised.title).toBe(updated.title)
    expect(revised.autopilot.previousPlan).toEqual(original.autopilot.plan)
    const restored = undoAutoPlan(parseBackup(backupProject(revised)))
    expect(restored.autopilot.plan).toEqual(original.autopilot.plan)
    expect(restored.nodes).toEqual(original.nodes)
    expect(() => undoAutoPlan(restored)).toThrow()
    expect(() => reviseAutoPlan(original, updated)).toThrow()
    expect(() => reviseAutoPlan(paused, proposal(2))).toThrow()
    expect(() => reviseAutoPlan(paused, { ...updated, rules: [''] })).toThrow()
    const active = resumeAutoProject(revised)
    const wire = buildAutoStep(active, 'updated').request.messages[1].content
    expect(wire).toContain('时钟不可拨回')
    expect(wire).not.toContain('不能提前交还失物')
    const wrote = write(active, '新的第一章。')
    expect(wrote.autopilot.previousPlan).toBeUndefined()
    expect(() => reviseAutoPlan(pauseAutoProject(wrote), updated)).toThrow()
    expect(paused.autopilot.plan).toEqual(original.autopilot.plan)
  })
})
