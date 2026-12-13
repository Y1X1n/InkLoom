import {
  addNode,
  ancestors,
  deleteNode,
  forkNode,
  type Project,
  promote,
  type StoryNode,
  undoPromote,
} from '@inkloom/core'
import {
  Archive,
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FilePlus2,
  Flag,
  GitBranch,
  List,
  Network,
  PanelLeft,
  PenLine,
  Play,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AutoStudio } from './AutoStudio'
import { Bible } from './Bible'
import { Canvas } from './Canvas'
import { Editor } from './Editor'
import { chapterOrder, labels, words } from './graph'
import { Brand, Dialog, Exports, Landing, NewBook, SearchBooks, Shelf } from './Library'
import { SettingsButton } from './Models'
import { Snapshots } from './Snapshots'
import type { AutoEntry } from './useAutoBook'
import { nextId, useManuscript, type Workspace } from './useManuscript'

type Overlay = 'snapshots' | 'shelf' | 'new' | 'search' | 'bible' | 'export' | 'delete'
type Mode = 'directory' | 'map' | 'write'
const overlayTitles = {
  snapshots: '从本机版本恢复',
  shelf: '本地书架',
  new: '新建作品',
  search: '查找章节',
  bible: '设定库',
  export: '导出与备份',
  delete: '删除本章？',
}
type ShelfItem = { project: Project; current: string; open: (id: string) => void }
function Directory({ project, current, open }: ShelfItem) {
  const order = chapterOrder(project.nodes)
  const main = order.filter((e) => e.node.branchStatus === 'mainline')
  const others = order.filter((e) => e.node.branchStatus !== 'mainline')
  const total = main.reduce((value, row) => value + words(row.node), 0)
  const section = (title: string, items: typeof order) => (
    <div className="chapter-group">
      <h3>
        {title}
        <span>{items.length}</span>
      </h3>
      {items.map(({ node, depth }) => (
        <button
          type="button"
          key={node.id}
          className={`chapter-link ${node.branchStatus}`}
          aria-current={current === node.id ? 'page' : undefined}
          aria-label={`打开章节：${node.title}`}
          title={node.title}
          onClick={() => open(node.id)}
        >
          <span className="chapter-index">
            {node.branchStatus === 'mainline' ? (
              String(depth).padStart(2, '0')
            ) : node.branchStatus === 'archived' ? (
              <Archive />
            ) : (
              <GitBranch />
            )}
          </span>
          <span>
            {node.title || '未命名章节'}
            <small>
              {node.branchStatus !== 'mainline' ? `${labels[node.branchStatus]} · ` : ''}
              {words(node)} 字
            </small>
          </span>
          {(node.pendingDelta || node.consistencyStatus !== 'clean') && (
            <i title={node.pendingDelta ? '有待确认变更' : '待检查状态'} />
          )}
        </button>
      ))}
    </div>
  )
  return (
    <aside className="directory" aria-label="章节目录">
      <div className="directory-summary">
        <div>章节目录</div>
        <small>
          主线 {main.length} 章 · {total.toLocaleString('zh-CN')} 字
        </small>
      </div>
      <nav aria-label="作品章节">
        {section('主线', main)}
        {section('分支与归档', others)}
        {!others.length && <p className="empty-note">试试「新建分支」，为当前章节写另一个后续。</p>}
      </nav>
    </aside>
  )
}
function Notice({ lib }: { lib: Workspace }) {
  const unresolved = lib.status === 'conflict' || lib.status === 'failed'
  return (
    <div role="alert" className="notice">
      <span>{lib.error}</span>
      {unresolved && lib.workspace && (
        <>
          <button type="button" className="btn" onClick={() => void lib.saveCopy()}>
            另存为副本
          </button>
          <button type="button" className="btn" onClick={() => lib.saveFile('inkloom.json')}>
            导出项目备份
          </button>
        </>
      )}
      <button className="icon" type="button" onClick={() => lib.setError('')} aria-label="关闭提示">
        <X />
      </button>
    </div>
  )
}
function BranchActions({
  lib,
  project,
  node,
  open,
  remove,
}: {
  lib: Workspace
  project: Project
  node: StoryNode
  open: (id: string) => void
  remove: () => void
}) {
  const leaf = !project.nodes.some((n) => n.parentId === node.id)
  const isMain = node.branchStatus === 'mainline'
  const add = (fork: boolean) => {
    const id = nextId()
    const depth = ancestors(project, node.id).length + 1
    const child = {
      id,
      title: fork
        ? '分支 ' +
          (1 +
            project.nodes.filter((s) => s.parentId === node.id && s.branchStatus !== 'mainline')
              .length)
        : `第 ${depth} 章`,
    }
    if (
      lib.change(
        (p) => (fork ? forkNode(p, node.id, child) : addNode(p, { ...child, parentId: node.id })),
        id,
      )
    )
      open(id)
  }
  return (
    <div className="branch-actions">
      <button
        className="btn small primary"
        type="button"
        onClick={() => add(false)}
        title={project.mainHeadId === node.id ? '沿主线向后写一章' : '从这里继续，保留为探索分支'}
      >
        <FilePlus2 />
        续写一章
      </button>
      <button className="btn small" type="button" onClick={() => add(true)}>
        <GitBranch />
        新建分支
      </button>
      {!isMain && (
        <button
          type="button"
          className="btn small highlight"
          onClick={() => lib.change((p) => promote(p, node.id))}
        >
          <Flag />
          采纳为主线
        </button>
      )}
      {!!project.promotions.length && (
        <button
          type="button"
          className="btn small"
          onClick={() => lib.change(undoPromote)}
          title="恢复上一次主线路径"
        >
          <Undo2 />
          撤销主线切换
        </button>
      )}
      {node.parentId && leaf && (
        <button
          className="icon danger"
          type="button"
          title="删除本章"
          aria-label="删除本章"
          onClick={remove}
        >
          <Trash2 />
        </button>
      )}
    </div>
  )
}

export function App() {
  const lib = useManuscript()
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const [automatic, setAutomatic] = useState<AutoEntry | null>(null)
  const [mode, setMode] = useState<Mode>('write')
  const [focus, setFocus] = useState(false)
  const [hideList, setHideList] = useState(false)
  const [showArchived, setArchived] = useState(true)
  const project = lib.workspace?.project
  const displayTitle = lib.workspace?.automaticCopy ? `${project?.title}（副本）` : project?.title
  const chapter = project?.nodes.find((n) => n.id === lib.workspace?.selectedId)
  const file = useRef<HTMLInputElement>(null)
  const close = () => setOverlay(null)
  const create = () => setOverlay('new')
  function compose(idea = '') {
    close()
    setAutomatic({ idea })
  }
  async function resume() {
    if (!project?.autopilot || !(await lib.flush())) return
    setAutomatic({ idea: project.autopilot.spec.premise, resumeId: project.id })
  }
  const importBook = () => file.current?.click()
  const open = (id: string) => {
    lib.select(id)
    setMode('write')
    close()
  }
  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (event.isComposing || overlay || document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') setFocus(false)
      if (project && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOverlay('search')
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [overlay, project])
  if (lib.loading)
    return (
      <div className="startup">
        <Brand />
        正在整理书架…
      </div>
    )
  return (
    <>
      <input
        hidden
        type="file"
        ref={file}
        data-testid="import-backup"
        aria-label="选择项目备份文件"
        accept=".json,.inkloom.json,application/json"
        onChange={async (event) => {
          const input = event.target
          const selected = input.files?.[0]
          input.value = ''
          if (selected && (await lib.loadFile(selected))) {
            setMode('write')
            close()
          }
        }}
      />
      {lib.error && !overlay && !automatic && <Notice lib={lib} />}
      {!project || !chapter ? (
        <Landing
          compose={compose}
          snapshots={() => setOverlay('snapshots')}
          create={create}
          demo={() => void lib.openDemo()}
          importBook={importBook}
          hasBooks={lib.catalog.length > 0}
          showShelf={() => setOverlay('shelf')}
        />
      ) : (
        <div
          className={[
            'studio',
            `mode-${mode}`,
            hideList ? 'no-list' : '',
            focus ? 'focus' : '',
          ].join(' ')}
          key={project.id}
        >
          <header className="topbar">
            <Brand />
            <button
              type="button"
              className="switch-book"
              aria-label="切换作品"
              onClick={() => setOverlay('shelf')}
              title={displayTitle}
            >
              <BookOpen />
              <span>{displayTitle}</span>
              <ChevronDown />
            </button>
            <div className="top-actions">
              <button
                type="button"
                className="btn primary auto-launch"
                aria-label="一键创作"
                onClick={() => compose()}
              >
                <Sparkles />
                一键创作
              </button>
              <SettingsButton style="btn ghost" />
              <button
                className="icon"
                type="button"
                title="查找章节 (Ctrl / ⌘ + K)"
                aria-label="查找章节"
                onClick={() => setOverlay('search')}
              >
                <Search />
                <kbd>Ctrl K</kbd>
              </button>
              <button
                className="btn ghost"
                type="button"
                aria-label="设定库"
                title="设定库"
                onClick={() => setOverlay('bible')}
              >
                <BookMarked />
                <span>设定库</span>
              </button>
              <button
                className="btn"
                type="button"
                aria-label="导出与备份"
                title="导出与备份"
                onClick={() => {
                  void lib.flush()
                  setOverlay('export')
                }}
              >
                <Download />
                <span>导出与备份</span>
              </button>
            </div>
          </header>
          {project.autopilot && project.autopilot.status !== 'complete' && !automatic && (
            <div className="resume-banner">
              <span>
                自动创作已暂停 · 已写 {project.autopilot.completed}/
                {project.autopilot.spec.chapterCount} 章
              </span>
              <button type="button" className="text-link" onClick={() => void resume()}>
                <Play />
                继续创作
              </button>
            </div>
          )}
          <div className="story-bar">
            <div className="story-title">
              <button
                type="button"
                className="icon"
                aria-label={hideList ? '显示目录' : '收起目录'}
                title={hideList ? '显示目录' : '收起目录'}
                onClick={() => setHideList(!hideList)}
              >
                <PanelLeft />
              </button>
              <span>故事画布</span>
              <ChevronRight />
              <strong>{chapter.title || '未命名章节'}</strong>
            </div>
            <BranchActions
              lib={lib}
              project={project}
              node={chapter}
              open={open}
              remove={() => setOverlay('delete')}
            />
          </div>
          <main className="workspace">
            <Directory project={project} current={chapter.id} open={open} />
            <Canvas
              project={project}
              selected={chapter.id}
              open={open}
              change={lib.change}
              showArchived={showArchived}
              setArchived={setArchived}
            />
            <Editor
              key={chapter.id}
              lib={lib}
              project={project}
              chapter={chapter}
              setFocus={setFocus}
              focus={focus}
              openBible={() => setOverlay('bible')}
            />
          </main>
          <nav className="mobile-tabs" aria-label="工作区">
            <button
              type="button"
              aria-pressed={mode === 'directory'}
              onClick={() => {
                setHideList(false)
                setMode('directory')
              }}
            >
              <List />
              目录
            </button>
            <button type="button" aria-pressed={mode === 'map'} onClick={() => setMode('map')}>
              <Network />
              画布
            </button>
            <button type="button" aria-pressed={mode === 'write'} onClick={() => setMode('write')}>
              <PenLine />
              写作
            </button>
          </nav>
        </div>
      )}
      {automatic && (
        <AutoStudio
          lib={lib}
          entry={automatic}
          close={() => {
            setAutomatic(null)
            setMode('write')
          }}
        />
      )}
      {overlay && (
        <Dialog
          key={overlay}
          title={overlayTitles[overlay]}
          close={close}
          wide={overlay === 'bible'}
          error={lib.error}
        >
          {overlay === 'snapshots' && (
            <Snapshots
              onRestore={async (p) => {
                if (await lib.restore(p)) close()
              }}
            />
          )}
          {overlay === 'shelf' && (
            <Shelf
              lib={lib}
              close={close}
              create={create}
              compose={() => compose()}
              importBook={importBook}
            />
          )}
          {overlay === 'new' && <NewBook lib={lib} close={close} />}
          {overlay === 'search' && project && <SearchBooks project={project} open={open} />}
          {overlay === 'bible' && project && <Bible project={project} change={lib.change} />}
          {overlay === 'export' && project && (
            <Exports lib={lib} project={project} importBook={importBook} close={close} />
          )}
          {overlay === 'delete' && project && chapter && (
            <div className="stack">
              <p>删除「{chapter.title}」的正文、历史与关联线？此操作不可撤销。</p>
              <div className="actions">
                <button type="button" className="btn" onClick={close}>
                  取消
                </button>
                <button
                  className="btn danger"
                  type="button"
                  onClick={() => {
                    if (
                      lib.change(
                        (p) => deleteNode(p, chapter.id),
                        chapter.parentId ?? project.mainHeadId,
                      )
                    )
                      close()
                  }}
                >
                  <Check />
                  确认删除本章
                </button>
              </div>
            </div>
          )}
        </Dialog>
      )}
    </>
  )
}
