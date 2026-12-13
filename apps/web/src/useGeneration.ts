import {
  applyGeneration,
  buildGenerationPlan,
  type GenerationPlan,
  type GenerationTask,
  isGenerationCurrent,
  type Project,
  parseOutline,
  type StoryNode,
} from '@inkloom/core'
import type { AiRequest } from '@inkloom/shared'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  friendlyFailure,
  generate,
  type Provider,
  type ProviderId,
  readProviders,
} from './aiTransport'
import { nextId, type Workspace } from './useManuscript'

export type ProseRange = { start: number; end: number }
export type WriterInput = {
  lib: Workspace
  chapter: StoryNode
  project: Project
  selection: ProseRange | null
  readSelection: () => ProseRange | null
  onAccept: (task: GenerationTask) => void
}

function useProviders() {
  const [providers, setProviders] = useState<Provider[]>([])
  const [chosen, choose] = useState<ProviderId | null>(null)
  const [problem, setProblem] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    void readProviders(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setProviders(data)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setProblem(friendlyFailure(error))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [])
  const active =
    providers.find((p) => p.configured && p.id === chosen) ?? providers.find((p) => p.configured)
  return { providers, choose, active, loading, problem }
}

type Candidate = {
  request: AiRequest
  plan: GenerationPlan
  version: number
  selection: ProseRange | null
  original: string
}
type Stage = 'checking' | 'generating' | 'ready' | 'cancelled' | 'failed'
type Attempt = { source: Candidate; stage: Stage; text: string; problem: string; raw?: string }
const staleReason = '原稿、分支或选段已变化，草稿已过期。请丢弃后按新内容生成。'
const revisionReason =
  '作品在其他窗口已更新，或无法核对已保存版本。草稿已过期，请保存当前内容后刷新。'

export function useGeneration({
  lib,
  chapter,
  project,
  selection,
  readSelection,
  onAccept,
}: WriterInput) {
  const models = useProviders()
  const [task, setTask] = useState<GenerationTask>(selection ? 'rewrite' : 'continue')
  const [instruction, setInstruction] = useState('')
  const [requestId, setRequestId] = useState(nextId)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [grant, setGrant] = useState<Candidate | null>(null)
  const [invalid, setInvalid] = useState('')
  const [applying, setApplying] = useState(false)
  const operation = useRef<AbortController | null>(null)
  const range = task === 'rewrite' ? selection : null
  const provider = models.active?.id

  const prepared = useMemo(() => {
    try {
      if (task === 'rewrite' && !range) return { error: '在上方正文中选中要改写的一段文字。' }
      const plan = buildGenerationPlan(project, chapter.id, {
        task,
        instruction,
        requestId,
        ...(range ? { selection: range } : {}),
      })
      const original =
        task === 'rewrite'
          ? plan.preview.selectionText
          : task === 'outline'
            ? chapter.beats.join('\n')
            : chapter.contentMd.slice(-500)
      const candidate: Candidate | null = provider
        ? {
            request: { provider, ...plan.request },
            plan,
            version: lib.version,
            selection: range,
            original,
          }
        : null
      return { plan, candidate, original }
    } catch (error) {
      return {
        error:
          error instanceof Error && error.message.length < 200 && !error.message.startsWith('[')
            ? error.message
            : '内容过长或格式有误，请精简写作要求、设定或选段。',
      }
    }
  }, [project, chapter, task, instruction, requestId, range, provider, lib.version])

  const running = attempt?.stage === 'checking' || attempt?.stage === 'generating'
  const sourceAtStart = attempt?.source
  const stale = useMemo(
    () =>
      !!sourceAtStart &&
      (lib.version !== sourceAtStart.version ||
        range !== sourceAtStart.selection ||
        !isGenerationCurrent(project, chapter.id, sourceAtStart.plan)),
    [lib.version, range, project, chapter.id, sourceAtStart],
  )
  const blocked = invalid || (stale ? staleReason : '')
  const canSend =
    !!prepared.candidate && !blocked && !running && !applying && lib.status === 'saved'
  const approved = canSend && prepared.candidate === grant
  const stop = () => {
    operation.current?.abort()
    operation.current = null
  }
  useLayoutEffect(
    () => () => {
      operation.current?.abort()
    },
    [],
  )
  useLayoutEffect(() => {
    if (!stale) return
    operation.current?.abort()
    operation.current = null
    setInvalid(staleReason)
    setGrant(null)
    setApplying(false)
  }, [stale])

  function discard() {
    stop()
    setAttempt(null)
    setGrant(null)
    setInvalid('')
    setApplying(false)
    setRequestId(nextId())
  }
  function cancel() {
    stop()
    setAttempt((previous) =>
      previous
        ? { ...previous, stage: 'cancelled', problem: '已停止生成。未完成的草稿不会写入作品。' }
        : null,
    )
    setRequestId(nextId())
    setGrant(null)
  }
  async function verify(source: Candidate, control: AbortController) {
    const saved = await lib.verifyVersion(source.version)
    if (control.signal.aborted || operation.current !== control) return false
    if (!saved || (source.selection && source.selection !== readSelection())) {
      setInvalid(!saved ? revisionReason : staleReason)
      setGrant(null)
      return false
    }
    return true
  }

  async function submit() {
    if (!approved || !grant || operation.current) return
    const source = grant
    const control = new AbortController()
    operation.current = control
    setGrant(null)
    setAttempt({ source, stage: 'checking', text: '', problem: '' })
    try {
      if (!(await verify(source, control))) return
      setAttempt({ source, stage: 'generating', text: '', problem: '' })
      const text = await generate(source.request, control.signal, (partial) => {
        if (operation.current === control && !control.signal.aborted)
          setAttempt({ source, stage: 'generating', text: partial, problem: '' })
      })
      if (operation.current === control && !control.signal.aborted) {
        if (source.request.task === 'rewrite' && text === source.original) {
          setAttempt({
            source,
            stage: 'failed',
            text,
            problem: '返回文字与原选段完全相同，无需替换。',
          })
          return
        }
        let preview = source.request.task === 'continue' ? text.trim() : text
        if (source.request.task === 'outline') {
          try {
            preview = parseOutline(text).join('\n')
          } catch {
            setAttempt({
              source,
              stage: 'failed',
              text,
              problem: '未返回有效的节拍列表，请调整要求后重试。',
            })
            return
          }
        }
        setAttempt({ source, stage: 'ready', text: preview, raw: text, problem: '' })
      }
    } catch (error) {
      if (operation.current === control && !control.signal.aborted)
        setAttempt((previous) =>
          previous ? { ...previous, stage: 'failed', problem: friendlyFailure(error) } : null,
        )
    } finally {
      if (operation.current === control) {
        operation.current = null
        setRequestId(nextId())
      }
    }
  }
  async function accept() {
    if (operation.current || blocked || !attempt || attempt.stage !== 'ready') return
    const { source, text } = attempt
    const control = new AbortController()
    operation.current = control
    setApplying(true)
    try {
      if (!(await verify(source, control))) return
      if (lib.change((p) => applyGeneration(p, chapter.id, source.plan, attempt.raw ?? text))) {
        onAccept(source.request.task)
      } else setInvalid('草稿无法写入。请检查正文或大纲长度，原文未改变。')
    } finally {
      if (operation.current === control) {
        operation.current = null
        setApplying(false)
      }
    }
  }

  return {
    task,
    setTask,
    instruction,
    setInstruction,
    models,
    attempt,
    prepared,
    busy: running && !blocked,
    approved,
    canSend,
    applying,
    blocked,
    authorize: (allowed: boolean) => setGrant(allowed ? (prepared.candidate ?? null) : null),
    submit,
    cancel,
    accept,
    discard,
  }
}
