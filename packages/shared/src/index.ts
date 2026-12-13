import { z } from 'zod'
import { autoPilotSchema } from './autopilot.js'
import { deltaSchema, entityTypeSchema, idSchema, nameSchema } from './delta.js'

export * from './autopilot.js'
export * from './delta.js'
export * from './generation.js'

export const LIMITS = {
  nodes: 5000,
  edges: 10000,
  entities: 2000,
  rules: 512,
  versions: 50,
  chapter: 200000,
  beats: 128,
  beat: 2000,
  backup: 32 * 1024 * 1024,
} as const
const body = z.string().max(LIMITS.chapter)
const beats = z.array(z.string().max(LIMITS.beat)).max(LIMITS.beats)
export const versionSchema = z
  .object({
    reason: z.enum(['manual', 'before_ai', 'autosave']),
    contentMd: body,
    beats,
  })
  .strict()
export const entitySchema = z
  .object({
    id: idSchema,
    type: entityTypeSchema,
    name: nameSchema,
    aliases: z.array(nameSchema).max(32),
    description: z.string().max(10000),
    alive: z.boolean(),
    location: z.string().max(1000),
  })
  .strict()
export const ruleSchema = z
  .object({
    id: idSchema,
    content: z
      .string()
      .max(2000)
      .refine((v) => v.trim().length > 0),
    enabled: z.boolean(),
  })
  .strict()
export const edgeSchema = z
  .object({
    id: idSchema,
    sourceId: idSchema,
    targetId: idSchema,
    type: z.enum(['foreshadow', 'callback', 'reference']),
    label: z.string().max(300),
  })
  .strict()
const position = z.number().finite().min(-10000000).max(10000000)
const status = z.enum(['mainline', 'exploring', 'archived'])
export const nodeSchema = z
  .object({
    id: idSchema,
    parentId: idSchema.nullable(),
    title: nameSchema,
    summary: z.string().max(2000),
    contentMd: body,
    beats,
    branchStatus: status,
    x: position,
    y: position,
    povMode: z.enum(['omniscient', 'first_person', 'third_limited']),
    povEntityId: idSchema.nullable(),
    openingMode: z.enum(['seamless', 'scene_cut']),
    transitionNote: z.string().max(1000),
    committedDelta: deltaSchema.nullable(),
    pendingDelta: deltaSchema.nullable(),
    consistencyStatus: z.enum(['clean', 'impacted', 'stale', 'warn', 'error']),
    versions: z.array(versionSchema).max(LIMITS.versions),
  })
  .strict()
export const nodePatchSchema = nodeSchema
  .pick({
    title: true,
    summary: true,
    contentMd: true,
    beats: true,
    x: true,
    y: true,
    povMode: true,
    povEntityId: true,
    openingMode: true,
    transitionNote: true,
  })
  .partial()
  .strict()
const promotionSchema = z
  .object({
    from: idSchema,
    to: idSchema,
    previous: z.array(z.object({ id: idSchema, status }).strict()).max(LIMITS.nodes),
  })
  .strict()
export const projectSchema = z
  .object({
    version: z.literal(1),
    autopilot: autoPilotSchema.optional(),
    id: idSchema,
    title: nameSchema,
    synopsis: z.string().max(10000),
    stylePrompt: z.string().max(5000),
    mainHeadId: idSchema,
    nodes: z.array(nodeSchema).min(1).max(LIMITS.nodes),
    edges: z.array(edgeSchema).max(LIMITS.edges),
    entities: z.array(entitySchema).max(LIMITS.entities),
    rules: z.array(ruleSchema).max(LIMITS.rules),
    antiClicheTerms: z.array(nameSchema).max(128),
    styleAnchors: z.array(z.string().min(1).max(1500)).max(3),
    promotions: z.array(promotionSchema).max(50),
  })
  .strict()
export type NodeVersion = z.infer<typeof versionSchema>
export type Entity = z.infer<typeof entitySchema>
export type Rule = z.infer<typeof ruleSchema>
export type ReferenceEdge = z.infer<typeof edgeSchema>
export type Project = z.infer<typeof projectSchema>
export type StoryNode = z.infer<typeof nodeSchema>
export type NodePatch = z.infer<typeof nodePatchSchema>
export type Promotion = z.infer<typeof promotionSchema>

/** Chinese/Japanese/Korean characters each count as one; Latin/number runs count as words. */
export function countNovelWords(
  text: string,
  mode: 'words' | 'han' | 'characters' = 'words',
): number {
  const unit =
    mode === 'characters'
      ? /\S/gu
      : mode === 'han'
        ? /\p{Script=Han}/gu
        : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{Script=Latin}\p{N}]+(?:['’-][\p{Script=Latin}\p{N}]+)*|[\p{L}]/gu
  let count = 0
  while (unit.test(text)) count++
  return count
}
