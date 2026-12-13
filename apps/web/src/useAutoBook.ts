import {
  AUTO_LIMITS,
  type AutoPlan,
  acceptAutoStep,
  autoBudget,
  buildAutoStep,
  createAutoProject,
  type Project,
  pauseAutoProject,
  resumeAutoProject,
  reviseAutoPlan,
  undoAutoPlan,
} from '@inkloom/core'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { friendlyFailure, GenerationFailure, generate } from './aiTransport'
import { useProviders } from './Models'
import { nextId, type Workspace } from './useManuscript'

export type AutoEntry = { idea: string; resumeId?: string }
const planError = '总纲不符合作品要求。请检查创意与章节数后重试。'

function explain(error: unknown, fallback: string) {
  if (error instanceof GenerationFailure) return friendlyFailure(error)
  return error instanceof Error &&
    error.message.length < 150 &&
    /^[\u4e00-\u9fff]/u.test(error.message)
    ? error.message
    : fallback
}

export function useAutoBook(lib: Workspace, entry: AutoEntry) {
  const [id] = useState(() => entry.resumeId ?? nextId())
  const linked = lib.workspace?.project.id === id ? lib.workspace.project : null
  const [spec, changeSpec] = useState({
    premise: entry.idea,
    title: '',
    genre: '',
    count: String(AUTO_LIMITS.defaultChapters),
    words: String(AUTO_LIMITS.defaultWords),
  })
  const [review, setReview] = useState(false)
  const [nonce, setNonce] = useState(nextId)
  const models = useProviders()
  const configId = models.active?.configId
  const provider = models.active?.id
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [saving, setSaving] = useState(false)
  const [stage, setStage] = useState('')
  const [partial, setPartial] = useState('')
  const [problem, setProblem] = useState('')
  const [editing, setEditing] = useState(false)
  const operation = useRef<AbortController | null>(null)
  useLayoutEffect(
    () => () => {
      operation.current?.abort()
    },
    [],
  )

  const prepared = useMemo(() => {
    try {
      if (linked?.autopilot?.status === 'complete') return {}
      if (!linked) {
        if (entry.resumeId) return { error: '找不到要继续的作品。' }
        if (!spec.premise.trim()) return {}
        const count = Number(spec.count)
        const words = Number(spec.words)
        if (!Number.isInteger(count) || count < 1 || count > AUTO_LIMITS.chapters)
          return { error: '章节数需为 1 至 10 的整数。' }
        if (
          !Number.isInteger(words) ||
          words < AUTO_LIMITS.minWords ||
          words > AUTO_LIMITS.maxWords
        )
          return { error: '每章目标字数需为 300 至 1800 的整数。' }
      }
      const project = linked
        ? resumeAutoProject(linked)
        : createAutoProject({
            id,
            premise: spec.premise.trim(),
            title: spec.title.trim(),
            genre: spec.genre.trim(),
            chapterCount: Number(spec.count),
            targetWords: Number(spec.words),
          })
      const step = buildAutoStep(project, nonce)
      const stopAfterPlan = review && !project.autopilot?.plan
      const budget = autoBudget(project)
      const request = provider && configId ? { ...step.request, provider, configId } : null
      const candidate = request
        ? {
            project,
            request,
            stopAfterPlan,
            prior: linked,
            limit: stopAfterPlan ? 1 : budget.remainingRequests,
          }
        : null
      return { project, step, budget, candidate, stopAfterPlan }
    } catch (error) {
      return { error: explain(error, '无法准备自动创作，请检查待写章节、总纲和字数。') }
    }
  }, [entry.resumeId, id, spec, linked, nonce, review, provider, configId])
  const [grant, setGrant] = useState<NonNullable<typeof prepared.candidate> | null>(null)
  const canStart =
    !!prepared.candidate && !running && !saving && !editing && (!linked || lib.status === 'saved')
  const approved = canStart && grant === prepared.candidate

  function pause() {
    operation.current?.abort()
    setStopping(true)
    setStage('正在暂停并保留断点…')
  }

  async function begin() {
    if (!approved || !grant || operation.current) return
    const approvedBatch = grant
    const control = new AbortController()
    operation.current = control
    const signal = control.signal
    setRunning(true)
    setGrant(null)
    setProblem('')
    setPartial('')
    setStage('正在保存起点…')
    let book: Project | null = null
    try {
      if (!approvedBatch.prior) {
        if (!(await lib.switchTo(approvedBatch.project)) || !(await lib.flush()))
          throw new Error('新作品尚未保存，未发出创作请求。请检查本地书架。')
      }
      book = await lib.savedProject(id)
      if (approvedBatch.prior && book !== approvedBatch.prior)
        throw new Error('书稿在确认后发生变化，请重新核对。')
      if (approvedBatch.prior) book = await lib.checkpoint(book, resumeAutoProject(book))
      const { provider, configId } = approvedBatch.request
      for (let index = 0; index < approvedBatch.limit; index++) {
        signal.throwIfAborted()
        const first = index === 0
        const step = buildAutoStep(book, first ? approvedBatch.request.requestId : nextId())
        const request = { ...step.request, provider, configId }
        if (first && JSON.stringify(request) !== JSON.stringify(approvedBatch.request))
          throw new Error('请求内容发生变化，请重新确认。')
        const planning = step.request.task === 'plan'
        setStage(planning ? '正在构思总纲…' : `正在写第 ${(step.chapterIndex ?? 0) + 1} 章…`)
        setPartial('')
        const text = await generate(request, signal, (chunk) => {
          if (!signal.aborted)
            setPartial(
              planning ? `已收到 ${chunk.length} 个字符，正在核对结构…` : chunk.slice(-1200),
            )
        })
        signal.throwIfAborted()
        if (book !== (await lib.savedProject(id))) throw new Error('作品已经改变。')
        signal.throwIfAborted()
        const next = acceptAutoStep(book, step, text)
        if (next === book) throw new Error('当前步骤已完成，请刷新进度。')
        setStage('正在保存断点…')
        book = await lib.checkpoint(book, next)
        setPartial('')
        if (book.autopilot?.status === 'complete') break
      }
    } catch (error) {
      if (!signal.aborted)
        setProblem(
          explain(error, book?.autopilot?.plan ? '本章生成未完成，已保留此前进度。' : planError),
        )
    } finally {
      // An interrupted stream is never applied. Checkpoints only contain full,
      // validated planning or chapter results, not API credentials or grants.
      if (book && book.autopilot?.status !== 'complete' && book.autopilot?.status !== 'paused') {
        try {
          if (book === (await lib.savedProject(id)))
            await lib.checkpoint(book, pauseAutoProject(book))
        } catch (error) {
          setProblem(explain(error, '保存断点失败，请先备份书稿。'))
        }
      }
      if (operation.current === control) {
        operation.current = null
        setPartial('')
        setStage('')
        setRunning(false)
        setStopping(false)
        setNonce(nextId())
      }
    }
  }
  async function revise(newPlan?: AutoPlan) {
    if (!linked || running || saving) return
    setSaving(true)
    setGrant(null)
    setProblem('')
    try {
      const book = await lib.savedProject(id)
      if (book !== linked) throw new Error('作品已经改变，请重新核对。')
      const paused = book.autopilot?.status === 'paused' ? book : pauseAutoProject(book)
      const next = newPlan ? reviseAutoPlan(paused, newPlan) : undoAutoPlan(paused)
      await lib.checkpoint(book, next)
      setEditing(false)
      setNonce(nextId())
    } catch (error) {
      setProblem(explain(error, '总纲未保存，请核对书名、梗概、规则和章节。'))
    } finally {
      setSaving(false)
    }
  }
  return {
    models,
    spec,
    changeSpec,
    linked,
    prepared,
    review,
    setReview,
    approved,
    canStart,
    authorize: (allowed: boolean) => setGrant(allowed ? (prepared.candidate ?? null) : null),
    begin,
    pause,
    running,
    stopping,
    saving,
    stage,
    partial,
    problem,
    edit: (value: boolean) => {
      setGrant(null)
      setEditing(value)
      setProblem('')
    },
    editing,
    revise,
  }
}
