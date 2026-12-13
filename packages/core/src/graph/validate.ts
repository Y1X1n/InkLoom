import {
  LIMITS,
  type Project,
  projectSchema,
  type StateDeltaV2,
  type StoryNode,
} from '@inkloom/shared'
import { lineage, requireNode, validateTree } from './tree.js'

function unique(rows: { id: string }[]): void {
  if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new Error('重复的项目内标识')
}

export function checkDeltaRefs(entities: Map<string, string>, delta: StateDeltaV2): void {
  function character(id: string) {
    if (entities.get(id) !== 'character') throw new Error('状态引用了不存在的角色')
  }
  for (const row of delta.characterUpdates) character(row.entityId)
  for (const row of delta.inventoryUpdates) {
    character(row.ownerEntityId)
    if (row.targetOwnerEntityId) character(row.targetOwnerEntityId)
    if (row.itemId && entities.get(row.itemId) !== 'item') throw new Error('状态引用了不存在的道具')
  }
  for (const row of delta.relationshipUpdates) {
    character(row.fromEntityId)
    character(row.toEntityId)
  }
  for (const row of delta.knowledgeUpdates) {
    if (row.holderEntityId !== '__READER__') character(row.holderEntityId)
  }
  for (const row of delta.atomicEvents) {
    if (row.involvedEntityIds.some((id) => !entities.has(id)))
      throw new Error('事件引用了不存在的设定')
  }
}

export function checkPending(entities: Map<string, string>, node: StoryNode, delta: StateDeltaV2) {
  checkDeltaRefs(entities, delta)
  for (const event of delta.atomicEvents) {
    if (
      event.quoteAnchor &&
      (!event.quoteAnchor.trim() || !node.contentMd.includes(event.quoteAnchor))
    )
      throw new Error('原子事件引用不在本章正文')
  }
}

export function checkPov(entities: Map<string, string>, node: StoryNode) {
  if (node.povMode !== 'omniscient' && !node.povEntityId)
    throw new Error('限制视角需要选择视角角色')
  if (node.povEntityId && entities.get(node.povEntityId) !== 'character')
    throw new Error('视角角色不在设定库中')
}

export function validateProject(candidate: unknown): Project {
  const parsed = projectSchema.safeParse(candidate)
  if (!parsed.success) {
    const at = parsed.error.issues[0]?.path.join('.') || 'project'
    throw new Error(`作品版本或字段格式不正确：${at}`)
  }
  const project = parsed.data
  const index = validateTree(project)
  unique(project.edges)
  unique(project.entities)
  unique(project.rules)
  const entities = new Map(project.entities.map((e) => [e.id, e.type]))
  for (const node of project.nodes) {
    checkPov(entities, node)
    if (node.pendingDelta) checkPending(entities, node, node.pendingDelta)
    if (node.committedDelta) checkDeltaRefs(entities, node.committedDelta)
  }
  const links = new Set<string>()
  for (const edge of project.edges) {
    requireNode(index, edge.sourceId)
    requireNode(index, edge.targetId)
    const key = JSON.stringify([edge.sourceId, edge.targetId, edge.type])
    if (edge.sourceId === edge.targetId || links.has(key))
      throw new Error('不能重复连线或关联章节自身')
    links.add(key)
  }
  for (const event of project.promotions) {
    if (event.from === event.to) throw new Error('无效的主线切换日志')
    const from = new Set(lineage(index, event.from).map((n) => n.id))
    const to = new Set(lineage(index, event.to).map((n) => n.id))
    unique(event.previous)
    const prior = new Set(event.previous.map((n) => n.id))
    for (const change of event.previous) {
      if (
        from.has(change.id) === to.has(change.id) ||
        from.has(change.id) !== (change.status === 'mainline')
      )
        throw new Error('主线切换记录与章节关系不符')
    }
    for (const id of [...from, ...to])
      if (from.has(id) !== to.has(id) && !prior.has(id)) throw new Error('主线切换记录不完整')
  }
  return project
}

function checkSize(raw: string) {
  if (raw.length > LIMITS.backup || new TextEncoder().encode(raw).byteLength > LIMITS.backup)
    throw new Error('作品备份超过 32 MiB')
}
export function parseBackup(raw: string): Project {
  checkSize(raw)
  let candidate: unknown
  try {
    candidate = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('备份不是有效的 JSON 文件')
  }
  return validateProject(candidate)
}
export function backupProject(project: Project): string {
  const raw = JSON.stringify(validateProject(project))
  checkSize(raw)
  return raw
}
