import { z } from 'zod'

export const idSchema = z
  .string()
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,99}$/)
  .refine(
    (id) => !Object.hasOwn(Object.prototype, id) && id !== 'prototype' && id !== '__READER__',
    '保留标识符',
  )
export const nameSchema = z
  .string()
  .max(160)
  .refine((v) => !v.includes('\u0000'), '名称不能包含空字符')
  .refine((v) => v.trim().length > 0, '名称不能为空')
const short = z.string().max(1000)
const attributes = z
  .record(
    nameSchema.refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype'),
    z.union([short, z.number().finite(), z.boolean()]),
  )
  .refine((r) => Object.keys(r).length <= 64)
const character = z
  .object({
    entityId: idSchema,
    alive: z.boolean().optional(),
    location: short.optional(),
    injuriesAdd: z
      .array(
        z
          .object({
            name: nameSchema,
            severity: z.enum(['minor', 'severe', 'critical']),
            note: short.optional(),
          })
          .strict(),
      )
      .max(32)
      .optional(),
    injuriesHeal: z.array(nameSchema).max(32).optional(),
    statusTagsAdd: z.array(nameSchema).max(64).optional(),
    statusTagsRemove: z.array(nameSchema).max(64).optional(),
    attributesPatch: attributes.optional(),
  })
  .strict()
const inventory = z
  .object({
    ownerEntityId: idSchema,
    itemId: idSchema.optional(),
    itemName: nameSchema,
    action: z.enum(['acquire', 'transfer', 'consume', 'damage', 'destroy', 'repair']),
    targetOwnerEntityId: idSchema.optional(),
    conditionAfter: short.optional(),
  })
  .strict()
  .refine(
    (row) =>
      row.action !== 'transfer' ||
      Boolean(row.targetOwnerEntityId && row.targetOwnerEntityId !== row.ownerEntityId),
    '转交须有不同的接收人',
  )
const relationship = z
  .object({
    fromEntityId: idSchema,
    toEntityId: idSchema,
    relation: short.optional(),
    trustDelta: z.number().finite().min(-100).max(100).optional(),
    publicAddressTerm: nameSchema.optional(),
    privateAddressTerm: nameSchema.optional(),
  })
  .strict()
  .refine((row) => row.fromEntityId !== row.toEntityId, '关系双方须不同')
const knowledge = z
  .object({
    holderEntityId: z.union([z.literal('__READER__'), idSchema]),
    factKey: nameSchema,
    summary: nameSchema,
    epistemicStatus: z.enum(['unaware', 'suspects', 'knows', 'misled']),
    misledBelief: short.optional(),
  })
  .strict()
const foreshadowing = z
  .object({
    foreshadowId: idSchema.optional(),
    title: nameSchema,
    action: z.enum(['plant', 'advance', 'resolve', 'abandon']),
    importance: z.enum(['major', 'minor']).optional(),
    detail: short,
  })
  .strict()
const event = z
  .object({
    eventId: idSchema,
    summary: nameSchema,
    involvedEntityIds: z.array(idSchema).max(64),
    quoteAnchor: z.string().min(1).max(60).optional(),
  })
  .strict()
export const entityTypeSchema = z.enum(['character', 'item', 'location', 'faction'])
export const deltaSchema = z
  .object({
    version: z.literal(2),
    timelineAnchor: z
      .object({
        eraLabel: nameSchema,
        dayOffset: z.number().int().min(0).max(100000000).optional(),
        isFlashback: z.boolean().optional(),
      })
      .strict()
      .optional(),
    characterUpdates: z.array(character).max(256),
    inventoryUpdates: z.array(inventory).max(256),
    relationshipUpdates: z.array(relationship).max(256),
    knowledgeUpdates: z.array(knowledge).max(256),
    foreshadowingUpdates: z.array(foreshadowing).max(256),
    atomicEvents: z
      .array(event)
      .max(256)
      .refine((a) => new Set(a.map((x) => x.eventId)).size === a.length, '重复原子事件'),
    newEntityProposals: z
      .array(
        z
          .object({
            type: entityTypeSchema,
            name: nameSchema,
            aliases: z.array(nameSchema).max(32).optional(),
            description: short,
          })
          .strict(),
      )
      .max(64)
      .optional(),
  })
  .strict()
export type StateDeltaV2 = z.infer<typeof deltaSchema>
export function blankDelta(): StateDeltaV2 {
  return {
    version: 2,
    characterUpdates: [],
    inventoryUpdates: [],
    relationshipUpdates: [],
    knowledgeUpdates: [],
    foreshadowingUpdates: [],
    atomicEvents: [],
  }
}
