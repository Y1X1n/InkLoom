import {
  type Entity,
  LIMITS,
  type NodePatch,
  type NodeVersion,
  nodePatchSchema,
  nodeSchema,
  type Project,
  type ReferenceEdge,
  type Rule,
  type StoryNode,
} from '@inkloom/shared'
import { ancestors, descendants, indexNodes, requireNode } from './tree.js'
import { checkPov, validateProject } from './validate.js'

export type NewNode = { id: string; parentId: string; title: string } & NodePatch
export type NewProject = {
  id: string
  title: string
  rootId?: string
  synopsis?: string
  stylePrompt?: string
}
function nodeDefaults(): Omit<StoryNode, 'id' | 'parentId' | 'title'> {
  return {
    x: 0,
    y: 0,
    summary: '',
    contentMd: '',
    beats: [],
    branchStatus: 'mainline',
    povMode: 'omniscient',
    povEntityId: null,
    openingMode: 'seamless',
    transitionNote: '',
    pendingDelta: null,
    committedDelta: null,
    consistencyStatus: 'clean',
    versions: [],
  }
}
export function createProject({
  id,
  title,
  rootId = 'root',
  synopsis = '',
  stylePrompt = '',
}: NewProject): Project {
  return validateProject({
    id,
    version: 1,
    title,
    synopsis,
    stylePrompt,
    nodes: [{ ...nodeDefaults(), id: rootId, title: '开篇', parentId: null }],
    mainHeadId: rootId,
    entities: [],
    rules: [],
    edges: [],
    promotions: [],
    styleAnchors: [],
    antiClicheTerms: [
      '一丝不易察觉',
      '空气仿佛凝固',
      '瞳孔骤缩',
      '嘴角勾起一抹冷笑',
      '一股难以言喻的',
    ],
  })
}
function append(project: Project, { id, parentId, ...input }: NewNode, fork: boolean): Project {
  const index = indexNodes(project)
  const parent = requireNode(index, parentId)
  if (index.has(id)) throw new Error('章节标识已存在')
  if (index.size >= LIMITS.nodes) throw new Error('章节数量超出上限')
  const patch = nodePatchSchema.parse(input)
  const advance = !fork && project.mainHeadId === parentId
  const x = parent.x + 340
  let y = parent.y
  const occupied = project.nodes.filter((n) => Math.abs(n.x - x) < 290)
  while (occupied.some((n) => Math.abs(n.y - y) < 180)) y += 220
  const node = nodeSchema.parse({
    ...nodeDefaults(),
    id,
    parentId,
    x,
    y,
    ...patch,
    branchStatus: advance ? 'mainline' : 'exploring',
  })
  checkPov(new Map(project.entities.map((e) => [e.id, e.type])), node)
  return {
    ...project,
    mainHeadId: advance ? id : project.mainHeadId,
    nodes: [...project.nodes, node],
  }
}

export function addNode(project: Project, input: NewNode): Project {
  return append(project, input, false)
}
export function forkNode(
  project: Project,
  parentId: string,
  input: Omit<NewNode, 'parentId'>,
): Project {
  return append(project, { ...input, parentId }, true)
}
export function replaceNode(project: Project, next: StoryNode): Project {
  return { ...project, nodes: project.nodes.map((node) => (node.id === next.id ? next : node)) }
}
export function updateNode(
  project: Project,
  id: string,
  patch: NodePatch,
  reason: NodeVersion['reason'] = 'manual',
): Project {
  const current = requireNode(indexNodes(project), id)
  const parsed = nodePatchSchema.parse(patch)
  const changedBody = parsed.contentMd !== undefined && parsed.contentMd !== current.contentMd
  const changedBeats =
    parsed.beats !== undefined && JSON.stringify(parsed.beats) !== JSON.stringify(current.beats)
  const before = { reason, contentMd: current.contentMd, beats: current.beats }
  const protect =
    (changedBody || changedBeats) &&
    (reason === 'before_ai' || current.contentMd.length > 0 || current.beats.length > 0)
  const next = nodeSchema.parse({
    ...current,
    ...parsed,
    versions: protect ? [...current.versions, before].slice(-LIMITS.versions) : current.versions,
    pendingDelta: changedBody ? null : current.pendingDelta,
    consistencyStatus: changedBody && current.committedDelta ? 'stale' : current.consistencyStatus,
  })
  checkPov(new Map(project.entities.map((e) => [e.id, e.type])), next)
  return replaceNode(project, next)
}
export function restoreVersion(project: Project, id: string, versionIndex: number): Project {
  const version = requireNode(indexNodes(project), id).versions[versionIndex]
  if (!version) throw new Error('未找到章节版本')
  return updateNode(project, id, { contentMd: version.contentMd, beats: version.beats })
}

export function deleteNode(project: Project, id: string, cascade = false): Project {
  const node = requireNode(indexNodes(project), id)
  if (!node.parentId) throw new Error('不能删除开篇根节点')
  const children = descendants(project, id)
  if (children.length && cascade !== true) throw new Error('存在后续章节，请先确认是否一并删除')
  const removed = new Set([id, ...children.map((n) => n.id)])
  return validateProject({
    ...project,
    mainHeadId: removed.has(project.mainHeadId) ? node.parentId : project.mainHeadId,
    nodes: project.nodes.filter((n) => !removed.has(n.id)),
    edges: project.edges.filter((e) => !removed.has(e.sourceId) && !removed.has(e.targetId)),
    promotions: project.promotions.filter((p) => !removed.has(p.from) && !removed.has(p.to)),
  })
}

export function promote(project: Project, id: string): Project {
  if (project.mainHeadId === id) return project
  const main = new Set(ancestors(project, id).map((n) => n.id))
  const previous: Project['promotions'][number]['previous'] = []
  const nodes = project.nodes.map((node): StoryNode => {
    // The intersection of the two paths is their shared prefix through the LCA.
    const old = node.branchStatus === 'mainline'
    if (old === main.has(node.id)) return node
    previous.push({ id: node.id, status: node.branchStatus })
    return { ...node, branchStatus: old ? 'archived' : 'mainline' }
  })
  return {
    ...project,
    mainHeadId: id,
    nodes,
    promotions: [...project.promotions, { from: project.mainHeadId, to: id, previous }].slice(-50),
  }
}

export function undoPromote(project: Project): Project {
  const event = project.promotions.at(-1)
  if (!event) throw new Error('没有可回退的主线切换')
  const before = new Map(event.previous.map((n) => [n.id, n.status]))
  const restored = new Set(ancestors(project, event.from).map((n) => n.id))
  const nodes = project.nodes.map((node): StoryNode => {
    if (restored.has(node.id)) return { ...node, branchStatus: 'mainline' }
    return {
      ...node,
      branchStatus:
        before.get(node.id) ?? (node.branchStatus === 'mainline' ? 'archived' : node.branchStatus),
    }
  })
  return validateProject({
    ...project,
    nodes,
    mainHeadId: event.from,
    promotions: project.promotions.slice(0, -1),
  })
}

function upsert<T extends { id: string }>(rows: T[], value: T): T[] {
  return rows.some((r) => r.id === value.id)
    ? rows.map((r) => (r.id === value.id ? value : r))
    : [...rows, value]
}
export function setEntity(project: Project, entity: Entity): Project {
  return validateProject({ ...project, entities: upsert(project.entities, entity) })
}
export function setRule(project: Project, rule: Rule): Project {
  return validateProject({ ...project, rules: upsert(project.rules, rule) })
}
export function addEdge(project: Project, edge: ReferenceEdge): Project {
  return validateProject({ ...project, edges: [...project.edges, edge] })
}
