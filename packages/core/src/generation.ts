import {
  GENERATION_LIMITS,
  type GenerationTask,
  LIMITS,
  type Project,
  type StoryNode,
} from '@inkloom/shared'
import {
  type GenerationOptions,
  selectText,
  type TextSelection,
  writerContext,
} from './context/writer.js'
import { updateNode } from './graph/project.js'
import { ancestors, indexNodes, requireNode } from './graph/tree.js'

export type { GenerationOptions, TextSelection } from './context/writer.js'

export interface GenerationProvenance {
  requestId: string
  task: GenerationTask
  projectId: string
  nodeId: string
  mainHeadId: string
  pathIds: readonly string[]
  selection: TextSelection | null
}

export interface GenerationPlan extends ReturnType<typeof writerContext> {
  readonly provenance: Readonly<GenerationProvenance>
  /** Local comparison closure: no full chapter baselines or IDs in the provider text. */
  readonly matches: (project: Project, activeNodeId: string) => boolean
}

function contextKey(project: Project, path: StoryNode[]) {
  const ids = new Set(path.map((n) => n.id))
  // Layout drags, old versions and edits to an unrelated branch do not change the material.
  return JSON.stringify([
    project.title,
    project.synopsis,
    project.stylePrompt,
    project.styleAnchors,
    project.antiClicheTerms,
    project.entities,
    project.rules,
    project.edges.filter((e) => ids.has(e.sourceId) && ids.has(e.targetId)),
    path.map((n) => [
      n.id,
      n.title,
      n.summary,
      n.beats,
      n.branchStatus,
      n.povMode,
      n.povEntityId,
      n.openingMode,
      n.transitionNote,
      n.committedDelta,
    ]),
    path.at(-1)?.pendingDelta,
  ])
}

function guard(
  project: Project,
  path: StoryNode[],
  origin: GenerationProvenance,
): GenerationPlan['matches'] {
  // Strings are immutable; preserve exact chapter text without copying every manuscript or
  // treating a weak hash collision as permission to replace a selection.
  const bodies = path.map((n) => n.contentMd)
  const context = contextKey(project, path)
  return (next, id) => {
    if (
      next.id !== origin.projectId ||
      id !== origin.nodeId ||
      next.mainHeadId !== origin.mainHeadId
    )
      return false
    const current = ancestors(next, id)
    return (
      current.length === bodies.length &&
      current.every((n, i) => n.contentMd === bodies[i]) &&
      contextKey(next, current) === context
    )
  }
}

/** Pure, deterministic, network-free preparation. Transmit only plan.request after review. */
export function buildGenerationPlan(
  project: Project,
  nodeId: string,
  options: GenerationOptions,
): GenerationPlan {
  const path = ancestors(project, nodeId)
  const node = path.at(-1)
  if (!node) throw new Error('找不到写作章节')
  const selection = selectText(node, options)
  const material = writerContext(project, path, node, selection, options)
  const provenance = Object.freeze({
    requestId: options.requestId,
    task: options.task,
    projectId: project.id,
    nodeId,
    mainHeadId: project.mainHeadId,
    pathIds: Object.freeze(path.map((n) => n.id)),
    selection,
  })
  return Object.freeze({ ...material, provenance, matches: guard(project, path, provenance) })
}

export function isGenerationCurrent(
  project: Project,
  activeNodeId: string,
  plan: GenerationPlan,
): boolean {
  try {
    return plan.matches(project, activeNodeId)
  } catch {
    // The active chapter may have been removed while a response was streaming.
    return false
  }
}

/** Interpret only a list of plain text beats; model output is never a project patch. */
export function parseOutline(text: string): string[] {
  const beats = text
    .split(/\r\n?|\n/u)
    .map((s) =>
      s
        .trim()
        .replace(/^(?:[-*•]\s+|[0-9]{1,3}(?:\.(?![0-9])|[、)）])\s*)/u, '')
        .trim(),
    )
    .filter(Boolean)
  if (!beats.length || beats.some((b) => b.length > LIMITS.beat))
    throw new Error('大纲需包含非空节拍，每行最多 2000 个字符')
  return beats
}

function appendProse(body: string, text: string) {
  if (!body) return text.trim()
  const gap = /(?:\r?\n){2}$/u.test(body) ? '' : body.endsWith('\n') ? '\n' : '\n\n'
  return body + gap + text.trim()
}

/** Call only on explicit acceptance of a *finished* result matching the request ID. */
export function applyGeneration(
  project: Project,
  activeNodeId: string,
  plan: GenerationPlan,
  text: string,
): Project {
  if (!isGenerationCurrent(project, activeNodeId, plan))
    throw new Error('作品、章节或写作上下文已更改，请重新预览并生成。当前稿件未修改。')
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.includes('\u0000') ||
    /[\uD800-\uDFFF]/u.test(text)
  )
    throw new Error('生成结果为空或含无效字符，当前稿件未修改')
  if (text.length > GENERATION_LIMITS.result)
    throw new Error('生成结果超过 32000 个字符，当前稿件未修改')
  const node = requireNode(indexNodes(project), activeNodeId)
  const { task, selection } = plan.provenance
  if (task === 'outline') {
    const beats = [...node.beats, ...parseOutline(text)]
    if (beats.length > LIMITS.beats) throw new Error('追加后超过 128 个节拍，请先整理已有大纲')
    return updateNode(project, node.id, { beats }, 'before_ai')
  }
  const contentMd = selection
    ? node.contentMd.slice(0, selection.start) + text + node.contentMd.slice(selection.end)
    : appendProse(node.contentMd, text)
  if (contentMd.length > LIMITS.chapter)
    throw new Error('应用后超过单章 200000 字符上限，当前稿件未修改')
  return updateNode(project, node.id, { contentMd }, 'before_ai')
}
