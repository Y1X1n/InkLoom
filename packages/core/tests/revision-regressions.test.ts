import { expect, it } from 'vitest'
import {
  addNode,
  blankDelta,
  commitDelta,
  compileContext,
  createDemoProject,
  effectiveState,
  lintNode,
  type Project,
  projectRipple,
  proposeDelta,
  type StateDeltaV2,
  setEntity,
  suggestContinuation,
  updateNode,
} from '../src/index.js'

const change = (p: Project, id: string, delta: Partial<StateDeltaV2>) =>
  commitDelta(proposeDelta(p, id, { ...blankDelta(), ...delta }), id)
function base() {
  return setEntity(createDemoProject(), {
    id: 'kai',
    name: '阿开',
    type: 'character',
    aliases: ['小开'],
    description: '送信人',
    location: '镇上',
    alive: true,
  })
}

it('keeps unkeyed same-name possessions apart, preserves damaged status through transfer', () => {
  const p = change(base(), 'night', {
    inventoryUpdates: [
      { ownerEntityId: 'kai', itemName: '钥匙', action: 'acquire' },
      { ownerEntityId: 'lin', itemName: '钥匙', action: 'damage' },
    ],
  })
  const keys = effectiveState(p, 'night').inventory
  expect(keys.map((k) => k.ownerEntityId)).toEqual(['kai', 'lin'])
  const donated = change(p, 'harbor', {
    inventoryUpdates: [
      { ownerEntityId: 'lin', itemName: '钥匙', action: 'transfer', targetOwnerEntityId: 'kai' },
    ],
  })
  expect(
    effectiveState(donated, 'harbor').inventory.find((k) => k.ownerEntityId === 'lin'),
  ).toBeUndefined()
  const destroyed = change(base(), 'night', {
    inventoryUpdates: [{ ownerEntityId: 'lin', itemName: '票', action: 'destroy' }],
  })
  const sent = change(destroyed, 'harbor', {
    inventoryUpdates: [
      { ownerEntityId: 'lin', itemName: '票', action: 'transfer', targetOwnerEntityId: 'kai' },
    ],
  })
  expect(effectiveState(sent, 'harbor').inventory[0]?.action).toBe('destroy')
})
it('a reader-only revelation does not become an offline continuation hook for a limited POV', () => {
  const secret = '信使在假扮钟表匠'
  let p = updateNode(base(), 'night', { contentMd: secret })
  p = change(p, 'night', {
    knowledgeUpdates: [
      {
        factKey: 'postman',
        holderEntityId: '__READER__',
        summary: secret,
        epistemicStatus: 'knows',
      },
    ],
  })
  p = updateNode(p, 'harbor', { contentMd: '', povMode: 'third_limited', povEntityId: 'lin' })
  expect(suggestContinuation(p, 'harbor')).not.toContain(secret)
})
it('a harmless mention earlier in the paragraph cannot suppress an action or viewpoint alert', () => {
  const p = change(base(), 'night', { characterUpdates: [{ entityId: 'kai', alive: false }] })
  const chapter = updateNode(p, 'harbor', {
    povMode: 'first_person',
    povEntityId: 'lin',
    contentMd: '林渡想起了阿开。阿开忽然走近来，小开心想今天会下雨。',
  })
  expect(lintNode(chapter, 'harbor').map((i) => i.dimension)).toEqual(
    expect.arrayContaining(['fact_inventory', 'pov_voice']),
  )
})
it('does not miss an old retrieval when the item was referred to by alias and later renamed', () => {
  let p = setEntity(base(), {
    id: 'mirror',
    name: '铜镜',
    aliases: ['照妖镜'],
    type: 'item',
    description: '铜制',
    location: '',
    alive: true,
  })
  p = updateNode(p, 'night', { contentMd: '她拿着照妖镜。' })
  p = change(p, 'harbor', {
    inventoryUpdates: [
      { ownerEntityId: 'lin', itemName: '旧铜镜', itemId: 'mirror', action: 'destroy' },
    ],
  })
  p = addNode(p, { parentId: 'harbor', id: 'shore', title: '靠岸', beats: ['找出照妖镜'] })
  expect(compileContext(p, 'shore').slots[6]?.text).toContain('后续状态已变更')
})
it('invalidates all descendants of an updated event with no actor but flags no uninvolved chapter', () => {
  const p = change(base(), 'night', {
    atomicEvents: [{ eventId: 'rain', summary: '暴雨', involvedEntityIds: [] }],
  })
  const newDelta = {
    ...blankDelta(),
    atomicEvents: [{ eventId: 'rain', summary: '晴天', involvedEntityIds: [] }],
  }
  const result = projectRipple(p, 'night', newDelta)
  expect(result.stale).toEqual(['night', 'island', 'harbor'])
  expect(result.impacted).toEqual([])
})
it('does not prompt to resolve a thread twice and respects a same-chapter opening', () => {
  const initial = change(base(), 'night', blankDelta())
  const open = { title: '蓝灯', detail: '灯的来历', action: 'plant' as const }
  const close = { ...open, action: 'resolve' as const }
  const one = change(initial, 'harbor', { foreshadowingUpdates: [open, close] })
  expect(lintNode(one, 'harbor')).toEqual([])
  const twice = change(initial, 'harbor', { foreshadowingUpdates: [open, close, close] })
  expect(lintNode(twice, 'harbor').map((i) => i.dimension)).toEqual(['rule_foreshadow'])
})
