import dagre from '@dagrejs/dagre'
import { countNovelWords, type Project, type StoryNode } from '@inkloom/core'

export const labels = { mainline: '主线', exploring: '探索', archived: '归档' } as const
export const ink = { mainline: '#176451', exploring: '#b06a32', archived: '#929792' } as const
const counts = new WeakMap<StoryNode, number>()
export function words(node: StoryNode) {
  if (!counts.has(node)) counts.set(node, countNovelWords(node.contentMd))
  return counts.get(node) ?? 0
}

// Imported books may list a child before its parent. Compute a stable,
// mainline-first traversal without recursive calls on very deep stories.
export function chapterOrder(nodes: StoryNode[]) {
  const byParent = new Map<string | null, StoryNode[]>()
  for (const row of nodes) {
    const list = byParent.get(row.parentId) ?? []
    list.push(row)
    byParent.set(row.parentId, list)
  }
  const rank = { mainline: 0, exploring: 1, archived: 2 }
  const order: { node: StoryNode; depth: number }[] = []
  const open = (byParent.get(null) ?? []).map((node) => ({ node, depth: 1 }))
  while (open.length) {
    const row = open.pop()
    if (!row) break
    order.push(row)
    const children = byParent.get(row.node.id) ?? []
    children.sort((a, b) => rank[a.branchStatus] - rank[b.branchStatus])
    for (const child of children.reverse()) open.push({ node: child, depth: row.depth + 1 })
  }
  return order
}
export type Positions = Map<string, { x: number; y: number }>
export const positions = (project: Project): Positions =>
  new Map(project.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
export function move(project: Project, points: Positions): Project {
  return {
    ...project,
    nodes: project.nodes.map((n) => {
      const p = points.get(n.id)
      if (!p) return n
      return { ...n, x: Math.round(p.x), y: Math.round(p.y) }
    }),
  }
}
export function layout(project: Project, direction: 'LR' | 'TB') {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: direction, ranksep: 88, nodesep: 66, marginx: 40, marginy: 40 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of project.nodes) g.setNode(n.id, { width: 232, height: 149 })
  for (const n of project.nodes) if (n.parentId) g.setEdge(n.parentId, n.id)
  dagre.layout(g)
  const next: Positions = new Map()
  for (const n of project.nodes) {
    const point = g.node(n.id)
    next.set(n.id, { x: point.x - 116, y: point.y - 75 })
  }
  return move(project, next)
}
