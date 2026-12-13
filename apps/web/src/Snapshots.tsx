import { backupProject, type Project, parseBackup } from '@inkloom/core'
import { useCallback, useEffect, useId, useRef, useState } from 'react'

type Item = {
  id: number
  title: string
  projectId: string
  savedAt: string
  nodeCount: number
}

type Page = { items: Item[]; next: number | null }
const endpoint = '/api/v1/snapshots'

function validItem(value: unknown): value is Item {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    Number.isSafeInteger(row.id) &&
    typeof row.title === 'string' &&
    typeof row.projectId === 'string' &&
    typeof row.savedAt === 'string' &&
    Number.isFinite(Date.parse(row.savedAt)) &&
    Number.isSafeInteger(row.nodeCount)
  )
}

function readPage(value: unknown): Page {
  const data = value as Partial<Page> | null
  if (
    !Array.isArray(data?.items) ||
    !data.items.every(validItem) ||
    !(data.next === null || Number.isSafeInteger(data.next))
  )
    throw new Error('无法读取版本目录，请重试。')
  return { items: data.items, next: data.next ?? null }
}

function apiError(status: number) {
  if (status === 403) return '本机服务已重启。请先下载项目备份，再刷新页面。'
  if (status === 404) return '找不到该版本，请刷新版本列表。'
  if (status === 413) return '作品超过 32 MiB，无法保存为本机版本。'
  if (status === 422) return '作品未通过校验，未写入本机版本。'
  return '本机版本库暂不可用，请先下载项目备份。'
}

async function request(session: string, url: string, signal: AbortSignal, json?: string) {
  const options: RequestInit = {
    signal,
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'X-Inkloom-Session': session },
  }
  if (json !== undefined) {
    options.method = 'POST'
    options.body = json
    options.headers = { 'X-Inkloom-Session': session, 'Content-Type': 'application/json' }
  }
  const response = await fetch(url, options).catch(() => {
    throw new Error(apiError(0))
  })
  if (!response.ok) throw new Error(apiError(response.status))
  return response
}

async function page(session: string, before: number | null, signal: AbortSignal) {
  const response = await request(
    session,
    before === null ? endpoint : `${endpoint}?before=${before}`,
    signal,
  )
  return readPage(await response.json())
}

type Props = { project?: Project; onRestore: (project: Project) => void | Promise<void> }

/** Vite/browser mode deliberately has no HTTP fallback and makes no probe requests. */
export function Snapshots(props: Props) {
  const session = document.querySelector<HTMLMetaElement>('meta[name="inkloom-session"]')?.content
  return session ? (
    <ArchivePanel key={props.project?.id ?? 'restore'} {...props} session={session} />
  ) : null
}

function ArchivePanel({ project, onRestore, session }: Props & { session: string }) {
  const control = useId()
  const current = useRef<AbortController | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const run = useCallback(async (action: (signal: AbortSignal) => Promise<void>) => {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action(controller.signal)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : apiError(0))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }, [])

  const load = useCallback(
    (before: number | null) =>
      run(async (signal) => {
        const response = await page(session, before, signal)
        if (signal.aborted) return
        setItems((existing) =>
          before === null
            ? response.items
            : [
                ...existing,
                ...response.items.filter((item) => !existing.some((row) => row.id === item.id)),
              ],
        )
        setNext(response.next)
        if (before === null) setSelected('')
      }),
    [run, session],
  )

  useEffect(() => {
    void load(null)
    return () => current.current?.abort()
  }, [load])

  function save() {
    const source = project
    if (!source) return
    void run(async (signal) => {
      const response = await request(session, endpoint, signal, backupProject(source))
      const result: unknown = await response.json()
      if (signal.aborted) return
      if (
        !result ||
        typeof result !== 'object' ||
        !('snapshot' in result) ||
        !validItem(result.snapshot)
      ) {
        throw new Error('无法确认是否已保存，请刷新版本列表。')
      }
      const item = result.snapshot
      setItems((rows) => [item, ...rows.filter((row) => row.id !== item.id)])
      setSelected(String(item.id))
      setMessage(
        response.status === 201 ? '已保存到本机版本库。' : '内容与已有版本相同，未重复保存。',
      )
    })
  }

  function restore() {
    const item = items.find((row) => String(row.id) === selected)
    if (!item) return
    void run(async (signal) => {
      const response = await request(session, `${endpoint}/${item.id}`, signal)
      const recovered = parseBackup(await response.text())
      if (signal.aborted) return
      if (
        recovered.id !== item.projectId ||
        recovered.title !== item.title ||
        recovered.nodes.length !== item.nodeCount
      ) {
        throw new Error('版本信息不匹配，未恢复。请刷新版本列表。')
      }
      await onRestore(recovered)
    })
  }

  return (
    <section className="stack" aria-label="本机版本库" aria-busy={busy}>
      <strong>本机版本库</strong>
      <span className="muted">
        {project ? '手动保存当前作品的全部分支。' : '从已保存的版本恢复副本。'}
        此电脑上的本机服务以明文存储，不能代替异地备份。
      </span>
      <div className="fields">
        {project && (
          <button type="button" className="btn" onClick={save} disabled={busy}>
            保存本机版本
          </button>
        )}
        <button type="button" className="btn" onClick={() => void load(null)} disabled={busy}>
          刷新版本列表
        </button>
      </div>
      {items.length ? (
        <>
          <label htmlFor={control}>选择要恢复的版本（所有作品）</label>
          <select
            id={control}
            style={{ minWidth: 0, width: '100%' }}
            value={selected}
            disabled={busy}
            onChange={(event) => setSelected(event.currentTarget.value)}
          >
            <option value="">选择版本，原作不会被覆盖</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title} · {item.nodeCount} 章 ·{' '}
                {new Date(item.savedAt).toLocaleString('zh-CN')} · #{item.id}
              </option>
            ))}
          </select>
          <div className="fields">
            <button type="button" className="btn" disabled={busy || !selected} onClick={restore}>
              恢复为新作品
            </button>
            {next !== null && (
              <button type="button" className="btn" disabled={busy} onClick={() => void load(next)}>
                加载更早版本
              </button>
            )}
          </div>
        </>
      ) : (
        !busy && !error && <span className="muted">尚无本机版本。</span>
      )}
      <span role="status" className="muted">
        {busy ? '正在访问本机版本库…' : message}
      </span>
      {error && <span role="alert">{error}</span>}
    </section>
  )
}
