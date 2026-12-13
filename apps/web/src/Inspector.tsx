import {
  blankDelta,
  commitDelta,
  compileContext,
  discardDelta,
  effectiveState,
  lintNode,
  type Project,
  preflight,
  projectRipple,
  proposeDelta,
  type StateDeltaV2,
  type StoryNode,
} from '@inkloom/core'
import { Check, ChevronRight, ClipboardCopy, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { type Change, nextId } from './useManuscript'

type Info = { project: Project; chapter: StoryNode }
type Details = Info & { change: Change; openBible: () => void }

export function Inspector({ project, chapter }: Info) {
  const [query, setQuery] = useState('')
  const [budget, setBudget] = useState(24000)
  const [feedback, setFeedback] = useState('')
  const context = useMemo(
    () => compileContext(project, chapter.id, { budget, query }),
    [project, chapter.id, budget, query],
  )
  return (
    <div className="stack inspector">
      <div className="row">
        <h3>上下文透视</h3>
        <select
          aria-label="上下文预算"
          value={budget}
          onChange={(e) => setBudget(Number(e.target.value))}
        >
          {[4000, 8000, 16000, 24000, 32000, 64000].map((n) => (
            <option key={n} value={n}>
              {n / 1000}k 预算
            </option>
          ))}
        </select>
      </div>
      <p className="muted">
        只沿当前章节的上文整理。这里展示的是写本章前的状态，不含本章之后的结果。
      </p>
      <input
        aria-label="上文检索词"
        value={query}
        maxLength={500}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="检索上文中的人物、道具或情节…"
      />
      <div className="context-count">
        预估 {context.totalTokens.toLocaleString('zh-CN')} / {budget.toLocaleString('zh-CN')} tokens
      </div>
      <progress max={budget} value={context.totalTokens} />
      {context.blocked && (
        <div className="inline-error" role="alert">
          {context.blocked}
        </div>
      )}
      {context.slots.map((slot) => (
        <details key={slot.id}>
          <summary>
            <b>{String(slot.id).padStart(2, '0')}</b> {slot.title}
            <small>
              {slot.tokens}
              {slot.truncated ? ' · 已裁剪' : ''}
            </small>
          </summary>
          <pre className="paper">{slot.text || '暂无内容'}</pre>
        </details>
      ))}
      <button
        type="button"
        className="btn"
        disabled={!!context.blocked}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(context.messages.map((m) => m.content).join('\n\n'))
            setFeedback('已复制到剪贴板')
          } catch {
            setFeedback('无法访问剪贴板，请展开需要的段落手动复制。')
          }
        }}
      >
        <ClipboardCopy />
        复制上下文
      </button>
      {feedback && <small role="status">{feedback}</small>}
    </div>
  )
}
const threadText = { plant: '埋下', advance: '推进', resolve: '回收', abandon: '放弃' }
const itemText = {
  acquire: '获得',
  transfer: '转交',
  consume: '消耗',
  damage: '损坏',
  destroy: '毁坏',
  repair: '修复',
}
const knowledgeText = { knows: '已知', suspects: '怀疑', unaware: '未知', misled: '误信' }
const kinds = {
  character: '角色状态',
  item: '道具',
  thread: '伏笔',
  knowledge: '认知',
  event: '事件',
  time: '时间线',
}
function StateForm({ project, chapter, change, openBible }: Details) {
  const chars = project.entities.filter((e) => e.type === 'character')
  const [kind, setKind] = useState<keyof typeof kinds>(chars.length ? 'character' : 'thread')
  const [actor, setActor] = useState(chars[0]?.id ?? '')
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const [alive, setAlive] = useState('same')
  const [action, setAction] = useState('')
  const [target, setTarget] = useState('')
  const [day, setDay] = useState(0)
  const [flashback, setFlashback] = useState(false)
  const who = actor || chars[0]?.id || ''
  const needsCharacter = kind === 'character' || kind === 'item' || kind === 'knowledge'
  const ready =
    (!needsCharacter || who) &&
    (kind === 'character' ? alive !== 'same' || !!value.trim() || !!note.trim() : !!value.trim()) &&
    (kind !== 'item' || action !== 'transfer' || (!!target && target !== who)) &&
    (kind !== 'knowledge' || action !== 'misled' || !!note.trim())
  function submit() {
    if (!ready) return
    const next = structuredClone(chapter.pendingDelta ?? chapter.committedDelta ?? blankDelta())
    const text = value.trim()
    if (kind === 'character') {
      next.characterUpdates.push({
        entityId: who,
        ...(alive === 'same' ? {} : { alive: alive === 'yes' }),
        ...(text ? { location: text } : {}),
        ...(note.trim() ? { injuriesAdd: [{ name: note.trim(), severity: 'minor' }] } : {}),
      })
    } else if (kind === 'item') {
      const item = project.entities.find((e) => e.type === 'item' && e.name === text)
      next.inventoryUpdates.push({
        ownerEntityId: who,
        itemName: text,
        ...(item ? { itemId: item.id } : {}),
        action: (action || 'acquire') as keyof typeof itemText,
        ...(action === 'transfer' ? { targetOwnerEntityId: target } : {}),
        ...(note.trim() ? { conditionAfter: note.trim() } : {}),
      })
    } else if (kind === 'thread') {
      next.foreshadowingUpdates.push({
        title: text,
        action: (action || 'plant') as keyof typeof threadText,
        detail: note.trim(),
      })
    } else if (kind === 'knowledge') {
      next.knowledgeUpdates.push({
        holderEntityId: who,
        factKey: text,
        summary: text,
        epistemicStatus: (action || 'knows') as keyof typeof knowledgeText,
        ...(note.trim() ? { misledBelief: note.trim() } : {}),
      })
    } else if (kind === 'time') {
      next.timelineAnchor = { eraLabel: text, dayOffset: day, isFlashback: flashback }
    } else {
      next.atomicEvents.push({
        eventId: nextId(),
        summary: text,
        involvedEntityIds: chars.filter((e) => text.includes(e.name)).map((e) => e.id),
        ...(note.trim() ? { quoteAnchor: note.trim() } : {}),
      })
    }
    if (change((p) => proposeDelta(p, chapter.id, next))) {
      setValue('')
      setNote('')
      setAlive('same')
    }
  }
  const choices =
    kind === 'item'
      ? itemText
      : kind === 'thread'
        ? threadText
        : kind === 'knowledge'
          ? knowledgeText
          : null
  const notes = {
    character: '新增伤势（可选）',
    item: '物品状况（可选）',
    thread: '说明（可选）',
    event: '正文原句（可选，最多 60 字）',
    knowledge: '误信内容',
    time: '',
  }
  const names = {
    character: '新位置（可选）',
    item: '道具名称',
    thread: '伏笔名称',
    event: '本章事件',
    knowledge: '事实内容',
    time: '时间标记',
  }
  return (
    <form
      className="stack state-form"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <label>
        变更类型
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as keyof typeof kinds)
            setAction('')
            setValue('')
            setNote('')
            setActor(chars[0]?.id ?? '')
            setTarget('')
          }}
        >
          {Object.entries(kinds).map(([k, name]) => (
            <option value={k} key={k}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {needsCharacter && (
        <label>
          角色
          <select value={who} onChange={(e) => setActor(e.target.value)}>
            {!chars.length && <option value="">选择角色</option>}
            {chars.map((e) => (
              <option value={e.id} key={e.id}>
                {e.name}
              </option>
            ))}
            {kind === 'knowledge' && <option value="__READER__">仅读者知晓</option>}
          </select>
        </label>
      )}
      {needsCharacter && !chars.length && (
        <button className="text-link" type="button" onClick={openBible}>
          去设定库添加角色
          <ChevronRight />
        </button>
      )}
      {kind === 'character' && (
        <label>
          生死状态
          <select value={alive} onChange={(e) => setAlive(e.target.value)}>
            <option value="same">维持原状</option>
            <option value="yes">在世</option>
            <option value="no">已故</option>
          </select>
        </label>
      )}
      {choices && (
        <label>
          变化方式
          <select
            value={action || Object.keys(choices)[0]}
            onChange={(e) => setAction(e.target.value)}
          >
            {Object.entries(choices).map(([k, name]) => (
              <option value={k} key={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === 'item' && action === 'transfer' && (
        <label>
          转交给
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">选择接收人</option>
            {chars
              .filter((e) => e.id !== who)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
          </select>
        </label>
      )}
      <label>
        {names[kind]}
        <input value={value} maxLength={160} onChange={(e) => setValue(e.target.value)} />
      </label>
      {notes[kind] && (kind !== 'knowledge' || action === 'misled') && (
        <label>
          {notes[kind]}
          <input
            maxLength={kind === 'event' ? 60 : 160}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      )}
      {kind === 'time' && (
        <>
          <label>
            距开篇天数
            <input
              min={0}
              max={100000000}
              type="number"
              value={day}
              onChange={(e) => setDay(Number(e.target.value))}
            />
          </label>
          <label className="rule-row">
            <input
              type="checkbox"
              checked={flashback}
              onChange={(e) => setFlashback(e.target.checked)}
            />
            回忆 / 插叙
          </label>
        </>
      )}
      <button className="btn" type="submit" disabled={!ready}>
        <Plus />
        加入待确认
      </button>
    </form>
  )
}
function describe(project: Project, delta: StateDeltaV2) {
  const who = (id: string) => project.entities.find((e) => e.id === id)?.name ?? '读者'
  return [
    ...delta.characterUpdates.map((c) =>
      [
        who(c.entityId),
        c.alive === undefined ? '' : c.alive ? '在世' : '已故',
        c.location,
        ...(c.injuriesAdd ?? []).map((i) => i.name),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    ...delta.inventoryUpdates.map(
      (i) => `${who(i.ownerEntityId)} · ${itemText[i.action]}${i.itemName}`,
    ),
    ...delta.foreshadowingUpdates.map((f) => `${threadText[f.action]}伏笔 · ${f.title}`),
    ...delta.knowledgeUpdates.map(
      (k) => `${who(k.holderEntityId)} · ${knowledgeText[k.epistemicStatus]} · ${k.summary}`,
    ),
    ...delta.relationshipUpdates.map(
      (r) => `${who(r.fromEntityId)} → ${who(r.toEntityId)} ${r.relation ?? ''}`,
    ),
    ...delta.atomicEvents.map((e) => e.summary),
    ...(delta.timelineAnchor ? [delta.timelineAnchor.eraLabel] : []),
  ]
}
export function Review(props: Details) {
  const { project, chapter, change } = props
  const state = effectiveState(project, chapter.id)
  const pending = chapter.pendingDelta
  const issues = [...preflight(project, chapter.id), ...lintNode(project, chapter.id)]
  const impacted = pending ? projectRipple(project, chapter.id, pending).impacted : []
  return (
    <div className="stack">
      <h3>本地规则检查</h3>
      {chapter.consistencyStatus === 'impacted' && (
        <div className="warning">上文有相关状态变化，请复核本章。</div>
      )}
      {chapter.consistencyStatus === 'stale' && (
        <div className="warning">正文有改动，请检查已确认的状态是否仍成立。</div>
      )}
      {!issues.length && <p className="muted">本次规则检查未发现问题，仍需人工核对。</p>}
      {issues.map((issue) => (
        <div
          className={`warning ${issue.severity}`}
          key={issue.message + issue.currentExcerpt + issue.sourceRefId}
        >
          <b>{issue.message}</b>
          {issue.currentExcerpt && <p>「{issue.currentExcerpt}」</p>}
        </div>
      ))}
      {pending && (
        <section className="pending stack">
          <h3>待确认变更</h3>
          <p className="muted">确认后只影响本章及其后续。修改正文会撤销未确认的提案。</p>
          <pre>{describe(project, pending).join('\n')}</pre>
          {!!impacted.length && (
            <p>
              需复核的后续章节：
              {impacted.map((r) => project.nodes.find((n) => n.id === r.id)?.title).join('、')}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => change((p) => commitDelta(p, chapter.id))}
            >
              <Check />
              确认变更
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => change((p) => discardDelta(p, chapter.id))}
            >
              撤销提案
            </button>
          </div>
        </section>
      )}
      <h3>当前分支 · 已确认状态</h3>
      <div className="paper">
        {state.eraLabel && (
          <p>
            {state.eraLabel} · 第 {state.dayOffset} 日
          </p>
        )}
        {Object.values(state.characters).map((c) => (
          <p key={c.id}>
            <b>{c.name}</b> · {c.alive ? '在世' : '已故'} {c.location}{' '}
            {c.injuries.map((i) => i.name).join('、')}
          </p>
        ))}
        {state.inventory.map((i) => (
          <p key={i.itemId ?? i.itemName}>
            {i.itemName} · {itemText[i.action]} · {state.characters[i.ownerEntityId]?.name}
          </p>
        ))}
        {state.foreshadowing.map((f) => (
          <p key={f.foreshadowId ?? f.title}>
            伏笔 · {f.title}（{threadText[f.action]}）
          </p>
        ))}
        {state.knowledge.map((k) => (
          <p key={k.holderEntityId + k.factKey}>
            {state.characters[k.holderEntityId]?.name ?? '读者'} ·{' '}
            {knowledgeText[k.epistemicStatus]} · {k.summary}
          </p>
        ))}
        {!Object.keys(state.characters).length &&
          !state.inventory.length &&
          !state.foreshadowing.length &&
          !state.knowledge.length &&
          !state.eraLabel &&
          '尚无角色与分支状态。'}
      </div>
      <h3>记录本章变化</h3>
      <StateForm {...props} />
    </div>
  )
}
