import {
  countNovelWords,
  LIMITS,
  type NodePatch,
  type Project,
  restoreVersion,
  type StoryNode,
  suggestContinuation,
} from '@inkloom/core'
import { closeHistory } from '@tiptap/pm/history'
import { Fragment, type ResolvedPos, Slice } from '@tiptap/pm/model'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {
  AtSign,
  BookmarkCheck,
  Check,
  Expand,
  History,
  Lightbulb,
  Minimize2,
  PenLine,
  Save,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { labels, words } from './graph'
import { Inspector, Review } from './Inspector'
import { Dialog } from './Library'
import type { ProseRange } from './useGeneration'
import type { Workspace } from './useManuscript'
import { WriterPanel } from './WriterPanel'

function documentFrom(text: string) {
  return {
    type: 'doc',
    content: text
      .split(/\r\n|\r|\n/u)
      .map((line) =>
        line
          ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
          : { type: 'paragraph' },
      ),
  }
}
type Props = {
  project: Project
  chapter: StoryNode
  lib: Workspace
  setFocus: (value: boolean) => void
  focus: boolean
  openBible: () => void
}
type Edit = (patch: NodePatch, chapterId?: string, projectId?: string) => void
// TipTap positions use one opening and one closing token for each paragraph.
// The manuscript uses a single newline. Both index text in UTF-16 code units.
function offset(position: ResolvedPos) {
  if (!position.pos) return 0
  return position.pos - position.index(0) - 1
}
function Prose({
  chapter,
  project,
  edit,
  track,
}: {
  chapter: StoryNode
  project: Project
  edit: Edit
  track: (range: ProseRange | null) => void
}) {
  const [picker, setPicker] = useState(false)
  const [needle, setNeedle] = useState('')
  const [error, setError] = useState('')
  const last = useRef(chapter.contentMd)
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: false,
          blockquote: false,
          bulletList: false,
          orderedList: false,
          codeBlock: false,
          code: false,
          bold: false,
          italic: false,
          strike: false,
          horizontalRule: false,
          hardBreak: false,
        }),
      ],
      enableInputRules: false,
      enablePasteRules: false,
      editorProps: {
        attributes: {
          'aria-label': '正文',
          'aria-multiline': 'true',
          'data-testid': 'prose-editor',
          role: 'textbox',
          spellcheck: 'false',
          lang: 'zh-CN',
        },
        handlePaste(view, event) {
          const raw = event.clipboardData?.getData('text/plain')
          if (raw === undefined) return false
          event.preventDefault()
          if (!raw.length) return true
          // pasteText re-enters handlePaste. Build the plain paragraph slice directly;
          // preserve blank lines, indentation and '<...>' without parsing pasted HTML.
          const { schema, tr } = view.state
          const paragraphs = raw
            .split(/\r\n|\r|\n/u)
            .map((line) => schema.node('paragraph', null, line ? schema.text(line) : undefined))
          const slice = new Slice(Fragment.fromArray(paragraphs), 1, 1)
          view.dispatch(tr.replaceSelection(slice).scrollIntoView())
          return true
        },
      },
      content: documentFrom(chapter.contentMd),
      onSelectionUpdate: ({ editor: instance }) => {
        const { empty, $from, $to } = instance.state.selection
        track(empty ? null : { start: offset($from), end: offset($to) })
      },
      onUpdate: ({ editor: instance }) => {
        const lines: string[] = []
        instance.state.doc.forEach((block) => {
          lines.push(block.textContent)
        })
        const text = lines.join('\n')
        if (text.length > LIMITS.chapter) {
          instance.commands.setContent(documentFrom(last.current), false)
          setError('单章最多 20 万字符，刚才的输入未写入。请分章或分段粘贴。')
          return
        }
        setError('')
        if (last.current !== text) {
          last.current = text
          edit({ contentMd: text }, chapter.id, project.id)
        }
        const { $from } = instance.state.selection
        const fragment = $from.parent.textBetween(0, $from.parentOffset)
        const match = /@([^@\s]{0,12})$/u.exec(fragment)
        setNeedle(match?.[1] ?? '')
        setPicker(!!match)
      },
    },
    [chapter.id],
  )
  useEffect(() => {
    if (editor && last.current !== chapter.contentMd) {
      editor.view.dispatch(closeHistory(editor.state.tr))
      editor.commands.setContent(documentFrom(chapter.contentMd), false)
      editor.view.dispatch(closeHistory(editor.state.tr))
      last.current = chapter.contentMd
      setPicker(false)
    }
  }, [editor, chapter.contentMd])
  const matching = project.entities
    .filter((entry) => [entry.name, ...entry.aliases].some((s) => s.includes(needle)))
    .slice(0, 8)
  return (
    <div className="prose-shell">
      <EditorContent editor={editor} className="prose" />
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {picker && (
        <div className="mentions">
          <button
            className="icon"
            title="关闭提及"
            type="button"
            aria-label="关闭提及"
            onClick={() => setPicker(false)}
          >
            <X />
          </button>
          <h4>提及设定</h4>
          {!matching.length && <small>未找到设定。可在「设定库」中添加。</small>}
          {matching.map((e) => (
            <button
              type="button"
              key={e.id}
              onClick={() => {
                if (!editor) return
                const from = editor.state.selection.from
                const trigger = editor.state.doc.textBetween(
                  Math.max(0, from - needle.length - 1),
                  from,
                )
                if (trigger === `@${needle}`)
                  editor
                    .chain()
                    .focus()
                    .insertContentAt(
                      { from: from - needle.length - 1, to: from },
                      { type: 'text', text: `@${e.name} ` },
                    )
                    .run()
                setPicker(false)
              }}
            >
              <AtSign />
              {e.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
function Outline({
  project,
  chapter,
  edit,
  openBible,
}: {
  project: Project
  chapter: StoryNode
  edit: Edit
  openBible: () => void
}) {
  const characters = project.entities.filter((row) => row.type === 'character')
  return (
    <div className="stack outline">
      <label>
        剧情摘要
        <textarea
          value={chapter.summary}
          maxLength={2000}
          rows={2}
          placeholder="这章的看点是什么？"
          onChange={(e) => edit({ summary: e.target.value })}
        />
      </label>
      <label>
        每行一个节拍
        <textarea
          value={chapter.beats.join('\n')}
          rows={6}
          maxLength={100000}
          placeholder={'找到一张没有日期的船票\n决定上船\n身后的跳板被收走'}
          onChange={(e) => edit({ beats: e.target.value === '' ? [] : e.target.value.split('\n') })}
        />
      </label>
      {(chapter.beats.length > 128 || chapter.beats.some((x) => x.length > 2000)) && (
        <p className="inline-error" role="alert">
          最多 128 个节拍，每条不超过 2,000 字。缩短后即可保存。
        </p>
      )}
      <div className="fields">
        <label>
          章首衔接
          <select
            value={chapter.openingMode}
            onChange={(e) =>
              edit({ openingMode: e.target.value === 'seamless' ? 'seamless' : 'scene_cut' })
            }
          >
            <option value="seamless">紧承上章</option>
            <option value="scene_cut">显式转场</option>
          </select>
        </label>
        <label>
          叙述视角
          <select
            value={chapter.povMode}
            onChange={(e) => {
              const mode = e.target.value as StoryNode['povMode']
              edit({
                povMode: mode,
                povEntityId:
                  mode === 'omniscient' ? null : (chapter.povEntityId ?? characters[0]?.id ?? null),
              })
            }}
          >
            <option value="omniscient">全知视角</option>
            <option disabled={!characters.length} value="first_person">
              第一人称
            </option>
            <option disabled={!characters.length} value="third_limited">
              第三人称限制
            </option>
          </select>
        </label>
      </div>
      {chapter.openingMode === 'scene_cut' && (
        <label>
          转场说明
          <input
            maxLength={1000}
            value={chapter.transitionNote}
            onChange={(e) => edit({ transitionNote: e.target.value })}
            placeholder="三日后，灯塔下"
          />
        </label>
      )}
      {chapter.povMode !== 'omniscient' && (
        <label>
          视角角色
          <select
            value={chapter.povEntityId ?? ''}
            onChange={(e) => edit({ povEntityId: e.target.value })}
          >
            {characters.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!characters.length && (
        <button type="button" className="text-link" onClick={openBible}>
          在设定库添加角色，启用限制视角 →
        </button>
      )}
    </div>
  )
}
function HistoryDialog({
  chapter,
  close,
  lib,
}: {
  chapter: StoryNode
  close: () => void
  lib: Workspace
}) {
  return (
    <Dialog title="章节历史" close={close}>
      <div className="stack">
        <p className="muted">最多保留 50 个正文与大纲版本。恢复时会将当前非空稿件存入历史。</p>
        {!chapter.versions.length && <p>暂无旧稿。保存下一次改动后，会在这里看到当前版本。</p>}
        {chapter.versions
          .map((v, i) => (
            <details key={String(i) + v.contentMd.slice(0, 30)}>
              <summary>
                第 {i + 1} 版 · {countNovelWords(v.contentMd)} 字 · {v.beats.length} 个节拍
              </summary>
              <div className="stack">
                {!!v.beats.length && <p className="muted">{v.beats.join(' / ')}</p>}
                <pre className="paper">{v.contentMd || '（正文为空）'}</pre>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (lib.change((p) => restoreVersion(p, chapter.id, i))) close()
                  }}
                >
                  恢复此版
                </button>
              </div>
            </details>
          ))
          .reverse()}
      </div>
    </Dialog>
  )
}

const tabs = ['正文', '大纲节拍', '上下文', '审校与状态'] as const
export function Editor({ lib, chapter, project, setFocus, focus, openBible }: Props) {
  const [tab, setTab] = useState<(typeof tabs)[number]>('正文')
  const [history, setHistory] = useState(false)
  const [tip, setTip] = useState('')
  const [direction, setDirection] = useState('')
  const [assist, setAssist] = useState(false)
  const [writer, setWriter] = useState(false)
  const [undoVersion, setUndoVersion] = useState<number | null>(null)
  const activeRange = useRef<ProseRange | null>(null)
  const [selection, setSelection] = useState<ProseRange | null>(null)
  function track(range: ProseRange | null) {
    if (activeRange.current?.start === range?.start && activeRange.current?.end === range?.end)
      return
    activeRange.current = range
    setSelection(range)
  }
  const parent = project.nodes.find((n) => n.id === chapter.parentId)
  const saveText = {
    saved: '已保存',
    editing: '未保存',
    saving: '保存中…',
    failed: '保存失败',
    conflict: '保存冲突',
  }[lib.status]
  return (
    <section className="editor" aria-label="写作面板">
      <div className="editor-top">
        <span className={`status ${chapter.branchStatus}`}>
          <i />
          {labels[chapter.branchStatus]}
        </span>
        <span className="source">{parent ? `承接 ${parent.title}` : '故事起点'}</span>
        <button
          type="button"
          aria-pressed={writer}
          className="writer-open"
          title="生成大纲、续写正文或改写选中文字"
          onClick={() => {
            if (!writer) {
              setAssist(false)
              if (lib.status === 'editing') void lib.flush()
            }
            setWriter(!writer)
          }}
        >
          <Sparkles /> AI 助手
        </button>
        <button
          className="icon"
          type="button"
          title="章节历史"
          aria-label="章节历史"
          onClick={() => {
            void lib.flush()
            setHistory(true)
          }}
        >
          <History />
        </button>
        <button
          className="icon"
          type="button"
          title={focus ? '退出专注' : '专注写作'}
          aria-label={focus ? '退出专注' : '专注写作'}
          onClick={() => setFocus(!focus)}
        >
          {focus ? <Minimize2 /> : <Expand />}
        </button>
      </div>
      <div className="editor-tabs">
        {tabs.map((label) => (
          <button
            key={label}
            type="button"
            aria-pressed={label === tab}
            onClick={() => {
              if (tab !== label && lib.status === 'editing') void lib.flush()
              setTab(label)
            }}
          >
            {label}
            {label === '审校与状态' && chapter.pendingDelta && <i />}
          </button>
        ))}
      </div>
      <div className="editor-scroll">
        <div className="editor-inner">
          <input
            aria-label="章节标题"
            className="chapter-title"
            placeholder="未命名章节"
            maxLength={160}
            value={chapter.title}
            onChange={(e) => lib.edit({ title: e.target.value })}
          />
          <div hidden={tab !== '正文'} className="prose-wrap">
            <Prose project={project} chapter={chapter} edit={lib.edit} track={track} />
          </div>
          {tab === '大纲节拍' && (
            <Outline chapter={chapter} project={project} edit={lib.edit} openBible={openBible} />
          )}
          {tab === '上下文' && <Inspector chapter={chapter} project={project} />}
          {tab === '审校与状态' && (
            <Review chapter={chapter} project={project} change={lib.change} openBible={openBible} />
          )}
        </div>
      </div>
      {writer && (
        <WriterPanel
          lib={lib}
          project={project}
          chapter={chapter}
          selection={selection}
          readSelection={() => activeRange.current}
          close={() => setWriter(false)}
          onAccept={(task) => {
            setUndoVersion(lib.version + 1)
            setWriter(false)
            setTab(task === 'outline' ? '大纲节拍' : '正文')
          }}
        />
      )}
      {!writer &&
        undoVersion === lib.version &&
        chapter.versions.at(-1)?.reason === 'before_ai' && (
          <div className="writer-notice">
            <span role="status">已采纳草稿</span>
            <button
              type="button"
              className="text-link"
              onClick={() => {
                if (lib.change((p) => restoreVersion(p, chapter.id, chapter.versions.length - 1)))
                  setUndoVersion(null)
              }}
            >
              <Undo2 />
              撤销采纳
            </button>
            <button
              type="button"
              className="icon"
              aria-label="关闭采纳提示"
              onClick={() => setUndoVersion(null)}
            >
              <X />
            </button>
          </div>
        )}
      {assist && (
        <section className="assistant stack">
          <div className="row">
            <h3>
              <Lightbulb /> 离线提示
            </h3>
            <button
              className="icon"
              type="button"
              aria-label="关闭提示"
              onClick={() => setAssist(false)}
            >
              <X />
            </button>
          </div>
          <small>基于本章和上文整理的写作问题，不调用模型。</small>
          <div className="actions">
            <input
              aria-label="想探索的方向"
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
              maxLength={300}
              placeholder="想探索的方向（选填）"
            />
            <button
              className="btn"
              type="button"
              onClick={() => setTip(suggestContinuation(project, chapter.id, direction))}
            >
              给我提示
            </button>
          </div>
          {tip && (
            <>
              <p>{tip}</p>
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  lib.edit({ beats: [...chapter.beats, ...tip.split('\n')] })
                  setAssist(false)
                  setTab('大纲节拍')
                }}
              >
                <BookmarkCheck />
                加入大纲
              </button>
            </>
          )}
        </section>
      )}
      <footer className="editor-footer">
        <span
          title={
            '纯汉字 ' +
            countNovelWords(chapter.contentMd, 'han') +
            ' · 含标点 ' +
            countNovelWords(chapter.contentMd, 'characters')
          }
        >
          <PenLine />
          {words(chapter)} 字
        </span>
        <button
          type="button"
          onClick={() => {
            setWriter(false)
            setAssist(!assist)
          }}
          aria-pressed={assist}
        >
          <Lightbulb />
          离线提示
        </button>
        <button
          type="button"
          className={`save-state ${lib.status}`}
          onClick={() => void lib.flush()}
          title="保存到本地 (Ctrl / ⌘ + S)"
          aria-label="保存章节"
        >
          {lib.status === 'saved' ? <Check /> : <Save />}
          <span role="status">{lib.checking ? '核对原稿中…' : saveText}</span>
        </button>
      </footer>
      {history && <HistoryDialog chapter={chapter} lib={lib} close={() => setHistory(false)} />}
    </section>
  )
}
