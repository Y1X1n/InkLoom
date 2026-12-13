import type { Project, StoryNode } from '@inkloom/shared'
import { ancestors } from '../graph/tree.js'
import { bridge, constitution, knowledgeBoundary } from '../prompts/index.js'
import { type EffectiveState, foldState } from '../state/fold.js'
import { type Counter, cl100kCounter, estimateTokens, truncate } from './budget.js'
import { memories, references, retrieve } from './history.js'

export interface ContextOptions {
  budget?: number
  query?: string
}
export interface ContextSlot {
  id: number
  title: string
  text: string
  tokens: number
  truncated: boolean
}
export interface CompiledContext {
  slots: ContextSlot[]
  totalTokens: number
  budget: number
  messages: { role: 'system' | 'user'; content: string }[]
  countMethod: 'estimate' | 'cl100k_base'
  blocked: string | null
}
export const CONTEXT_SLOT_TITLES = Object.freeze([
  '红线与文风',
  '有效状态与认知边界',
  '章末衔接',
  '本章任务',
  '伏笔与连线',
  '历史事件',
  '祖先链检索',
])
const weight = [12, 18, 22, 12, 12, 14, 10]
function describeWorld(
  project: Project,
  state: EffectiveState,
  node: StoryNode,
  prior: StoryNode[],
): string[] {
  const topic = [
    node.title,
    ...node.beats,
    node.contentMd,
    ...prior.slice(-2).map((n) => n.contentMd),
  ].join('\n')
  const people = Object.values(state.characters)
  const names = new Map(people.map((c) => [c.id, c.name]))
  const active = new Set(
    project.entities
      .filter(
        (e) =>
          e.id === node.povEntityId || [e.name, ...e.aliases].some((name) => topic.includes(name)),
      )
      .map((e) => e.id),
  )
  const rows: string[] = []
  if (state.eraLabel) rows.push(`时间：${state.eraLabel}，第 ${state.dayOffset} 日`)
  const sort = (a: { id: string }, b: { id: string }) =>
    Number(active.has(b.id)) - Number(active.has(a.id))
  for (const c of people.sort(sort)) {
    rows.push(
      [
        c.name,
        c.alive ? '在世' : '已故',
        c.location,
        ...c.statusTags,
        ...c.injuries.map((i) => `${i.name}(${i.severity})`),
        ...Object.entries(c.attributes).map(([k, v]) => `${k}:${v}`),
      ]
        .filter(Boolean)
        .join(' · '),
    )
  }
  const action = {
    acquire: '获得',
    consume: '已耗尽',
    transfer: '转交',
    damage: '损毁',
    destroy: '已毁',
    repair: '修复',
  }
  for (const item of state.inventory) {
    rows.push(
      (names.get(item.ownerEntityId) ?? '') +
        '：' +
        item.itemName +
        ' / ' +
        action[item.action] +
        ' ' +
        (item.conditionAfter ?? ''),
    )
  }
  for (const relation of state.relationships) {
    rows.push(
      [
        `${names.get(relation.fromEntityId)} → ${names.get(relation.toEntityId)}`,
        relation.relation,
        relation.publicAddressTerm && `公开称 ${relation.publicAddressTerm}`,
        relation.privateAddressTerm && `私下称 ${relation.privateAddressTerm}`,
      ]
        .filter(Boolean)
        .join('，'),
    )
  }
  for (const entity of [...project.entities].sort(sort)) {
    if (entity.description && active.has(entity.id))
      rows.push(`${entity.name}：${entity.description}`)
  }
  return rows
}

function compile(
  project: Project,
  id: string,
  options: ContextOptions,
  count: Counter,
  method: CompiledContext['countMethod'],
): CompiledContext {
  const budget = options.budget ?? 24000
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > 1000000)
    throw new RangeError('上下文预算需为 1 至 1000000 之间的整数')
  const path = ancestors(project, id)
  const node = path.pop()
  if (!node) throw new Error('未知章节')
  const state = foldState(project.entities, path)
  const boundary = knowledgeBoundary(node, state)
  const redact = (text: string) =>
    boundary.hidden.reduce((s, secret) => s.replaceAll(secret, '■'), text)
  const contract = redact(constitution(project, node))
  const pov = redact(boundary.text)
  const mission = `本章：${node.title}\n${node.beats.map((b) => `· ${b}`).join('\n')}`
  const excerpt = node.contentMd.slice(-20000).replace(/^[\uDC00-\uDFFF]/u, '')
  const raw = [
    contract,
    [pov, ...describeWorld(project, state, node, path)].filter(Boolean).join('\n'),
    bridge(node, path),
    [mission, excerpt].join('\n').trimEnd(),
    references(project, node, path, state).join('\n'),
    memories(path).join('\n'),
    retrieve(project, node, path, state, (options.query ?? '').slice(0, 500)).join('\n'),
  ]
  const mandatory = count(contract) + count(pov)
  const blocked = mandatory > budget ? '红线与认知边界已超过预算，请增加预算或精简设定。' : null
  let remaining = budget
  const slots = raw.map((original, index): ContextSlot => {
    const source = redact(original)
    const allowed =
      index === 0
        ? count(contract)
        : Math.min(
            remaining,
            Math.max(
              index === 1 ? count(pov) : 0,
              Math.floor((budget * (weight[index] ?? 0)) / 100),
            ),
          )
    let text = blocked ? '' : truncate(source, allowed, count)
    if (!blocked && index === 1 && pov && !text.startsWith(pov)) text = pov
    if (!blocked && index === 2 && text !== source && source.includes('\n')) {
      const prefix = source.slice(0, source.indexOf('\n') + 1)
      const tail = truncate(source.slice(prefix.length), allowed - count(prefix) - 1, count, true)
      if (tail && count(prefix + tail) <= allowed) text = prefix + tail
    }
    if (!blocked && index === 3 && source !== text && excerpt && allowed > 4) {
      // Long beat lists must not crowd out the last lines the writer needs to continue.
      const prefix = `${truncate(redact(mission), Math.floor(allowed * 0.6), count)}\n`
      const tail = truncate(redact(excerpt), allowed - count(prefix) - 1, count, true)
      if (count(prefix + tail) <= allowed) text = prefix + tail
    }
    const tokens = count(text)
    remaining -= tokens
    return {
      id: index + 1,
      title: CONTEXT_SLOT_TITLES[index] ?? '',
      text,
      tokens,
      truncated: source !== text || (index === 3 && excerpt.length !== node.contentMd.length),
    }
  })
  const messages: CompiledContext['messages'] = slots
    .filter((s) => s.text)
    .map((slot) => ({
      role: slot.id === 1 ? 'system' : 'user',
      content: slot.text,
    }))
  return { slots, totalTokens: budget - remaining, budget, messages, countMethod: method, blocked }
}

export function compileContext(
  project: Project,
  id: string,
  options: ContextOptions = {},
): CompiledContext {
  return compile(project, id, options, estimateTokens, 'estimate')
}
/** Counts message contents, not model-specific chat framing. Only loads the vocabulary on demand. */
export async function compileContextExact(
  project: Project,
  id: string,
  options: ContextOptions = {},
): Promise<CompiledContext> {
  return compile(project, id, options, await cl100kCounter(), 'cl100k_base')
}
