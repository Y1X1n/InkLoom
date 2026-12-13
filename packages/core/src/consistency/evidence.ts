import type { Project } from '@inkloom/shared'
import { ancestors } from '../graph/tree.js'
import { foldState } from '../state/fold.js'

export interface Evidence {
  evidenceType: 'prior_node' | 'hard_rule' | 'effective_state'
  sourceRefId: string
  sourceQuote: string
  currentExcerpt: string
  confidence: number
}

/** Filter at the trust boundary, not later in the UI. Require both quotes, not only IDs. */
export function verifyEvidence(project: Project, id: string, entry: Evidence): boolean {
  if (
    !entry ||
    !Number.isFinite(entry.confidence) ||
    entry.confidence < 0.65 ||
    entry.confidence > 1
  )
    return false
  const { sourceQuote, sourceRefId, currentExcerpt } = entry
  if (
    typeof sourceQuote !== 'string' ||
    !sourceQuote.trim() ||
    typeof currentExcerpt !== 'string' ||
    !currentExcerpt.trim()
  )
    return false
  const prior = ancestors(project, id)
  const node = prior.pop()
  if (!node?.contentMd.includes(currentExcerpt)) return false
  if (entry.evidenceType === 'prior_node')
    return prior.some((n) => n.id === sourceRefId && n.contentMd.includes(sourceQuote))
  if (entry.evidenceType === 'hard_rule')
    return project.rules.some(
      (r) => r.enabled && r.id === sourceRefId && r.content.includes(sourceQuote),
    )
  if (entry.evidenceType !== 'effective_state') return false
  const state = foldState(project.entities, prior)
  const character = state.characters[sourceRefId]
  const item = state.inventory.find((i) => i.itemId === sourceRefId)
  if (character) {
    const values = [
      character.name,
      character.alive ? '在世' : '已故',
      character.location,
      ...character.statusTags,
      ...character.injuries.map((i) => i.name),
      ...Object.values(character.attributes).map(String),
    ]
    return values.some((value) => value.includes(sourceQuote))
  }
  return Boolean(
    item && (item.itemName.includes(sourceQuote) || item.conditionAfter?.includes(sourceQuote)),
  )
}
