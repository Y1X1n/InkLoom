import type { Project, StateDeltaV2, StoryNode } from '@inkloom/shared'
import { ancestors } from '../graph/tree.js'

type Update = StateDeltaV2['characterUpdates'][number]
type Injury = NonNullable<Update['injuriesAdd']>[number]
type Inventory = StateDeltaV2['inventoryUpdates'][number]
type Relationship = StateDeltaV2['relationshipUpdates'][number] & { trust: number }
type Knowledge = StateDeltaV2['knowledgeUpdates'][number]
type Foreshadow = StateDeltaV2['foreshadowingUpdates'][number]
export interface CharacterState {
  id: string
  name: string
  alive: boolean
  location: string
  injuries: Injury[]
  statusTags: string[]
  attributes: Record<string, string | number | boolean>
}
export interface EffectiveState {
  characters: Record<string, CharacterState>
  inventory: Inventory[]
  relationships: Relationship[]
  knowledge: Knowledge[]
  foreshadowing: Foreshadow[]
  dayOffset: number
  eraLabel: string
}
function applyCharacter(before: CharacterState, update: Update): CharacterState {
  const injuries = new Map(before.injuries.map((i) => [i.name, i]))
  for (const key of update.injuriesHeal ?? []) injuries.delete(key)
  for (const injury of update.injuriesAdd ?? []) injuries.set(injury.name, { ...injury })
  const tags = new Set(before.statusTags)
  for (const name of update.statusTagsRemove ?? []) tags.delete(name)
  for (const name of update.statusTagsAdd ?? []) tags.add(name)
  return {
    ...before,
    alive: update.alive ?? before.alive,
    location: update.location ?? before.location,
    injuries: [...injuries.values()],
    statusTags: [...tags],
    attributes: { ...before.attributes, ...update.attributesPatch },
  }
}

function keyPair(a: string, b: string) {
  return JSON.stringify([a, b])
}
export function foldState(
  entities: Project['entities'],
  path: readonly StoryNode[],
): EffectiveState {
  const characters: Record<string, CharacterState> = Object.create(null)
  for (const row of entities) {
    if (row.type !== 'character') continue
    characters[row.id] = {
      id: row.id,
      name: row.name,
      alive: row.alive,
      location: row.location,
      injuries: [],
      statusTags: [],
      attributes: {},
    }
  }
  const inventory = new Map<string, Inventory>()
  const relationships = new Map<string, Relationship>()
  const knowledge = new Map<string, Knowledge>()
  const foreshadowing = new Map<string, Foreshadow>()
  let dayOffset = 0
  let eraLabel = ''
  for (const node of path) {
    const delta = node.committedDelta
    if (!delta) continue
    if (delta.timelineAnchor && !delta.timelineAnchor.isFlashback) {
      dayOffset = Math.max(dayOffset, delta.timelineAnchor.dayOffset ?? 0)
      eraLabel = delta.timelineAnchor.eraLabel
    }
    for (const update of delta.characterUpdates) {
      const char = characters[update.entityId]
      if (char) characters[update.entityId] = applyCharacter(char, update)
    }
    for (const update of delta.inventoryUpdates) {
      const itemKey = (owner: string) => update.itemId ?? keyPair(owner, update.itemName)
      const key = itemKey(update.ownerEntityId)
      const prior = inventory.get(key)
      const ownerEntityId =
        update.action === 'transfer' && update.targetOwnerEntityId
          ? update.targetOwnerEntityId
          : update.ownerEntityId
      const conditionAfter =
        update.conditionAfter ?? (update.action === 'transfer' ? prior?.conditionAfter : undefined)
      // Transfer changes ownership only; it does not silently repair a damaged object.
      const action =
        update.action === 'transfer' &&
        prior &&
        ['damage', 'destroy', 'consume'].includes(prior.action)
          ? prior.action
          : update.action
      const destination = itemKey(ownerEntityId)
      if (destination !== key) inventory.delete(key)
      inventory.set(destination, { ...update, ownerEntityId, conditionAfter, action })
    }
    for (const update of delta.relationshipUpdates) {
      const key = keyPair(update.fromEntityId, update.toEntityId)
      const prior = relationships.get(key)
      relationships.set(key, {
        ...prior,
        ...update,
        trust: (prior?.trust ?? 0) + (update.trustDelta ?? 0),
      })
    }
    for (const update of delta.knowledgeUpdates)
      knowledge.set(keyPair(update.holderEntityId, update.factKey), { ...update })
    for (const update of delta.foreshadowingUpdates) {
      const key = update.foreshadowId ?? update.title
      const prior = foreshadowing.get(key)
      foreshadowing.set(key, { ...prior, ...update })
    }
  }
  return {
    characters,
    inventory: [...inventory.values()],
    relationships: [...relationships.values()],
    knowledge: [...knowledge.values()],
    foreshadowing: [...foreshadowing.values()],
    dayOffset,
    eraLabel,
  }
}

export function effectiveState(project: Project, nodeId: string): EffectiveState {
  return foldState(project.entities, ancestors(project, nodeId))
}
export function stateBefore(project: Project, nodeId: string): EffectiveState {
  return foldState(project.entities, ancestors(project, nodeId).slice(0, -1))
}
