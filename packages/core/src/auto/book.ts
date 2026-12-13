import {
  AUTO_LIMITS,
  type AutoPilot,
  type AutoPlan,
  type AutoSpec,
  autoSpecSchema,
  type Project,
} from '@inkloom/shared'
import { parseAutoPlan } from '../context/automatic.js'
import { addNode, createProject, updateNode } from '../graph/project.js'
import { validateProject } from '../graph/validate.js'

export type AutoProject = Project & { autopilot: AutoPilot }
export interface NewAutoProject {
  id: string
  premise: string
  title?: string
  genre?: string
  chapterCount?: number
  targetWords?: number
}

export function checkedBook(candidate: Project): AutoProject {
  const project = validateProject(candidate)
  if (!project.autopilot) throw new Error('只能在独立的自动创作书稿中运行')
  return { ...project, autopilot: project.autopilot }
}

/** Always construct a fresh, linear tree; model-provided strings cannot be graph IDs. */
function blueprint(id: string, spec: AutoSpec, plan: AutoPlan | null): Project {
  let book = createProject({
    id,
    title: plan?.title || spec.title || '待规划的新书',
    synopsis: plan?.synopsis ?? spec.premise,
    stylePrompt: plan?.style ?? '',
  })
  if (!plan) return book
  book.entities = plan.characters.map((p, i) => ({
    ...p,
    id: `actor-${i + 1}`,
    type: 'character',
    aliases: [],
    alive: true,
    location: '',
  }))
  book.rules = plan.rules.map((content, i) => ({ id: `rule-${i + 1}`, enabled: true, content }))
  for (const [index, chapter] of plan.chapters.entries()) {
    book =
      index === 0
        ? updateNode(book, 'root', chapter)
        : addNode(book, { ...chapter, id: `chapter-${index + 1}`, parentId: book.mainHeadId })
  }
  return validateProject(book)
}

export function createAutoProject({
  id,
  premise,
  title = '',
  genre = '',
  chapterCount = AUTO_LIMITS.defaultChapters,
  targetWords = AUTO_LIMITS.defaultWords,
}: NewAutoProject): AutoProject {
  const result = autoSpecSchema.safeParse({ title, premise, genre, chapterCount, targetWords })
  if (!result.success) throw new Error('请填写创意，章数为 1 至 10，每章目标为 300 至 1800 字')
  return checkedBook({
    ...blueprint(id, result.data, null),
    autopilot: {
      version: 1,
      spec: result.data,
      status: 'planning',
      completed: 0,
      plan: null,
      revision: 0,
      requestIds: [],
    },
  })
}

// The book remains editable as a normal project after a stop. Never use resume to
// reconstruct, overwrite or send an altered tree. Coordinates are local presentation.
function structure(book: Project) {
  return JSON.stringify({
    ...book,
    autopilot: undefined,
    nodes: book.nodes.map((n) => ({
      ...n,
      x: 0,
      y: 0,
      contentMd: '',
      versions: [],
    })),
  })
}

export function assertAutoScope(book: AutoProject) {
  const { spec, plan, completed } = book.autopilot
  if (structure(book) !== structure(blueprint(book.id, spec, plan)))
    throw new Error('这部书的结构、设定或计划已被修改，已停止自动写作。手动编辑的内容不会被覆盖。')
  for (const [i, n] of book.nodes.entries()) {
    if (i < completed) {
      if (!n.contentMd.trim()) throw new Error('断点中的已完成章节缺少正文，无法继续')
    } else if (n.contentMd !== '' || n.versions.length)
      throw new Error('待写章节已有正文或历史版本，无法自动覆盖')
  }
}

export function autoBudget(project: Project) {
  const { completed, plan, spec } = checkedBook(project).autopilot
  const remainingRequests = spec.chapterCount - completed + (plan ? 0 : 1)
  return {
    remainingRequests,
    maxInputTokens: remainingRequests * AUTO_LIMITS.inputTokens,
    maxOutputTokens: remainingRequests * AUTO_LIMITS.outputTokens,
  }
}

export function pauseAutoProject(project: Project): AutoProject {
  const book = checkedBook(project)
  const a = book.autopilot
  if (a.status === 'complete' || a.status === 'paused') return book
  return checkedBook({ ...book, autopilot: { ...a, status: 'paused', revision: a.revision + 1 } })
}

/** A new authorization invalidates all in-flight steps, including after a crashed tab. */
export function resumeAutoProject(project: Project): AutoProject {
  const book = checkedBook(project)
  const a = book.autopilot
  if (a.status === 'complete') throw new Error('这部书已经完成')
  assertAutoScope(book)
  return checkedBook({
    ...book,
    autopilot: { ...a, status: a.plan ? 'writing' : 'planning', revision: a.revision + 1 },
  })
}

export function withPlan(book: AutoProject, pilot: AutoPilot): AutoProject {
  const next = blueprint(book.id, pilot.spec, pilot.plan)
  next.nodes = next.nodes.map((node, i) => {
    const old = book.nodes[i]
    return old ? { ...node, x: old.x, y: old.y } : node
  })
  return checkedBook({ ...next, autopilot: pilot })
}

function editablePlan(project: Project) {
  const book = checkedBook(project)
  const a = book.autopilot
  if (a.status !== 'paused' || !a.plan || a.completed !== 0)
    throw new Error('仅可在总纲完成、写正文前暂停修订计划')
  assertAutoScope(book)
  return { book, a, current: a.plan }
}

/** Replace the entire bible transactionally, keeping one local undo before prose exists. */
export function reviseAutoPlan(project: Project, proposal: AutoPlan): AutoProject {
  const { book, a, current } = editablePlan(project)
  const plan = parseAutoPlan(JSON.stringify(proposal), { ...a.spec, title: '' })
  return withPlan(book, {
    ...a,
    spec: { ...a.spec, title: plan.title },
    plan,
    previousPlan: current,
    revision: a.revision + 1,
  })
}

export function undoAutoPlan(project: Project): AutoProject {
  const { book, a } = editablePlan(project)
  if (!a.previousPlan) throw new Error('没有可撤回的计划修订')
  const { previousPlan, ...pilot } = a
  return withPlan(book, {
    ...pilot,
    spec: { ...a.spec, title: previousPlan.title },
    plan: previousPlan,
    revision: a.revision + 1,
  })
}
