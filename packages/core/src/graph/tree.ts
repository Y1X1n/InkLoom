import type { Project, StoryNode } from '@inkloom/shared'

export type NodeIndex = ReadonlyMap<string, StoryNode>

export function indexNodes(project: Project): NodeIndex {
  const byId = new Map(project.nodes.map((node) => [node.id, node]))
  if (byId.size !== project.nodes.length) throw new Error('章节标识重复')
  return byId
}

export function requireNode(index: NodeIndex, id: string): StoryNode {
  const node = index.get(id)
  if (!node) throw new Error('章节不存在或父节点缺失')
  return node
}

/** Includes the requested node. References never influence narrative inheritance. */
export function lineage(index: NodeIndex, id: string): StoryNode[] {
  const path: StoryNode[] = []
  const visited = new Set<string>()
  let next: string | null = id
  while (next !== null) {
    if (visited.has(next)) throw new Error('章节父子关系成环')
    visited.add(next)
    const node = requireNode(index, next)
    path.push(node)
    next = node.parentId
  }
  return path.reverse()
}
export function ancestors(project: Project, id: string): StoryNode[] {
  return lineage(indexNodes(project), id)
}

export function descendants(project: Project, id: string): StoryNode[] {
  requireNode(indexNodes(project), id)
  const children = new Map<string, StoryNode[]>()
  for (const node of project.nodes) {
    if (node.parentId === null) continue
    const list = children.get(node.parentId) ?? []
    list.push(node)
    children.set(node.parentId, list)
  }
  const seen = new Set([id])
  const found = [...(children.get(id) ?? [])]
  for (const child of found) {
    if (seen.has(child.id)) throw new Error('章节父子关系成环')
    seen.add(child.id)
    found.push(...(children.get(child.id) ?? []))
  }
  return found
}

export function lowestCommonAncestor(project: Project, a: string, b: string): StoryNode {
  const index = indexNodes(project)
  const left = new Set(lineage(index, a).map((n) => n.id))
  const lca = lineage(index, b)
    .reverse()
    .find((n) => left.has(n.id))
  if (!lca) throw new Error('节点没有共同根章节')
  return lca
}

/** Linear validation, including cycles in disconnected portions of untrusted imports. */
export function validateTree(project: Project): NodeIndex {
  const index = indexNodes(project)
  const roots = project.nodes.filter((n) => n.parentId === null)
  if (roots.length !== 1) throw new Error('每部作品必须恰有一个根章节')
  const main = new Set(lineage(index, project.mainHeadId).map((n) => n.id))
  const reached = new Set(main)
  for (const node of project.nodes) {
    if (main.has(node.id) !== (node.branchStatus === 'mainline'))
      throw new Error('主线路径与章节标记不一致')
    let cursor: StoryNode = node
    const visiting = new Set<string>()
    while (!reached.has(cursor.id)) {
      if (visiting.has(cursor.id) || cursor.parentId === null) throw new Error('章节关系无效或成环')
      visiting.add(cursor.id)
      cursor = requireNode(index, cursor.parentId)
    }
    for (const id of visiting) reached.add(id)
  }
  return index
}
