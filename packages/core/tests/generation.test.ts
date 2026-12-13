import { describe, expect, it } from 'vitest'
import {
  addEdge,
  addNode,
  aiRequestSchema,
  applyGeneration,
  blankDelta,
  buildGenerationPlan,
  commitDelta,
  createDemoProject,
  createProject,
  deleteNode,
  estimateTokens,
  type GenerationOptions,
  generationRequestSchema,
  isGenerationCurrent,
  parseOutline,
  promote,
  proposeDelta,
  restoreVersion,
  setRule,
  updateNode,
} from '../src/index.js'

const base: GenerationOptions = {
  task: 'continue',
  requestId: 'review-1',
  instruction: '让潮声停在最紧张的一刻。',
}
const blank = () =>
  createProject({
    id: 'book-private-id',
    title: '明天失物招领处',
    synopsis: '一切失物都会提前一天被人捡到。',
  })

describe('准备写作：预览即所发', () => {
  it('每个槽位与真实请求一一对应，跨分支连线、后代、旧稿、待确认状态与本地标识不外发', () => {
    let project = addNode(createDemoProject('secret-project'), {
      parentId: 'harbor',
      id: 'reply',
      title: '未来回信',
      contentMd: '未来的真相',
    })
    project = addEdge(project, {
      id: 'sibling',
      sourceId: 'harbor',
      targetId: 'island',
      label: '跨分支口令',
      type: 'reference',
    })
    project = updateNode(project, 'harbor', { contentMd: '私有旧稿' })
    project = updateNode(project, 'harbor', { contentMd: '蓝灯前的林渡没有动。' })
    const delta = blankDelta()
    delta.characterUpdates.push({ entityId: 'lin', location: '未确认位置' })
    project = proposeDelta(project, 'night', delta)
    const plan = buildGenerationPlan(project, 'harbor', base)
    const { messages } = plan.request
    expect(messages.map((m) => m.role)).toEqual(['system', 'user'])
    const wire = messages.map((m) => m.content).join('')
    expect(wire).toContain(base.instruction)
    expect(wire).toContain('蓝灯三闪')
    expect(wire).toContain('港口的钟响了十三声')
    expect(wire).toContain('全书简介：守钟人失踪')
    expect(wire).toContain('本章提要：灯塔的蓝灯')
    expect(wire).not.toMatch(
      /紫色船票|紫票登船|跨分支口令|未来回信|未来的真相|私有旧稿|未确认位置|secret-project|review-1/u,
    )
    expect(plan.provenance).toMatchObject({
      requestId: 'review-1',
      projectId: 'secret-project',
      nodeId: 'harbor',
      pathIds: ['night', 'harbor'],
    })
    expect(plan.preview).toMatchObject({
      projectTitle: '雾港的第十三声',
      nodeTitle: '留港',
      branchStatus: 'exploring',
      selectionText: '',
      characters: wire.length,
      countMethod: 'estimate',
      truncated: false,
    })
    expect(plan.preview.totalTokens).toBe(
      messages.reduce((sum, m) => sum + estimateTokens(m.content), 0),
    )
    expect(plan.preview.totalTokens).toBeLessThanOrEqual(plan.preview.budget)
    expect(plan.slots).toHaveLength(7)
    for (const slot of plan.slots)
      expect(wire).toContain(`【槽位 ${slot.id} · ${slot.title}】\n${slot.text}`)
    expect(Object.isFrozen(plan.request.messages[0])).toBe(true)
    expect(buildGenerationPlan(project, 'harbor', base).request).toEqual(plan.request)
  })

  it('拒绝多余字段、额外消息、无效角色和模型参数，保持上游数据边界', () => {
    const { request } = buildGenerationPlan(blank(), 'root', base)
    expect(generationRequestSchema.parse(request)).toEqual(request)
    const configId = '1bd38931-cd68-4c28-93bc-49cfdd7ca840'
    expect(aiRequestSchema.safeParse({ ...request, provider: 'openai' }).success).toBe(false)
    for (const provider of ['deepseek', 'openai'])
      expect(aiRequestSchema.safeParse({ ...request, provider, configId }).success).toBe(true)
    for (const invalid of [
      { ...request, project: blank() },
      { ...request, provider: 'other' },
      { ...request, messages: [...request.messages, request.messages[1]] },
      { ...request, messages: [request.messages[1], request.messages[0]] },
      { ...request, messages: [request.messages[0], { role: 'user', content: 'a'.repeat(47999) }] },
      { ...request, messages: [request.messages[0], { role: 'user', content: '  ' }] },
      { ...request, maxOutputTokens: 4097 },
      { ...request, maxOutputTokens: 63 },
    ])
      expect(generationRequestSchema.safeParse(invalid).success).toBe(false)
    expect(aiRequestSchema.safeParse({ ...request, provider: 'other', configId }).success).toBe(
      false,
    )
  })

  it('限制视角遮蔽指令、标题、简介、原稿和设定中的隐藏真相，拒绝改写禁区', () => {
    const secret = '寄件人是钟楼里的老人'
    let project = updateNode(createDemoProject(), 'night', { contentMd: secret })
    const delta = blankDelta()
    delta.knowledgeUpdates.push({
      holderEntityId: '__READER__',
      factKey: 'letter',
      summary: secret,
      epistemicStatus: 'knows',
    })
    project = commitDelta(proposeDelta(project, 'night', delta), 'night')
    project = updateNode(
      { ...project, title: secret, synopsis: secret, stylePrompt: secret },
      'harbor',
      {
        title: secret,
        povMode: 'first_person',
        povEntityId: 'lin',
        contentMd: `${secret}。无名的来信。`,
        summary: secret,
      },
    )
    const instruction = `写出${secret}`
    const wire = JSON.stringify(
      buildGenerationPlan(project, 'harbor', { ...base, instruction }).request,
    )
    expect(wire).not.toContain(secret)
    expect(wire).toContain('第一人称：林渡')
    expect(wire).toContain('仅读者知晓')
    expect(wire).toContain('写出■')
    expect(() =>
      buildGenerationPlan(project, 'harbor', {
        ...base,
        task: 'rewrite',
        selection: { start: 0, end: secret.length },
      }),
    ).toThrow(/视角/)
    expect(() =>
      buildGenerationPlan(project, 'harbor', {
        ...base,
        task: 'rewrite',
        selection: { start: 3, end: 6 },
      }),
    ).toThrow(/视角/)
    const safe = buildGenerationPlan(project, 'harbor', {
      ...base,
      task: 'rewrite',
      selection: { start: secret.length + 1, end: secret.length + 3 },
    })
    expect(safe.preview.selectionText).toBe('无名')
    expect(JSON.stringify(safe.request)).not.toContain(secret)
  })

  it('保留最新正文，估算包含包装文字，严格遵守两道输入上限', () => {
    let project = updateNode(blank(), 'root', {
      beats: ['残留'.repeat(1000)],
      contentMd: `开头的邮戳${'雪'.repeat(23000)}他终于说出了名字。`,
    })
    const plan = buildGenerationPlan(project, 'root', { ...base, budget: 2000 })
    expect(plan.preview.truncated).toBe(true)
    expect(plan.preview.totalTokens).toBeLessThanOrEqual(2000)
    expect(plan.request.messages[1].content).toContain('他终于说出了名字。')
    expect(plan.request.messages[1].content).not.toContain('开头的邮戳')
    project = updateNode(blank(), 'root', { contentMd: 'J'.repeat(19999) })
    project = addNode(project, {
      parentId: 'root',
      id: 'b',
      title: 'b',
      contentMd: 'M'.repeat(19999),
    })
    project = {
      ...project,
      rules: Array.from({ length: 18 }, (_, i) => ({
        id: `id${i}`,
        enabled: true,
        content: 'Z'.repeat(1999),
      })),
    }
    const ascii = buildGenerationPlan(project, 'b', { ...base, budget: 24000 })
    expect(ascii.preview.characters).toBeLessThanOrEqual(48000)
    expect(ascii.request.messages[0].content).toContain('Z'.repeat(1999))
  })

  it('大纲很长、前后文较多时仍围绕选区取样，不偏向章末', () => {
    const before = `${'上文'.repeat(180)}前一句。`
    const contentMd = `${before}目标下一句。${'下文'.repeat(180)}`
    const project = updateNode(blank(), 'root', { contentMd, beats: ['红'.repeat(1500)] })
    const options: GenerationOptions = {
      ...base,
      task: 'rewrite',
      budget: 2200,
      selection: { start: before.length, end: before.length + 2 },
    }
    const plan = buildGenerationPlan(project, 'root', options)
    expect(plan.slots[3]?.text).toContain('前一句。【此处为选段】下一句。')
    expect(plan.preview.totalTokens).toBeLessThanOrEqual(2200)
    expect(plan.preview.truncated).toBe(true)
  })

  it('保底红线、作者指令与选段装不下时直接拒绝，不发空请求', () => {
    const p = updateNode(blank(), 'root', { contentMd: `🐚 ${'羽'.repeat(10000)}` })
    for (const other of [
      { budget: 0 },
      { budget: 24_001 },
      { budget: 10 },
      { requestId: ' ' },
      { instruction: '长'.repeat(2001) },
      { maxOutputTokens: 8192 },
      { selection: { start: 0, end: 1 } },
      { task: 'fake' },
    ]) {
      expect(() =>
        buildGenerationPlan(p, 'root', { ...base, ...other } as GenerationOptions),
      ).toThrow()
    }
    for (const selection of [
      null,
      { start: 1, end: 2 },
      { start: 2, end: 3 },
      { start: 0, end: 8001 },
      { start: 4, end: 3 },
      { start: 1, end: 99999 },
      { start: 3.1, end: 4 },
    ]) {
      const extra = selection ? { selection } : {}
      expect(() => buildGenerationPlan(p, 'root', { ...base, task: 'rewrite', ...extra })).toThrow()
    }
    const heavy = setRule(p, { id: 'rule', enabled: true, content: '红线'.repeat(1000) })
    expect(() => buildGenerationPlan(heavy, 'root', { ...base, budget: 1000 })).toThrow(/红线/)
    expect(() =>
      buildGenerationPlan(p, 'root', {
        ...base,
        task: 'rewrite',
        selection: { start: 3, end: 6000 },
        budget: 1000,
      }),
    ).toThrow(/预算/)
  })
})

describe('采纳必须明确且基线一致', () => {
  it('只按 UTF-16 表示的目标区间改写，保留另一处同文和选段外标点，原始选区对象不可篡改计划', () => {
    const before = `🐳黄昏。${'潮'.repeat(800)}他低声说：`
    const text = `${before}黄昏，码头关门了。`
    const p = updateNode(blank(), 'root', { contentMd: text })
    const selection = { start: before.length, end: before.length + 2 }
    const plan = buildGenerationPlan(p, 'root', { ...base, task: 'rewrite', selection })
    selection.start = 0
    expect(plan.preview.selectionText).toBe('黄昏')
    expect(plan.preview.truncated).toBe(true)
    expect(plan.request.messages[1].content).toContain('他低声说：【此处为选段】，码头关门了。')
    expect(plan.request.messages[1].content).not.toContain('🐳')
    expect(plan.request.messages[1].content).toContain('【指定改写选段】\n黄昏')
    const changed = applyGeneration(p, 'root', plan, '天黑之前')
    expect(changed.nodes[0]?.contentMd).toBe(`${before}天黑之前，码头关门了。`)
    expect(changed.nodes[0]?.versions.at(-1)).toMatchObject({
      contentMd: text,
      reason: 'before_ai',
    })
    expect(p.nodes[0]?.contentMd).toBe(text)
    expect(() => applyGeneration(changed, 'root', plan, '旧请求')).toThrow(/更改/)
  })
  it('切章、换书、改稿、改大纲、切换主线、改祖先和红线均使请求失效；拖动画布和改旁支不影响', () => {
    const p = createDemoProject()
    const plan = buildGenerationPlan(p, 'harbor', base)
    for (const changed of [
      { ...p, id: 'another' },
      updateNode(p, 'harbor', { contentMd: '另一个版本' }),
      updateNode(p, 'harbor', { beats: ['改后'] }),
      updateNode(p, 'night', { contentMd: '修改祖先' }),
      promote(p, 'harbor'),
      deleteNode(p, 'harbor'),
      setRule(p, { id: 'freeze', enabled: true, content: '没有潮声' }),
    ])
      expect(isGenerationCurrent(changed, 'harbor', plan)).toBe(false)
    expect(isGenerationCurrent(p, 'night', plan)).toBe(false)
    expect(
      isGenerationCurrent(updateNode(p, 'island', { contentMd: '旁支变化' }), 'harbor', plan),
    ).toBe(true)
    expect(isGenerationCurrent(updateNode(p, 'harbor', { x: 10 }), 'harbor', plan)).toBe(true)
    expect(isGenerationCurrent(JSON.parse(JSON.stringify(p)), 'harbor', plan)).toBe(true)
  })

  it('大纲只追加节拍，保留正文，不把模型结果当作品补丁', () => {
    const p = updateNode(blank(), 'root', {
      contentMd: '今夜失物又多了一件。',
      beats: ['打开盒子'],
    })
    const plan = buildGenerationPlan(p, 'root', { ...base, task: 'outline', instruction: '' })
    const changed = applyGeneration(p, 'root', plan, '1. 夜车开走\r\n2、回望站台\n\n- 错过归期')
    expect(changed.nodes[0]).toMatchObject({
      contentMd: '今夜失物又多了一件。',
      beats: ['打开盒子', '夜车开走', '回望站台', '错过归期'],
    })
    expect(restoreVersion(changed, 'root', 0).nodes[0]?.beats).toEqual(['打开盒子'])
    expect(parseOutline('1.5 公里的雪线')).toEqual(['1.5 公里的雪线'])
    for (const invalid of ['1.', '长'.repeat(2001), '拍\n'.repeat(128)])
      expect(() => applyGeneration(p, 'root', plan, invalid)).toThrow()
  })

  it('续写不改旧文，保留首次空稿快照并可恢复', () => {
    for (const original of ['', '原稿', '原稿\n', '原稿\n\n']) {
      const p = updateNode(blank(), 'root', { contentMd: original })
      const plan = buildGenerationPlan(p, 'root', base)
      const accepted = applyGeneration(p, 'root', plan, ' 新稿。\n')
      expect(accepted.nodes[0]?.contentMd).toBe(original ? '原稿\n\n新稿。' : '新稿。')
      expect(accepted.nodes[0]?.versions[0]).toEqual({
        reason: 'before_ai',
        contentMd: original,
        beats: [],
      })
      expect(restoreVersion(accepted, 'root', 0).nodes[0]?.contentMd).toBe(original)
    }
  })

  it('异常、空结果与超出章节限制的回复保持原稿不变', () => {
    const p = updateNode(blank(), 'root', { contentMd: '雪'.repeat(200000) })
    const plan = buildGenerationPlan(p, 'root', base)
    for (const invalid of [' ', '\u0000', '\ud800', '真'.repeat(32001), '超限']) {
      expect(() => applyGeneration(p, 'root', plan, invalid)).toThrow()
    }
    expect(p.nodes[0]?.versions).toEqual([])
  })
})
