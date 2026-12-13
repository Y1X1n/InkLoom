import {
  addEdge,
  type Entity,
  type Project,
  type ReferenceEdge,
  setEntity,
  setRule,
  validateProject,
} from '@inkloom/core'
import { BookMarked, Check, Link2, PenLine, Plus } from 'lucide-react'
import { useState } from 'react'
import { type Change, nextId } from './useManuscript'

type Props = { project: Project; change: Change }
const names = { character: '角色', item: '道具', location: '地点', faction: '势力' }
const fresh = (): Entity => ({
  id: nextId(),
  type: 'character',
  name: '',
  description: '',
  location: '',
  alive: true,
  aliases: [],
})
function Entities({ project, change }: Props) {
  const [form, setForm] = useState<Entity>(fresh)
  const [aliases, setAliases] = useState('')
  const exists = project.entities.some((n) => n.id === form.id)
  function open(row: Entity) {
    setForm(row)
    setAliases(row.aliases.join('，'))
  }
  return (
    <div className="bible-grid">
      <div className="stack">
        <button type="button" className="btn" onClick={() => open(fresh())}>
          <Plus />
          新建设定
        </button>
        {project.entities.map((row) => (
          <button key={row.id} className="book-row" type="button" onClick={() => open(row)}>
            <span>
              <b>{row.name}</b>
              <small>
                {names[row.type]}
                {row.location ? ` · ${row.location}` : ''}
              </small>
            </span>
            <PenLine />
          </button>
        ))}
        {!project.entities.length && (
          <div className="empty-note">人物、道具与地点将随书稿保存，供写作时 @ 提及。</div>
        )}
      </div>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (!form.name.trim()) return
          const entity = {
            ...form,
            name: form.name.trim(),
            aliases: aliases
              .split(/[,，、]/u)
              .map((s) => s.trim())
              .filter(Boolean),
          }
          if (change((p) => setEntity(p, entity))) open(fresh())
        }}
      >
        <div className="fields">
          <label>
            设定类型
            <select
              value={form.type}
              disabled={exists}
              onChange={(e) => setForm({ ...form, type: e.target.value as Entity['type'] })}
            >
              {Object.entries(names).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {names[form.type]}名称
            <input
              value={form.name}
              required
              maxLength={160}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
        </div>
        <label>
          别名
          <input
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder="多个别名用逗号分隔"
          />
        </label>
        <label>
          设定说明
          <textarea
            rows={4}
            maxLength={10000}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="身份、动机、习惯或世界规则…"
          />
        </label>
        {form.type === 'character' && (
          <div className="fields">
            <label>
              初始位置
              <input
                maxLength={1000}
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
              />
            </label>
            <label>
              初始状态
              <select
                value={form.alive ? 'alive' : 'dead'}
                onChange={(e) => setForm({ ...form, alive: e.target.value === 'alive' })}
              >
                <option value="alive">在世</option>
                <option value="dead">已故</option>
              </select>
            </label>
          </div>
        )}
        <p className="muted">设定是全书的起点。剧情变化请在对应章节的「审校与状态」中记录。</p>
        <button type="submit" className="btn primary" disabled={!form.name.trim()}>
          <Check />
          {exists ? '更新设定' : '保存设定'}
        </button>
      </form>
    </div>
  )
}
function Style({ project, change }: Props) {
  const [title, setTitle] = useState(project.title)
  const [synopsis, setSynopsis] = useState(project.synopsis)
  const [prompt, setPrompt] = useState(project.stylePrompt)
  const [terms, setTerms] = useState(project.antiClicheTerms.join('，'))
  const [anchors, setAnchors] = useState(project.styleAnchors.join('\n---\n'))
  const [ack, setAck] = useState(false)
  return (
    <form
      className="stack"
      onChange={() => setAck(false)}
      onSubmit={(e) => {
        e.preventDefault()
        if (!title.trim()) return
        setAck(
          change((p) =>
            validateProject({
              ...p,
              title: title.trim(),
              synopsis,
              stylePrompt: prompt,
              antiClicheTerms: terms
                .split(/[,，、\n]/u)
                .map((s) => s.trim())
                .filter(Boolean),
              styleAnchors: anchors
                .split(/\n---\n/u)
                .map((s) => s.trim())
                .filter(Boolean),
            }),
          ),
        )
      }}
    >
      <label>
        作品名称
        <input maxLength={160} required value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        故事简介
        <textarea
          rows={3}
          maxLength={10000}
          value={synopsis}
          onChange={(e) => setSynopsis(e.target.value)}
        />
      </label>
      <label>
        文风约定
        <textarea
          rows={3}
          maxLength={5000}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="例如：对白克制，用环境和声音提示危险。"
        />
      </label>
      <label>
        文风范例（最多 3 段，每段 1,500 字，用单独一行 --- 分隔）
        <textarea rows={4} value={anchors} onChange={(e) => setAnchors(e.target.value)} />
      </label>
      <label>
        避免使用的词句（逗号分隔）
        <textarea rows={2} value={terms} onChange={(e) => setTerms(e.target.value)} />
      </label>
      <button className="btn primary" type="submit" disabled={!title.trim()}>
        <Check />
        {ack ? '已应用' : '应用作品设置'}
      </button>
    </form>
  )
}
function Rules({ project, change }: Props) {
  const [text, setText] = useState('')
  return (
    <div className="stack">
      <p className="muted">写下不可违背的世界规则与写作禁忌。启用后，规则进入每章的上下文。</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (
            text.trim() &&
            change((p) => setRule(p, { content: text.trim(), id: nextId(), enabled: true }))
          )
            setText('')
        }}
      >
        <label>
          世界观红线
          <textarea
            maxLength={2000}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="例如：港钟每天只在午夜敲响十二次。"
          />
        </label>
        <button type="submit" className="btn primary" disabled={!text.trim()}>
          <Plus />
          添加红线
        </button>
      </form>
      {project.rules.map((rule) => (
        <label key={rule.id} className="rule-row">
          <input
            type="checkbox"
            checked={rule.enabled}
            onChange={() => change((p) => setRule(p, { ...rule, enabled: !rule.enabled }))}
          />
          <span>{rule.content}</span>
          <small>{rule.enabled ? '启用' : '停用'}</small>
        </label>
      ))}
    </div>
  )
}
const edgeNames = { reference: '关联', callback: '呼应', foreshadow: '伏笔' }
function References({ project, change }: Props) {
  const [source, setSource] = useState(project.nodes[0]?.id ?? '')
  const [target, setTarget] = useState(project.nodes[1]?.id ?? '')
  const [type, setType] = useState<ReferenceEdge['type']>('foreshadow')
  const [label, setLabel] = useState('')
  const options = project.nodes.map((n, i) => (
    <option key={n.id} value={n.id}>
      {i + 1}. {n.title}
    </option>
  ))
  const title = (id: string) => project.nodes.find((n) => n.id === id)?.title
  return (
    <div className="stack">
      <p className="muted">
        用虚线标记伏笔与呼应。连线不会改变父子顺序，也不把其他分支的状态带过来。
      </p>
      {project.nodes.length < 2 ? (
        <p>添加第二章后即可连线。</p>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (
              change((p) =>
                addEdge(p, {
                  id: nextId(),
                  sourceId: source,
                  targetId: target,
                  type,
                  label: label.trim() || edgeNames[type],
                }),
              )
            )
              setLabel('')
          }}
        >
          <div className="fields">
            <label>
              起点
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                {options}
              </select>
            </label>
            <label>
              终点
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                {options}
              </select>
            </label>
            <label>
              关系
              <select
                value={type}
                onChange={(e) => setType(e.target.value as ReferenceEdge['type'])}
              >
                {Object.entries(edgeNames).map(([id, t]) => (
                  <option key={id} value={id}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              标注
              <input value={label} maxLength={300} onChange={(e) => setLabel(e.target.value)} />
            </label>
          </div>
          <button className="btn primary" type="submit" disabled={source === target}>
            <Link2 />
            添加连线
          </button>
        </form>
      )}
      {project.edges.map((edge) => (
        <div className="row" key={edge.id}>
          <span>
            {title(edge.sourceId)} → {title(edge.targetId)} · {edge.label}
          </span>
          <button
            type="button"
            className="btn small"
            onClick={() =>
              change((p) => ({ ...p, edges: p.edges.filter((row) => row.id !== edge.id) }))
            }
          >
            移除连线
          </button>
        </div>
      ))}
    </div>
  )
}
const tabs = { 人物与世界: Entities, 世界红线: Rules, 作品与文风: Style, 章节连线: References }
export function Bible(props: Props) {
  const [tab, setTab] = useState('人物与世界' as keyof typeof tabs)
  const Panel = tabs[tab]
  return (
    <div className="stack">
      <div className="subtabs">
        {Object.keys(tabs).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={t === tab}
            onClick={() => setTab(t as keyof typeof tabs)}
          >
            {t === tab && <BookMarked />}
            {t}
          </button>
        ))}
      </div>
      <Panel {...props} />
    </div>
  )
}
