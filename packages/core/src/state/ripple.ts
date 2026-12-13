import { deltaSchema, type Project, type StateDeltaV2, type StoryNode } from '@inkloom/shared'
import { replaceNode } from '../graph/project.js'
import { descendants, indexNodes, requireNode } from '../graph/tree.js'
import { checkPending } from '../graph/validate.js'

/** Group rows by identity; a different item held by the same actor is not a dependency. */
function keyed(delta: StateDeltaV2 | null): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  const add = (key: string, row: unknown) => {
    const list = groups.get(key) ?? []
    list.push(JSON.stringify(row))
    groups.set(key, list)
  }
  if (delta) {
    if (delta.timelineAnchor) add('time:', delta.timelineAnchor)
    for (const c of delta.characterUpdates) add(`entity:${c.entityId}`, c)
    for (const i of delta.inventoryUpdates) {
      add(`item:${i.itemName}`, i)
      if (i.itemId) add(`entity:${i.itemId}`, i)
    }
    for (const link of delta.relationshipUpdates) {
      add(`entity:${link.fromEntityId}`, link)
      add(`entity:${link.toEntityId}`, link)
    }
    for (const k of delta.knowledgeUpdates) add(`fact:${k.factKey}`, k)
    for (const f of delta.foreshadowingUpdates) add(`thread:${f.title}`, f)
    for (const e of delta.atomicEvents) for (const id of e.involvedEntityIds) add(`entity:${id}`, e)
  }
  return groups
}

export function changedKeys(before: StateDeltaV2 | null, after: StateDeltaV2 | null): string[] {
  const a = keyed(before)
  const b = keyed(after)
  return [...new Set([...a.keys(), ...b.keys()])].filter(
    (key) => JSON.stringify(a.get(key)) !== JSON.stringify(b.get(key)),
  )
}

export function referencedKeys(project: Project, node: StoryNode): Set<string> {
  const text = [node.title, node.summary, node.contentMd, ...node.beats].join('\n')
  const keys = new Set(keyed(node.committedDelta).keys())
  if (node.povEntityId) keys.add(`entity:${node.povEntityId}`)
  for (const entity of project.entities) {
    if ([entity.name, ...entity.aliases].some((name) => text.includes(name))) {
      keys.add(`entity:${entity.id}`)
      if (entity.type === 'item') keys.add(`item:${entity.name}`)
    }
  }
  for (const change of node.committedDelta?.inventoryUpdates ?? []) {
    keys.add(`entity:${change.ownerEntityId}`)
    if (change.targetOwnerEntityId) keys.add(`entity:${change.targetOwnerEntityId}`)
  }
  return keys
}
export function projectRipple(project: Project, id: string, delta: StateDeltaV2) {
  const source = requireNode(indexNodes(project), id)
  const changed = changedKeys(source.committedDelta, delta)
  const stale = [id]
  const impacted: { id: string; keys: string[] }[] = []
  if (changed.length === 0 && JSON.stringify(source.committedDelta) === JSON.stringify(delta))
    return { stale: [], impacted }
  for (const node of descendants(project, id)) {
    stale.push(node.id)
    const keys = referencedKeys(project, node)
    const text = [node.title, node.summary, node.contentMd, ...node.beats].join('\n')
    const hits = changed.filter((key) => {
      if (keys.has(key)) return true
      const label = key.slice(key.indexOf(':') + 1)
      return !key.startsWith('entity:') && label.length > 0 && text.includes(label)
    })
    if (hits.length) impacted.push({ id: node.id, keys: hits })
  }
  return { stale, impacted }
}
export function proposeDelta(project: Project, id: string, candidate: unknown): Project {
  const node = requireNode(indexNodes(project), id)
  const delta = deltaSchema.parse(candidate)
  checkPending(new Map(project.entities.map((e) => [e.id, e.type])), node, delta)
  return replaceNode(project, { ...node, pendingDelta: delta })
}
export function discardDelta(project: Project, id: string): Project {
  const node = requireNode(indexNodes(project), id)
  return replaceNode(project, { ...node, pendingDelta: null })
}
export function commitDelta(project: Project, id: string): Project {
  const source = requireNode(indexNodes(project), id)
  if (!source.pendingDelta) throw new Error('请先提交待确认的状态变更')
  const confirmed = deltaSchema.parse(source.pendingDelta)
  checkPending(new Map(project.entities.map((e) => [e.id, e.type])), source, confirmed)
  const impacted = new Set(projectRipple(project, id, confirmed).impacted.map((x) => x.id))
  // No persisted snapshots in the standalone edition: every read folds the live path.
  return {
    ...project,
    nodes: project.nodes.map((node): StoryNode => {
      if (node.id === id)
        return {
          ...source,
          pendingDelta: null,
          committedDelta: confirmed,
          consistencyStatus: 'clean',
        }
      return impacted.has(node.id) ? { ...node, consistencyStatus: 'impacted' } : node
    }),
  }
}
