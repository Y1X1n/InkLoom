import { z } from 'zod'
import { idSchema } from './delta.js'

export const AUTO_LIMITS = Object.freeze({
  premise: 2000,
  title: 160,
  genre: 80,
  chapters: 10,
  defaultChapters: 3,
  minWords: 300,
  maxWords: 1800,
  defaultWords: 1200,
  inputTokens: 12000,
  outputTokens: 4096,
})
const field = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !s.includes('\u0000') && !/[\uD800-\uDFFF]/u.test(s), '无效字符')

export const autoSpecSchema = z
  .object({
    premise: field(AUTO_LIMITS.premise),
    title: field(AUTO_LIMITS.title, 0),
    genre: field(AUTO_LIMITS.genre, 0),
    chapterCount: z.number().int().min(1).max(AUTO_LIMITS.chapters),
    targetWords: z.number().int().min(AUTO_LIMITS.minWords).max(AUTO_LIMITS.maxWords),
  })
  .strict()

/** The model may propose narrative material only, never a node ID, action or project patch. */
export const autoPlanSchema = z
  .object({
    title: field(AUTO_LIMITS.title),
    synopsis: field(700),
    style: field(250),
    characters: z
      .array(z.object({ name: field(64), description: field(300) }).strict())
      .min(1)
      .max(8)
      .refine((rows) => new Set(rows.map((c) => c.name)).size === rows.length, '人物重名'),
    rules: z.array(field(180)).min(1).max(8),
    chapters: z
      .array(
        z
          .object({
            title: field(AUTO_LIMITS.title),
            summary: field(300),
            beats: z.array(field(120)).min(1).max(6),
          })
          .strict(),
      )
      .min(1)
      .max(AUTO_LIMITS.chapters),
  })
  .strict()

/** Checkpoint travels with backups, but never persists permission to run, endpoint or key. */
export const autoPilotSchema = z
  .object({
    version: z.literal(1),
    spec: autoSpecSchema,
    plan: autoPlanSchema.nullable(),
    previousPlan: autoPlanSchema.optional(),
    completed: z.number().int().min(0).max(AUTO_LIMITS.chapters),
    status: z.enum(['planning', 'writing', 'paused', 'complete']),
    revision: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER - 1),
    requestIds: z.array(idSchema).max(AUTO_LIMITS.chapters + 1),
  })
  .strict()
  .refine(({ spec, plan, previousPlan, completed, status, revision, requestIds }) => {
    const count = spec.chapterCount
    if (previousPlan && (!plan || completed !== 0 || previousPlan.chapters.length !== count))
      return false
    if (new Set(requestIds).size !== requestIds.length || revision < requestIds.length) return false
    if (!plan)
      return (
        (status === 'paused' || status === 'planning') && completed === 0 && requestIds.length === 0
      )
    return (
      plan.chapters.length === count &&
      (!spec.title || spec.title === plan.title) &&
      requestIds.length === completed + 1 &&
      completed <= count &&
      (completed === count ? status === 'complete' : status === 'writing' || status === 'paused')
    )
  }, '自动成书断点与计划不匹配')

export type AutoSpec = z.infer<typeof autoSpecSchema>
export type AutoPlan = z.infer<typeof autoPlanSchema>
export type AutoPilot = z.infer<typeof autoPilotSchema>
