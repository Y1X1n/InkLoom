import { z } from 'zod'
import { idSchema } from './delta.js'

/** Wire limits in UTF-16 code units, not bytes or provider billing tokens. */
export const GENERATION_LIMITS = {
  messageChars: 48_000,
  instruction: 2_000,
  selection: 8_000,
  inputTokens: 24_000,
  outputTokens: 4_096,
  minOutputTokens: 64,
  result: 32_000,
} as const

export const generationTaskSchema = z.enum(['outline', 'continue', 'rewrite'])
export type GenerationTask = z.infer<typeof generationTaskSchema>
const content = z
  .string()
  .min(1)
  .max(GENERATION_LIMITS.messageChars)
  .refine((text) => text.trim().length > 0 && !text.includes('\u0000'), '消息不能为空或包含空字符')
const messages = z
  .tuple([
    z.object({ role: z.literal('system'), content }).strict(),
    z.object({ role: z.literal('user'), content }).strict(),
  ])
  .refine(
    ([system, user]) =>
      system.content.length + user.content.length <= GENERATION_LIMITS.messageChars,
    '生成消息超出长度上限',
  )

/** Only this envelope crosses the browser / gateway boundary (+ a supported provider).
 * Never add a project, API key, local editor state or arbitrary provider options. */
export const generationRequestSchema = z
  .object({
    requestId: idSchema,
    task: generationTaskSchema,
    messages,
    maxOutputTokens: z
      .number()
      .int()
      .min(GENERATION_LIMITS.minOutputTokens)
      .max(GENERATION_LIMITS.outputTokens),
  })
  .strict()
export const autoTaskSchema = z.enum(['plan', 'chapter'])
export const autoRequestSchema = generationRequestSchema.extend({ task: autoTaskSchema })
export type AutoRequest = z.infer<typeof autoRequestSchema>
export const aiRequestSchema = generationRequestSchema.extend({
  task: z.union([generationTaskSchema, autoTaskSchema]),
  configId: z.string().uuid(),
  provider: z.enum(['openai', 'deepseek']),
})
export type GenerationRequest = z.infer<typeof generationRequestSchema>
export type AiRequest = z.infer<typeof aiRequestSchema>
