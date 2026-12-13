import { AUTO_LIMITS, type AutoRequest, autoRequestSchema, type Project } from '@inkloom/shared'
import {
  chapterMessages,
  parseAutoPlan,
  planMessages,
  verifyAutoText,
} from '../context/automatic.js'
import { estimateTokens } from '../context/budget.js'
import { updateNode } from '../graph/project.js'
import { type AutoProject, assertAutoScope, checkedBook, withPlan } from './book.js'

export interface AutoStep {
  readonly projectId: string
  readonly revision: number
  readonly chapterIndex: number | null
  readonly nodeId: string | null
  readonly request: AutoRequest
  readonly preview: Readonly<{
    totalTokens: number
    characters: number
    budget: number
    countMethod: 'estimate'
  }>
  readonly matches: (current: AutoProject) => boolean
}

function snapshot(book: AutoProject): AutoStep['matches'] {
  const state = JSON.stringify(book.autopilot)
  const bodies = book.nodes.map((n) => n.contentMd)
  return (current) =>
    JSON.stringify(current.autopilot) === state &&
    current.nodes.length === bodies.length &&
    current.nodes.every((n, i) => n.contentMd === bodies[i])
}

/** Build one serial request. Neither the checkpoint nor a project import is a consent token. */
export function buildAutoStep(project: Project, requestId: string): AutoStep {
  const book = checkedBook(project)
  const { status, revision, completed, plan, spec, requestIds } = book.autopilot
  if (status === 'paused') throw new Error('自动写作已暂停，请确认后继续')
  if (status === 'complete') throw new Error('全部章节已生成')
  if (requestIds.includes(requestId)) throw new Error('此请求已经写入，请勿重复发送')
  assertAutoScope(book)
  const messages = plan
    ? chapterMessages(spec, plan, book.nodes.slice(0, completed))
    : planMessages(spec)
  const totalTokens = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0)
  const characters = messages.reduce((sum, m) => sum + m.content.length, 0)
  if (totalTokens > AUTO_LIMITS.inputTokens) throw new Error('自动写作上下文超出预算')
  const parsed = autoRequestSchema.safeParse({
    requestId,
    task: plan ? 'chapter' : 'plan',
    messages,
    maxOutputTokens: AUTO_LIMITS.outputTokens,
  })
  if (!parsed.success) throw new Error('请求标识或书稿内容不符合生成限制')
  const request = parsed.data
  for (const m of request.messages) Object.freeze(m)
  Object.freeze(request.messages)
  return Object.freeze({
    projectId: book.id,
    revision,
    chapterIndex: plan ? completed : null,
    nodeId: plan ? (book.nodes[completed]?.id ?? null) : null,
    request: Object.freeze(request),
    preview: Object.freeze({
      totalTokens,
      characters,
      budget: AUTO_LIMITS.inputTokens,
      countMethod: 'estimate' as const,
    }),
    matches: snapshot(book),
  })
}

/** Persist this returned project atomically before requesting the next chapter. A
 * repeated commit receipt is a no-op; any concurrent response for the same slot fails. */
export function acceptAutoStep(project: Project, step: AutoStep, text: string): AutoProject {
  const book = checkedBook(project)
  const a = book.autopilot
  if (book.id !== step.projectId) throw new Error('回复属于另一部书，未写入')
  const receipt = step.chapterIndex === null ? 0 : step.chapterIndex + 1
  const id = step.request.requestId
  // checkedBook validated the incoming project, so a replay can preserve object identity
  // and let the caller skip a new persistence revision as well.
  if (a.requestIds[receipt] === id) return project as AutoProject
  if (
    a.status === 'paused' ||
    a.status === 'complete' ||
    step.revision !== a.revision ||
    a.requestIds.length !== receipt ||
    a.requestIds.includes(id) ||
    !step.matches(book)
  )
    throw new Error('这次生成的断点已过期，书稿未修改')
  assertAutoScope(book)
  const advanced = { ...a, revision: a.revision + 1, requestIds: [...a.requestIds, id] }
  if (!a.plan) {
    const plan = parseAutoPlan(text, a.spec)
    return withPlan(book, { ...advanced, plan, status: 'writing' })
  }
  verifyAutoText(text)
  const body = text.trim()
  if (/^(?:```|\{|\[\s*\{)/u.test(body)) throw new Error('本章没有返回可用的小说正文，请重试本章')
  if (book.nodes.slice(0, a.completed).some((n) => n.contentMd.trim() === body))
    throw new Error('本次回复与已完成章节完全相同，未重复写入')
  const node = book.nodes[a.completed]
  if (!node || !step.nodeId || node.id !== step.nodeId || node.contentMd !== '')
    throw new Error('目标章节已变化，不能覆盖现有书稿')
  const draft = updateNode(book, node.id, { contentMd: body }, 'before_ai')
  const completed = a.completed + 1
  const { previousPlan: _discard, ...checkpoint } = advanced
  return checkedBook({
    ...draft,
    autopilot: {
      ...checkpoint,
      completed,
      status: completed === a.spec.chapterCount ? 'complete' : 'writing',
    },
  })
}
