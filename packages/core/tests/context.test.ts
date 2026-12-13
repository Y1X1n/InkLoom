import { describe, expect, it } from 'vitest'
import {
  addNode,
  blankDelta,
  commitDelta,
  compileContext,
  compileContextExact,
  createDemoProject,
  effectiveState,
  estimateTokens,
  lintNode,
  type Project,
  preflight,
  proposeDelta,
  type StateDeltaV2,
  setEntity,
  setRule,
  updateNode,
  verifyEvidence,
} from '../src/index.js'

function confirm(p: Project, id: string, delta: Partial<StateDeltaV2>): Project {
  return commitDelta(proposeDelta(p, id, { ...blankDelta(), ...delta }), id)
}
function twoPeople() {
  return setEntity(createDemoProject(), {
    id: 'boat',
    name: '船长',
    aliases: ['老许'],
    alive: true,
    location: '海边',
    description: '见证者',
    type: 'character',
  })
}
describe('POV, budget and prose', () => {
  for (const epistemicStatus of ['suspects', 'misled', 'unaware'] as const)
    for (const readerFirst of [true, false]) {
      it(`respects ${epistemicStatus} regardless of ordering: readerFirst=${readerFirst}`, () => {
        const truth = '来信出自旧搭档'
        const story = updateNode(twoPeople(), 'night', { contentMd: truth })
        const rows: StateDeltaV2['knowledgeUpdates'] = [
          {
            factKey: 'letter',
            holderEntityId: '__READER__',
            summary: truth,
            epistemicStatus: 'knows',
          },
          {
            factKey: 'letter',
            holderEntityId: 'lin',
            summary: '可能是别人的信',
            epistemicStatus,
            misledBelief: '邻居的小孩写了信',
          },
        ]
        const p = confirm(story, 'night', { knowledgeUpdates: readerFirst ? rows : rows.reverse() })
        const focus = updateNode(p, 'island', { povMode: 'third_limited', povEntityId: 'lin' })
        const text = compileContext(focus, 'island', { query: '来信' })
          .slots.map((s) => s.text)
          .join('')
        expect(text).not.toContain(truth)
        if (epistemicStatus === 'misled') expect(text).toContain('邻居的小孩写了信')
      })
    }
  it('returns a bounded seven-slot preview or a clear refusal for a budget below the mandatory block', () => {
    let p = createDemoProject()
    p = updateNode(p, 'night', { contentMd: `${'一夜\n'.repeat(1800)}对岸燃起一串灯火。` })
    p = updateNode(p, 'island', { contentMd: `${'途中\n'.repeat(1000)}窗下有船。` })
    const result = compileContext(p, 'island', { budget: 1000 })
    expect(result.slots).toHaveLength(7)
    expect(result.slots[0]?.text).toContain('港钟每天')
    expect(result.slots[2]?.text).toContain('对岸燃起')
    expect(result.slots[3]?.text).toContain('窗下有船')
    expect(result.slots.reduce((n, s) => n + estimateTokens(s.text), 0)).toBe(result.totalTokens)
    expect(result.totalTokens).toBeLessThanOrEqual(1000)
    expect(result.messages.map((m) => m.content)).toEqual(
      result.slots.map((s) => s.text).filter(Boolean),
    )
    expect(compileContext(p, 'island', { budget: 10 })).toMatchObject({
      messages: [],
      totalTokens: 0,
      blocked: expect.any(String),
    })
    expect(() => compileContext(p, 'night', { budget: -1 })).toThrow()
    expect(compileContext(p, 'night').slots[2]?.text).toContain('开篇')
  })
  it('can count arbitrary prose using the optional local cl100k vocabulary and honors the budget', async () => {
    const p = updateNode(createDemoProject(), 'harbor', {
      contentMd: '潮声<|endoftext|>'.repeat(100),
    })
    const data = await compileContextExact(p, 'harbor', { budget: 800 })
    expect(data.countMethod).toBe('cl100k_base')
    expect(data.totalTokens).toBeGreaterThan(0)
    expect(data.totalTokens).toBeLessThanOrEqual(800)
  })
  it('checks direct actions, conflicting viewpoint, addresses, forbidden terms and flashback exemptions', () => {
    let p = twoPeople()
    p = setRule(p, { id: 'ban', enabled: true, content: '禁用词：替身' })
    p = setRule(p, { id: 'unused', enabled: false, content: '禁用词：船长' })
    p = confirm(p, 'night', {
      timelineAnchor: { eraLabel: '三月', dayOffset: 5 },
      relationshipUpdates: [{ fromEntityId: 'lin', toEntityId: 'boat', publicAddressTerm: '叔叔' }],
      characterUpdates: [
        {
          entityId: 'boat',
          alive: false,
          injuriesAdd: [{ name: '手腕', severity: 'minor' }],
          statusTagsAdd: ['流血'],
        },
      ],
    })
    p = confirm(p, 'island', {
      relationshipUpdates: [
        {
          fromEntityId: 'lin',
          toEntityId: 'boat',
          publicAddressTerm: '船长',
          privateAddressTerm: '许先生',
        },
      ],
      characterUpdates: [{ entityId: 'boat', injuriesHeal: ['手腕'], statusTagsRemove: ['流血'] }],
    })
    p = addNode(p, {
      parentId: 'island',
      id: 'next',
      title: '见证人',
      povMode: 'third_limited',
      povEntityId: 'lin',
      openingMode: 'scene_cut',
      transitionNote: '旧码头',
      beats: ['船长出现'],
      contentMd: '船长心想，“叔叔，请替身过来。”缓缓，缓缓，缓缓，缓缓。空气仿佛凝固。',
    })
    p = proposeDelta(p, 'next', {
      ...blankDelta(),
      timelineAnchor: { eraLabel: '正月', dayOffset: 2 },
      foreshadowingUpdates: [{ title: '新线索', action: 'resolve', detail: '未曾埋设' }],
    })
    const issues = lintNode(p, 'next')
    expect(issues.map((i) => i.dimension)).toEqual(
      expect.arrayContaining(['pov_voice', 'seam_continuity', 'rule_foreshadow', 'cliche']),
    )
    expect(issues.map((i) => i.sourceRefId)).toContain('ban')
    expect(issues.map((i) => i.sourceRefId)).not.toContain('unused')
    expect(issues.map((i) => i.currentExcerpt)).toEqual(
      expect.arrayContaining(['叔叔', '缓缓', '空气仿佛凝固']),
    )
    expect(preflight(p, 'next').map((i) => i.dimension)).toContain('fact_inventory')
    expect(compileContext(p, 'next').slots[2]?.text).toContain('旧码头')
    expect(effectiveState(p, 'next').characters.boat).toMatchObject({
      injuries: [],
      statusTags: [],
    })
    p = updateNode(p, 'next', { contentMd: '老许走过来。' })
    expect(lintNode(p, 'next').map((i) => i.dimension)).toContain('fact_inventory')
    p = confirm(p, 'next', {
      timelineAnchor: { eraLabel: '正月', dayOffset: 2, isFlashback: true },
    })
    expect(lintNode(p, 'next')).toHaveLength(0)
    expect(effectiveState(p, 'next').dayOffset).toBe(5)
  })
  it('tracks a damaged item across a transfer and verifies evidence about it', () => {
    let p = setEntity(twoPeople(), {
      id: 'ticket',
      type: 'item',
      name: '船票',
      aliases: [],
      description: '旧票',
      alive: true,
      location: '',
    })
    p = confirm(p, 'night', {
      inventoryUpdates: [
        {
          ownerEntityId: 'lin',
          itemId: 'ticket',
          itemName: '船票',
          action: 'damage',
          conditionAfter: '折断',
        },
      ],
    })
    p = confirm(p, 'island', {
      inventoryUpdates: [
        {
          ownerEntityId: 'lin',
          targetOwnerEntityId: 'boat',
          itemId: 'ticket',
          itemName: '船票',
          action: 'transfer',
        },
      ],
    })
    expect(effectiveState(p, 'island').inventory[0]).toMatchObject({
      ownerEntityId: 'boat',
      conditionAfter: '折断',
      action: 'damage',
    })
    expect(
      verifyEvidence(p, 'island', {
        currentExcerpt: '紫色',
        sourceQuote: '折断',
        sourceRefId: 'ticket',
        confidence: 1,
        evidenceType: 'effective_state',
      }),
    ).toBe(true)
  })
})
