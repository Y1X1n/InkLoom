import { describe, expect, it } from 'vitest'
import {
  addEdge,
  addNode,
  blankDelta,
  commitDelta,
  compileContext,
  createDemoProject,
  createProject,
  discardDelta,
  type Evidence,
  effectiveState,
  forkNode,
  lintNode,
  type Project,
  parseBackup,
  preflight,
  projectRipple,
  proposeDelta,
  type StateDeltaV2,
  setEntity,
  stateBefore,
  updateNode,
  verifyEvidence,
} from '../src/index.js'

function setup() {
  const project = createProject({ id: 'p', title: '雾港', rootId: 'n0' })
  return ['甲', '乙', '镜'].reduce(
    (book, name, index) =>
      setEntity(book, {
        id: `e${index}`,
        type: index === 2 ? 'item' : 'character',
        name,
        description: `${name}的设定`,
        alive: true,
        location: '南门',
        aliases: [`${name}某`],
      }),
    project,
  )
}
function add(p: Project, id: string, contentMd = '', parentId = p.mainHeadId) {
  return addNode(p, { id, title: `章${id}`, parentId, contentMd })
}
function confirm(p: Project, id: string, changes: Partial<StateDeltaV2>) {
  return commitDelta(proposeDelta(p, id, { ...blankDelta(), ...changes }), id)
}

describe('一致性基准', () => {
  it('1 · siblings, unsolicited reference links, and pending candidates do not leak', () => {
    let a = add(setup(), 'a', '甲走近旧钟，镜在他手中。')
    a = confirm(a, 'a', {
      characterUpdates: [{ entityId: 'e0', alive: false }],
      inventoryUpdates: [{ ownerEntityId: 'e0', itemName: '镜', action: 'destroy' }],
    })
    let b = forkNode(a, 'n0', { id: 'b', title: '返回', contentMd: '奔向岸边。' })
    b = addEdge(b, {
      id: 'link',
      sourceId: 'a',
      targetId: 'b',
      type: 'reference',
      label: '旁线隐私',
    })
    b = proposeDelta(b, 'b', {
      ...blankDelta(),
      characterUpdates: [{ entityId: 'e0', location: '候选港口' }],
    })
    expect(effectiveState(b, 'a').characters.e0?.alive).toBe(false)
    expect(effectiveState(b, 'b').characters.e0).toMatchObject({ alive: true, location: '南门' })
    expect(effectiveState(b, 'b').inventory).toHaveLength(0)
    const preview = compileContext(b, 'b', { query: '旧钟' })
    expect(preview.slots.map((s) => s.text).join('')).not.toMatch(
      /旁线隐私|旧钟|候选港口|已故|已毁/u,
    )
    expect(discardDelta(b, 'b').nodes.at(-1)?.pendingDelta).toBeNull()
    expect(() => commitDelta(discardDelta(b, 'b'), 'b')).toThrow()
    expect(stateBefore(commitDelta(b, 'b'), 'b').characters.e0?.location).toBe('南门')
  })
  it('2 · history marked with newer state, never from a sibling', () => {
    let p = add(setup(), 'n1', '甲手中的铜镜毫发无损。')
    p = add(p, 'n2', '镜碎了。')
    p = confirm(p, 'n2', {
      inventoryUpdates: [
        {
          ownerEntityId: 'e0',
          itemId: 'e2',
          itemName: '铜镜',
          action: 'damage',
          conditionAfter: '碎裂',
        },
      ],
    })
    p = add(p, 'n3', '')
    p = addEdge(p, {
      id: 'echo',
      sourceId: 'n1',
      targetId: 'n3',
      type: 'callback',
      label: '镜子的来处',
    })
    p = updateNode(p, 'n3', { beats: ['甲再用铜镜'] })
    const preview = compileContext(p, 'n3')
    expect(preview.slots).toHaveLength(7)
    expect(preview.slots[1]?.text).toContain('碎裂')
    expect(preview.slots[4]?.text).toContain('镜子的来处')
    expect(preview.slots[6]?.text).toMatch(/后续状态已变更.*章n2[\s\S]*毫发无损/u)
    expect(preflight(p, 'n3').map((i) => i.dimension)).toContain('fact_inventory')
    expect(preview).toEqual(compileContext(p, 'n3'))
  })
  it('3 · first-person isolation shields literal reader facts, records suspicions and false beliefs', () => {
    const known = '真正的守钟人喝了苦茶'
    let p = confirm(updateNode(setup(), 'n0', { contentMd: known }), 'n0', {
      knowledgeUpdates: [
        {
          holderEntityId: '__READER__',
          factKey: 'secret',
          summary: known,
          epistemicStatus: 'knows',
        },
        {
          holderEntityId: 'e0',
          factKey: 'dock',
          summary: '船长在说谎',
          epistemicStatus: 'suspects',
        },
        {
          holderEntityId: 'e0',
          factKey: 'key',
          summary: '密钥遗失',
          epistemicStatus: 'misled',
          misledBelief: '钥匙在手',
        },
        { holderEntityId: 'e0', factKey: 'sun', summary: '天亮了', epistemicStatus: 'knows' },
        { holderEntityId: 'e0', factKey: 'tonic', summary: '潮水有毒', epistemicStatus: 'unaware' },
      ],
    })
    p = updateNode(add(p, 'a', known), 'a', { povMode: 'first_person', povEntityId: 'e0' })
    const preview = compileContext(p, 'a', { query: '苦茶' })
    expect(preview.slots[1]?.text).toContain('仅读者知晓')
    expect(preview.slots[1]?.text).toContain('仅怀疑')
    expect(preview.slots[1]?.text).toContain('已知：天亮了')
    expect(preview.slots[1]?.text).toContain('误以为：钥匙在手')
    expect(preview.slots.map((s) => s.text).join('')).not.toMatch(/密钥遗失|潮水有毒|苦茶/u)
    expect(lintNode(p, 'a').map((i) => i.dimension)).toContain('epistemic_leak')
  })
  it('4 · folds 300 deep chapters × five updates with fresh state (no wall-clock flakes)', () => {
    let p = setup()
    const parent = p.nodes[0]
    if (!parent) throw new Error('fixture')
    for (let i = 1; i <= 300; i++) {
      const delta = blankDelta()
      delta.characterUpdates = [
        { entityId: 'e0', location: `港${i}` },
        { entityId: 'e1', attributesPatch: { day: i } },
      ]
      delta.relationshipUpdates = [{ fromEntityId: 'e0', toEntityId: 'e1', trustDelta: 1 }]
      delta.timelineAnchor = { eraLabel: '酉时', dayOffset: i }
      delta.knowledgeUpdates = [
        { holderEntityId: 'e0', factKey: 'time', summary: `日期${i}`, epistemicStatus: 'knows' },
      ]
      p.nodes.push({ ...parent, id: `n${i}`, parentId: `n${i - 1}`, committedDelta: delta })
    }
    p = { ...p, mainHeadId: 'n300' }
    const folded = effectiveState(p, p.mainHeadId)
    expect(folded.characters.e0?.location).toBe('港300')
    expect(folded.characters.e1?.attributes.day).toBe(300)
    expect(folded.dayOffset).toBe(300)
    expect(folded.relationships[0]?.trust).toBe(300)
    expect(folded.knowledge[0]?.summary).toBe('日期300')
    expect(effectiveState(p, p.mainHeadId)).toEqual(folded)
  })
  it('5 · exactly three of fifty descendants mention the changed item; other path untouched', () => {
    let p = add(setup(), 'start')
    const targets = ['n5', 'n15', 'n48']
    for (let i = 1; i <= 50; i++)
      p = add(p, `n${i}`, targets.includes(`n${i}`) ? '铜镜在望' : '甲在港口')
    p = add(p, 'other', '铜镜同名', 'n0')
    const change = blankDelta()
    change.inventoryUpdates.push({ ownerEntityId: 'e0', itemName: '铜镜', action: 'destroy' })
    const ripple = projectRipple(p, 'start', change)
    expect(ripple.stale.length).toBe(51)
    expect(ripple.impacted.map((h) => h.id)).toEqual(targets)
    const changed = confirm(p, 'start', change)
    expect(
      changed.nodes.filter((n) => n.consistencyStatus === 'impacted').map((n) => n.id),
    ).toEqual(targets)
    expect(projectRipple(changed, 'start', change).impacted).toEqual([])
  })
  it('6 · requires real current and source quotations; rejects siblings, unknown rules and uncertainty', () => {
    const p = createDemoProject()
    const valid: Evidence = {
      evidenceType: 'prior_node',
      currentExcerpt: '渡轮',
      sourceRefId: 'night',
      sourceQuote: '铅笔',
      confidence: 0.65,
    }
    expect(verifyEvidence(p, 'island', valid)).toBe(true)
    for (const change of [
      { currentExcerpt: '不存在的句子' },
      { sourceQuote: '杜撰' },
      { sourceQuote: '' },
      { sourceRefId: 'harbor', sourceQuote: '指甲' },
      { sourceRefId: 'island' },
      { confidence: 0.64 },
      { confidence: NaN },
      { confidence: 1.01 },
      { sourceRefId: 'missing', evidenceType: 'hard_rule' as const },
    ])
      expect(verifyEvidence(p, 'island', { ...valid, ...change })).toBe(false)
    expect(
      verifyEvidence(p, 'island', {
        ...valid,
        evidenceType: 'hard_rule',
        sourceRefId: 'clock',
        sourceQuote: '午夜',
      }),
    ).toBe(true)
    expect(
      verifyEvidence(p, 'island', {
        ...valid,
        evidenceType: 'effective_state',
        sourceRefId: 'lin',
        sourceQuote: '值班室',
      }),
    ).toBe(true)
    expect(
      verifyEvidence(p, 'island', {
        ...valid,
        evidenceType: 'effective_state',
        sourceRefId: 'lin',
        sourceQuote: '渡轮',
      }),
    ).toBe(false)
  })
})

describe('状态与证据门禁', () => {
  it('rejects missing entities and unsupported changes without contaminating the baseline', () => {
    const p = setup()
    for (const change of [
      {
        inventoryUpdates: [
          { ownerEntityId: 'e0', itemId: 'x', itemName: '道具', action: 'acquire' },
        ],
      },
      { inventoryUpdates: [{ ownerEntityId: 'e0', itemName: '镜', action: 'transfer' }] },
      { relationshipUpdates: [{ fromEntityId: 'e0', toEntityId: 'missing' }] },
      {
        knowledgeUpdates: [
          { holderEntityId: 'x', factKey: 'x', epistemicStatus: 'unaware', summary: '沉默' },
        ],
      },
      { atomicEvents: [{ eventId: 'evt', summary: '事件', involvedEntityIds: ['missing'] }] },
      {
        atomicEvents: [
          { eventId: 'evt', summary: '事件', involvedEntityIds: [], quoteAnchor: '伪造引用' },
        ],
      },
    ])
      expect(() => proposeDelta(p, 'n0', { ...blankDelta(), ...change })).toThrow()
    expect(p.nodes[0]?.committedDelta).toBeNull()
  })
  it('rejects unsupported pending quotes on import and again before direct confirmation', () => {
    const p = setup()
    const delta = blankDelta()
    delta.atomicEvents.push({
      eventId: 'evt',
      summary: '无依据事件',
      involvedEntityIds: [],
      quoteAnchor: '伪造引用',
    })
    const injected = { ...p, nodes: p.nodes.map((n) => ({ ...n, pendingDelta: delta })) }
    expect(() => parseBackup(JSON.stringify(injected))).toThrow()
    expect(() => commitDelta(injected, 'n0')).toThrow()
  })
  it('keeps stale committed history for review, only invalidates pending state on draft edits', () => {
    let p = createDemoProject()
    p = proposeDelta(p, 'night', blankDelta())
    p = updateNode(p, 'night', { contentMd: '钟声已停' })
    const restored = parseBackup(JSON.stringify(p))
    expect(restored.nodes[0]?.pendingDelta).toBeNull()
    expect(restored.nodes[0]?.committedDelta?.atomicEvents).toHaveLength(1)
    expect(restored.nodes[0]?.consistencyStatus).toBe('stale')
  })
})
