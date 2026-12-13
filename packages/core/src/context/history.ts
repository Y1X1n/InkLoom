import type { Project, StoryNode } from '@inkloom/shared'
import type { EffectiveState } from '../state/fold.js'
import { changedKeys, referencedKeys } from '../state/ripple.js'

/** Deliberately in-memory in the browser build. A search source is always a strict ancestor. */
export function retrieve(
  project: Project,
  node: StoryNode,
  prior: StoryNode[],
  state: EffectiveState,
  query: string,
): string[] {
  const topic = [node.title, ...node.beats, node.contentMd.slice(-800)].join('\n')
  const candidates = [
    ...project.entities.flatMap((e) => [e.name, ...e.aliases]),
    ...state.inventory.map((i) => i.itemName),
    ...state.foreshadowing.map((f) => f.title),
  ]
  const terms = query.trim()
    ? query.trim().split(/\s+/u).slice(0, 12)
    : candidates.filter((term) => topic.includes(term)).slice(0, 12)
  if (!terms.length) return []
  const later = new Map<string, string>()
  const hits: string[] = []
  for (const historical of [...prior].reverse()) {
    const text = historical.contentMd
    const term = terms.find((word) => text.includes(word))
    if (term) {
      const at = text.indexOf(term)
      const fragment = text.slice(Math.max(at - 80, 0), at + term.length + 90)
      const keys = referencedKeys(project, historical)
      const changed = [...later].filter(([key]) => {
        const label = key.slice(key.indexOf(':') + 1)
        return (
          keys.has(key) ||
          (!key.startsWith('entity:') && label.length > 0 && fragment.includes(label))
        )
      })
      const warning = changed.length
        ? '[后续状态已变更：' +
          [...new Set(changed.map(([, source]) => source))].join('、') +
          '；以槽位 2 为准]\n'
        : ''
      hits.push(`${warning}《${historical.title}》：${fragment}`)
      if (hits.length === 8) break
    }
    for (const key of changedKeys(null, historical.committedDelta))
      if (!later.has(key)) later.set(key, historical.title)
  }
  return hits
}

export function memories(prior: StoryNode[]): string[] {
  const rows: string[] = []
  for (const [i, previous] of [...prior].reverse().entries()) {
    // Never turn a concatenation of earlier summaries into a new summary.
    const events = previous.committedDelta?.atomicEvents.map((e) => e.summary).join('；') ?? ''
    const memory = events || (i < 8 ? previous.summary : '')
    if (memory) rows.push(`${i < 8 ? '近章' : '早期事件'}《${previous.title}》：${memory}`)
    if (rows.length >= 48) break
  }
  return rows
}

export function references(
  project: Project,
  node: StoryNode,
  prior: StoryNode[],
  state: EffectiveState,
): string[] {
  const allowed = new Map(prior.map((n) => [n.id, n]))
  const result: string[] = []
  for (const edge of project.edges) {
    const other =
      edge.targetId === node.id ? edge.sourceId : edge.sourceId === node.id ? edge.targetId : null
    const source = other ? allowed.get(other) : null
    if (source) result.push(`关联《${source.title}》：${edge.label}`)
  }
  for (const thread of state.foreshadowing) {
    if (thread.action === 'plant' || thread.action === 'advance')
      result.push(`伏笔「${thread.title}」：${thread.detail}`)
  }
  return result
}
