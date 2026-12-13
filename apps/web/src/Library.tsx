import { ancestors, countNovelWords, LIMITS, type Project } from '@inkloom/core'
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Download,
  FileJson,
  FileText,
  FolderOpen,
  Library,
  Plus,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { download } from './files'
import { SettingsButton } from './Models'
import { Snapshots } from './Snapshots'
import type { Workspace } from './useManuscript'

export function Brand() {
  return (
    <span className="brand">
      <img width={34} height={34} src="/inkloom.svg" alt="" />
      <b>墨织</b>
      <small>INKLOOM</small>
    </span>
  )
}
export function Landing({
  compose,
  snapshots,
  create,
  importBook,
  demo,
  showShelf,
  hasBooks,
}: {
  compose: (idea: string) => void
  snapshots: () => void
  create: () => void
  importBook: () => void
  demo: () => void
  showShelf: () => void
  hasBooks: boolean
}) {
  const [idea, setIdea] = useState('')
  return (
    <div className="landing">
      <header>
        <Brand />
        <SettingsButton />
      </header>
      <main className="welcome">
        <section className="intro">
          <div className="kicker">
            <span /> AI 小说创作台
          </div>
          <h1>
            一个点子，
            <br />
            写成<em>一本书。</em>
          </h1>
          <p>
            输入故事创意，AI 自动拟定总纲、逐章写作。
            <br />
            你可以随时暂停，回到画布修改和导出。
          </p>
          <div className="idea-box">
            <textarea
              aria-label="故事创意"
              rows={3}
              maxLength={2000}
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              placeholder="例如：失物招领处收到了明天才会丢失的钥匙……"
            />
            <div>
              <small>确认前不会调用模型</small>
              <button type="button" className="btn primary" onClick={() => compose(idea)}>
                <Sparkles />
                一键创作
              </button>
            </div>
          </div>
          <div className="launch-actions">
            <button type="button" className="btn" onClick={create}>
              <Plus />
              新建作品
            </button>
            <button type="button" className="btn" onClick={importBook}>
              <Upload />
              导入项目备份
            </button>
          </div>
          {document.querySelector('meta[name="inkloom-session"]') && (
            <button type="button" className="text-link" onClick={snapshots}>
              <Library />
              从本机版本恢复
              <ChevronRight />
            </button>
          )}
          {hasBooks && (
            <button type="button" className="text-link" onClick={showShelf}>
              <Library />
              打开本地书架
              <ChevronRight />
            </button>
          )}
        </section>
        <section className="sample" aria-label="示例故事">
          <div className="sample-canvas">
            <div aria-hidden="true" className="sun" />
            <svg viewBox="0 0 500 360" className="demo-edges" aria-hidden="true">
              <path d="M190 180 C270 180 206 89 302 89" />
              <path d="M190 180 C270 180 206 271 302 271" strokeDasharray="5 6" />
            </svg>
            <div className="example-card opening">
              <span>01 · 开篇</span>
              <b>夜班</b>
              <p>港口的钟响了十三声。</p>
              <i />
            </div>
            <div className="example-card island">
              <span>02 · 主线</span>
              <b>上岛</b>
              <p>循着紫色船票登船。</p>
              <i />
            </div>
            <div className="example-card harbor">
              <span>02 · 另一种走向</span>
              <b>留港</b>
              <p>灯塔的蓝灯闪了三次。</p>
              <i />
            </div>
          </div>
          <div className="sample-footer">
            <div>
              <small>示例作品</small>
              <h2>雾港的第十三声</h2>
            </div>
            <button type="button" className="btn" onClick={demo}>
              体验示例
              <ArrowUpRight />
            </button>
          </div>
        </section>
      </main>
      <footer>稿件保存在此浏览器中。换设备或清理浏览器前，请先导出项目备份。</footer>
    </div>
  )
}
export function Dialog({
  title,
  close,
  children,
  wide = false,
  error = '',
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  error?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const panel = ref.current
    panel?.showModal()
    return () => panel?.close()
  }, [])
  return (
    <dialog
      className={wide ? 'modal wide' : 'modal'}
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div className="modal-head">
        <h2 id={id}>{title}</h2>
        <button className="icon" type="button" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="modal-content">
        {error && (
          <div role="alert" className="inline-error">
            {error}
          </div>
        )}
        {children}
      </div>
    </dialog>
  )
}
type BooksProps = {
  lib: Workspace
  close: () => void
  create: () => void
  compose: () => void
  importBook: () => void
}
export function Shelf({ lib, close, create, compose, importBook }: BooksProps) {
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void lib.refresh()
  }, [lib.refresh])
  return (
    <div className="stack">
      <div className="actions">
        <button type="button" className="btn primary" onClick={compose}>
          <Sparkles />
          一键创作
        </button>
        <button type="button" className="btn" onClick={create}>
          <Plus />
          新建作品
        </button>
        <button type="button" className="btn" onClick={importBook}>
          <Upload />
          导入项目备份
        </button>
      </div>
      <p className="muted">仅保存在当前浏览器和访问地址。切换设备前请先导出项目备份。</p>
      {lib.catalog.map((row) => (
        <button
          key={row.id}
          className="book-row"
          type="button"
          disabled={busy || row.id === lib.workspace?.project.id}
          onClick={async () => {
            setBusy(true)
            if (await lib.switchTo(row.id)) close()
            else setBusy(false)
          }}
        >
          <span className="book-icon">
            <BookOpen />
          </span>
          <span>
            <b>{row.title}</b>
            <small>
              {row.chapters} 章 ·{' '}
              {new Date(row.modified).toLocaleString('zh-CN', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </small>
          </span>
          {row.id === lib.workspace?.project.id ? <small>当前作品</small> : <ChevronRight />}
        </button>
      ))}
      <button
        type="button"
        className="text-link"
        onClick={async () => {
          if (await lib.openDemo()) close()
        }}
      >
        <FolderOpen />
        体验示例
      </button>
    </div>
  )
}
export function NewBook({ lib, close }: { lib: Workspace; close: () => void }) {
  const [title, setTitle] = useState('')
  const [synopsis, setSynopsis] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!title.trim() || busy) return
        setBusy(true)
        if (await lib.newBook(title.trim(), synopsis.trim())) close()
        else setBusy(false)
      }}
    >
      <label>
        作品名称
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={160}
          required
          placeholder="给你的故事起个名字"
        />
      </label>
      <label>
        故事简介（选填）
        <textarea
          value={synopsis}
          onChange={(e) => setSynopsis(e.target.value)}
          maxLength={10000}
          rows={4}
          placeholder="主角想要什么？什么改变了这一切？"
        />
      </label>
      <p className="muted">无需登录，创建后从「开篇」开始。</p>
      <button className="btn primary" type="submit" disabled={!title.trim() || busy}>
        创建作品
        <ChevronRight />
      </button>
    </form>
  )
}
export function Exports({
  project,
  lib,
  importBook,
  close,
}: {
  project: Project
  lib: Workspace
  importBook: () => void
  close: () => void
}) {
  const main = ancestors(project, project.mainHeadId)
  const large = new Blob([JSON.stringify(project)]).size > LIMITS.backup
  const saveReduced = () => {
    try {
      download(
        { ...project, nodes: project.nodes.map((n) => ({ ...n, versions: [] })) },
        'inkloom.json',
      )
    } catch {
      lib.setError('精简后仍超过 32 MiB 或数据异常，请先导出正文。')
    }
  }
  return (
    <div className="stack">
      <div className="summary-paper">
        <BookOpen />
        <div>
          <strong>{project.title}</strong>
          <small>
            主线 {main.length} 章，
            {main.reduce((w, n) => w + countNovelWords(n.contentMd), 0).toLocaleString('zh-CN')} 字
          </small>
        </div>
      </div>
      <div>
        <h3>导出主线正文</h3>
        <p className="muted">仅导出当前主线，其他分支和设定不会写入正文。</p>
      </div>
      <div className="fields">
        <button className="btn" type="button" onClick={() => lib.saveFile('txt')}>
          <FileText />
          导出 TXT
        </button>
        <button className="btn" type="button" onClick={() => lib.saveFile('md')}>
          <Download />
          导出 Markdown
        </button>
      </div>
      <hr />
      <div>
        <h3>整部作品备份</h3>
        <p className="muted">
          .inkloom.json
          包含所有分支、设定、状态与版本。导入时创建副本，不覆盖原稿。请妥善保管备份文件。
        </p>
      </div>
      <div className="fields">
        <button type="button" className="btn primary" onClick={() => lib.saveFile('inkloom.json')}>
          <FileJson />
          导出项目备份
        </button>
        <button type="button" className="btn" onClick={importBook}>
          <Upload />
          导入项目备份
        </button>
      </div>
      {large && (
        <div className="warning stack">
          <span>整部作品已超过 32 MiB。可不含旧版本导出全分支备份，本地历史不受影响。</span>
          <button type="button" className="btn" onClick={saveReduced}>
            精简备份（不含历史版本）
          </button>
        </div>
      )}
      <Snapshots
        project={project}
        onRestore={async (restored) => {
          if (await lib.restore(restored)) close()
        }}
      />
    </div>
  )
}
export function SearchBooks({ project, open }: { project: Project; open: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const matches = project.nodes.filter(
    (node) =>
      !q ||
      [node.title, node.summary, ...node.beats, node.contentMd].some((s) =>
        s.toLowerCase().includes(q),
      ),
  )
  return (
    <div className="stack">
      <label className="search-input">
        <Search />
        <input
          aria-label="搜索章节"
          type="search"
          placeholder="搜索章节标题、大纲或正文…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <p className="muted">{matches.length} 章匹配 · 含归档与探索分支</p>
      {matches.slice(0, 100).map((n) => {
        const at = n.contentMd.toLowerCase().indexOf(q)
        return (
          <button className="book-row" key={n.id} type="button" onClick={() => open(n.id)}>
            <span>
              <b>{n.title}</b>
              <small>
                {at >= 0
                  ? n.contentMd.slice(Math.max(0, at - 15), at + 60)
                  : n.summary || n.beats[0]}
              </small>
            </span>
            <small>
              {{ mainline: '主线', exploring: '探索', archived: '已归档' }[n.branchStatus]}
            </small>
          </button>
        )
      })}
      {matches.length > 100 && <p className="muted">先显示 100 条结果，可输入更具体的关键词。</p>}
    </div>
  )
}
