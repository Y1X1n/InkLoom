import {
  createDemoProject,
  createProject,
  type NodePatch,
  type Project,
  updateNode,
  validateProject,
} from '@inkloom/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { download, type OutputType, readBackup } from './files'
import {
  listBooks,
  type Manuscript,
  RevisionConflict,
  readBook,
  rememberChapter,
  type Summary,
  writeBook,
} from './storage'

export type SaveState = 'saved' | 'editing' | 'saving' | 'failed' | 'conflict'
export const nextId = () => crypto.randomUUID()
type Transform = (project: Project) => Project
export type Change = (fn: Transform, select?: string) => boolean
const saveError = '本地保存失败。请先导出备份，再检查浏览器存储权限或空间。'
type Draft = { id: string; patch: NodePatch }

// A draft is per-book and per-node. Only checkpoint changes at save boundaries;
// never append a chapter snapshot on each individual IME keystroke.
export function useManuscript() {
  const [workspace, setWorkspace] = useState<Manuscript | null>(null)
  const [loading, setLoading] = useState(true)
  const [catalog, setCatalog] = useState<Summary[]>([])
  const [error, setError] = useState('')
  const [status, setStatus] = useState<SaveState>('saved')
  const current = useRef<Manuscript | null>(null)
  const draft = useRef<Draft | null>(null)
  const changed = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<Promise<boolean>>(Promise.resolve(true))
  const loadingBook = useRef(false)
  const conflict = useRef(false)
  const sequence = useRef(0)
  const [version, setVersion] = useState(0)
  const [checks, setChecks] = useState(0)
  const advance = useCallback(() => {
    sequence.current += 1
    setVersion(sequence.current)
  }, [])

  // A model request is pinned to a saved revision, not merely matching prose.
  // Check the browser store too: another tab may have advanced the same book.
  const verifyVersion = useCallback(async (expected: number) => {
    const book = current.current
    const ready = () =>
      sequence.current === expected &&
      !changed.current &&
      !conflict.current &&
      !loadingBook.current &&
      !draft.current &&
      current.current === book
    if (!book || !ready()) return false
    setChecks((n) => n + 1)
    try {
      const saved = await readBook(book.project.id).catch(() => null)
      return ready() && saved?.revision === book.revision
    } finally {
      setChecks((n) => n - 1)
    }
  }, [])

  const publish = useCallback((book: Manuscript) => {
    current.current = book
    setWorkspace({ ...book })
  }, [])
  const report = useCallback((caught: unknown) => {
    const reason = caught instanceof Error ? caught.message : ''
    setError(
      reason && reason.length < 180 && !reason.startsWith('[')
        ? reason
        : '内容未通过校验，请检查名称、长度或项目结构。',
    )
  }, [])
  const materialize = useCallback((): Manuscript | null => {
    const book = current.current
    const entry = draft.current
    if (!book || !entry) return book
    const patch = { ...entry.patch }
    if (patch.title !== undefined) patch.title = patch.title.trim() || '未命名章节'
    const next = { ...book, project: updateNode(book.project, entry.id, patch, 'autosave') }
    draft.current = null
    publish(next)
    return next
  }, [publish])

  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current)
    if (!current.current || (!changed.current && !draft.current)) return pending.current
    if (conflict.current) return Promise.resolve(false)
    let snapshot: Manuscript | null
    try {
      snapshot = materialize()
    } catch (caught) {
      report(caught)
      setStatus('failed')
      return Promise.resolve(false)
    }
    if (!snapshot) return Promise.resolve(true)
    const stamp = sequence.current
    const saved = snapshot
    setStatus('saving')
    const write = async () => {
      const now = current.current
      if (!now || saved.project.id !== now.project.id || conflict.current) return false
      if (!changed.current) return true
      try {
        const summary = await writeBook({ ...saved, revision: now.revision })
        const live = current.current
        if (!live || live.project.id !== saved.project.id) return false
        live.revision = now.revision + 1
        setCatalog((prev) => [summary, ...prev.filter((b) => b.id !== summary.id)])
        if (stamp === sequence.current) {
          changed.current = false
          setStatus('saved')
        }
        return true
      } catch (caught) {
        if (saved.project.id !== current.current?.project.id) return false
        conflict.current = caught instanceof RevisionConflict
        setStatus(conflict.current ? 'conflict' : 'failed')
        setError(
          conflict.current
            ? '其他窗口已更新这部作品。当前草稿未覆盖原稿，请另存为副本。'
            : saveError,
        )
        return false
      }
    }
    pending.current = pending.current.then(write, write)
    return pending.current
  }, [materialize, report])
  const mark = useCallback(
    (now = false) => {
      advance()
      changed.current = true
      window.clearTimeout(timer.current)
      if (conflict.current) return
      setStatus('editing')
      if (now) void flush()
      else timer.current = window.setTimeout(() => void flush(), 1500)
    },
    [advance, flush],
  )
  const edit = useCallback(
    (patch: NodePatch, chapterId?: string, projectId?: string) => {
      const book = current.current
      // A closing TipTap instance can finish an IME transaction after navigation.
      if (
        !book ||
        (chapterId && chapterId !== book.selectedId) ||
        (projectId && projectId !== book.project.id)
      )
        return
      const id = book.selectedId
      const merged = { ...draft.current?.patch, ...patch }
      draft.current = { id, patch: merged }
      const nodes = book.project.nodes.map((n) =>
        n.id === id
          ? {
              ...n,
              ...Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined)),
            }
          : n,
      )
      setWorkspace({ ...book, project: { ...book.project, nodes } })
      mark()
    },
    [mark],
  )
  const change: Change = useCallback(
    (fn: Transform, select?: string) => {
      try {
        const book = materialize()
        if (!book) return false
        const project = fn(book.project)
        const requested = select ?? book.selectedId
        const selectedId = project.nodes.some((n) => n.id === requested)
          ? requested
          : project.mainHeadId
        publish({ ...book, project, selectedId })
        mark(true)
        return true
      } catch (caught) {
        report(caught)
        return false
      }
    },
    [materialize, mark, publish, report],
  )
  const select = useCallback(
    (id: string) => {
      try {
        const book = materialize()
        if (!book?.project.nodes.some((n) => n.id === id)) return
        if (book.selectedId !== id) advance()
        publish({ ...book, selectedId: id })
        if (changed.current) void flush()
        else void rememberChapter(book.project.id, id).catch(() => setError(saveError))
      } catch (caught) {
        report(caught)
      }
    },
    [advance, materialize, publish, flush, report],
  )

  const switchTo = useCallback(
    async (target: string | Project, copy = false, automaticCopy = false) => {
      if (loadingBook.current) return false
      loadingBook.current = true
      try {
        // Never switch out from under input entered during either a save or a read.
        const before = sequence.current
        if (!copy && changed.current && !(await flush())) return false
        const loaded =
          typeof target === 'string'
            ? await readBook(target)
            : {
                project: validateProject(target),
                revision: 0,
                selectedId: target.mainHeadId,
                automaticCopy,
              }
        if (!loaded) throw new Error('这部作品不在本地书架中。请重新载入书架。')
        if (before !== sequence.current) {
          setError('切换时有新的编辑，请保存后再试。')
          return false
        }
        window.clearTimeout(timer.current)
        draft.current = null
        conflict.current = false
        setError('')
        setStatus('saved')
        changed.current = false
        advance()
        publish(loaded)
        if (!loaded.revision) mark(true)
        else
          void rememberChapter(loaded.project.id, loaded.selectedId).catch(() =>
            setError(saveError),
          )
        return true
      } catch (caught) {
        report(caught)
        return false
      } finally {
        loadingBook.current = false
      }
    },
    [advance, flush, publish, mark, report],
  )
  const restore = useCallback(
    (original: Project, copy = false) => {
      const project = {
        ...original,
        id: nextId(),
        // A checkpoint is bound to the exact title in its approved plan. Mark
        // restored copies in the shelf only; never change the signed-off material.
        title: original.autopilot ? original.title : `${original.title.slice(0, 155)}（副本）`,
      }
      return switchTo(project, copy, !!original.autopilot)
    },
    [switchTo],
  )
  const saveCopy = useCallback(async () => {
    try {
      const book = materialize()
      if (book) await restore(book.project, true)
    } catch (caught) {
      report(caught)
    }
  }, [materialize, report, restore])
  const loadFile = useCallback(
    async (file: File) => {
      try {
        return await restore(await readBackup(file))
      } catch (caught) {
        report(caught)
        return false
      }
    },
    [report, restore],
  )
  const newBook = useCallback(
    async (title: string, synopsis: string) => {
      try {
        return await switchTo(createProject({ id: nextId(), title, synopsis }))
      } catch (caught) {
        report(caught)
        return false
      }
    },
    [switchTo, report],
  )
  const openDemo = useCallback(async () => {
    try {
      return await switchTo(createDemoProject(nextId()))
    } catch (caught) {
      report(caught)
      return false
    }
  }, [switchTo, report])
  const saveFile = useCallback(
    (format: OutputType) => {
      try {
        const book = materialize()
        if (book) download(book.project, format)
      } catch (caught) {
        report(caught)
      }
    },
    [materialize, report],
  )
  const refresh = useCallback(
    () =>
      listBooks()
        .then(setCatalog)
        .catch(() => setError(saveError)),
    [],
  )
  useEffect(() => {
    let active = true
    void Promise.allSettled([listBooks(), readBook()])
      .then(([list, book]) => {
        if (!active) return
        // A damaged last-opened manuscript must not hide other, readable books.
        if (list.status === 'fulfilled') setCatalog(list.value)
        if (book.status === 'fulfilled' && book.value) publish(book.value)
        if (list.status === 'rejected')
          setError('无法打开本地书架。可新建作品或导入备份，请及时另存文件。')
        else if (book.status === 'rejected')
          setError('上次打开的作品无法读取。可切换书架中的其他作品，或从备份恢复。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [publish])
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (changed.current) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    const hide = () => {
      if (document.visibilityState === 'hidden' && changed.current) void flush()
    }
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void flush()
      }
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('beforeunload', leave)
    window.addEventListener('keydown', key)
    return () => {
      window.clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('beforeunload', leave)
      window.removeEventListener('keydown', key)
    }
  }, [flush])
  // A whole-book run may advance only after each local checkpoint is durable.
  // Do not start the next paid request from a divergent or unsaved revision.
  const savedProject = useCallback(
    async (id: string) => {
      const book = current.current
      if (!book || book.project.id !== id || !(await verifyVersion(sequence.current)))
        throw new Error('无法确认本地存档，或其他窗口已更新作品。请先核对原稿，再继续。')
      return book.project
    },
    [verifyVersion],
  )
  const checkpoint = useCallback(
    async (prior: Project, next: Project) => {
      const progress = next.autopilot
      if (
        !progress ||
        next.id !== prior.id ||
        current.current?.project !== prior ||
        draft.current ||
        conflict.current ||
        changed.current
      )
        throw new Error('书稿已变化，未写入本次结果。请核对版本。')
      const index = Math.max(0, progress.completed - 1)
      if (!change(() => next, next.nodes[index]?.id ?? next.mainHeadId) || !(await flush()))
        throw new Error('本地保存失败，已停止请求。请先备份作品。')
      return savedProject(next.id)
    },
    [change, flush, savedProject],
  )
  return {
    savedProject,
    checkpoint,
    workspace,
    version,
    verifyVersion,
    checking: checks > 0,
    loading,
    catalog,
    error,
    setError,
    status,
    edit,
    select,
    change,
    flush,
    switchTo,
    newBook,
    openDemo,
    saveCopy,
    saveFile,
    loadFile,
    restore,
    refresh,
  }
}
export type Workspace = ReturnType<typeof useManuscript>
