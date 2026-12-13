import type { Project, StoryNode } from '@inkloom/shared'
import { ancestors } from '../graph/tree.js'
import { type EffectiveState, foldState } from '../state/fold.js'

export interface Issue {
  severity: 'error' | 'warn' | 'info'
  dimension:
    | 'fact_inventory'
    | 'epistemic_leak'
    | 'pov_voice'
    | 'seam_continuity'
    | 'rule_foreshadow'
    | 'cliche'
  message: string
  currentExcerpt: string
  sourceRefId: string
}

function scan(project: Project, id: string, beforeWriting: boolean): Issue[] {
  const path = ancestors(project, id)
  const node = path.pop()
  if (!node) throw new Error('未知章节')
  const text = beforeWriting ? node.beats.join('\n') : node.contentMd
  const state = foldState(project.entities, path)
  const issues: Issue[] = []
  const mark = (
    dimension: Issue['dimension'],
    message: string,
    currentExcerpt: string,
    sourceRefId = id,
    severity: Issue['severity'] = 'warn',
  ) => {
    issues.push({ severity, dimension, message, currentExcerpt, sourceRefId })
  }
  const delta = node.pendingDelta ?? node.committedDelta
  const clock = delta?.timelineAnchor
  if (!clock?.isFlashback) {
    for (const e of project.entities) {
      const char = state.characters[e.id]
      if (!char) continue
      let checkLife = !char.alive
      let checkMind = node.povMode !== 'omniscient' && node.povEntityId !== e.id
      for (const name of [e.name, ...e.aliases]) {
        let at = text.indexOf(name)
        while (at >= 0 && (checkLife || checkMind)) {
          const phrase = text.slice(at, at + name.length + 18)
          const after = phrase.slice(name.length)
          if (
            checkLife &&
            (beforeWriting ||
              text[at - 1] === '@' ||
              /^(?:忽然|突然|竟然|又|却|轻声|低声|走上前)?(?:说|道|问|答|走|开口|出现|来到|跑|笑|看|握|推|转身|点头|喊|站|抬手)/u.test(
                after,
              ))
          ) {
            mark(
              'fact_inventory',
              `${e.name} 在上游已故，请核对是否为回忆或误写。`,
              phrase,
              e.id,
              'error',
            )
            checkLife = false
          }
          if (checkMind && /^(?:心想|暗想|心中|心里|内心|想道|暗自)/u.test(after)) {
            mark('pov_voice', `受限视角不应直接描写${e.name}的内心。`, phrase, e.id)
            checkMind = false
          }
          at = text.indexOf(name, at + name.length)
        }
      }
    }
    for (const item of state.inventory) {
      if (['damage', 'destroy', 'consume'].includes(item.action) && text.includes(item.itemName)) {
        mark(
          'fact_inventory',
          `${item.itemName} 曾损毁或耗尽，请核对当前用法。`,
          item.itemName,
          item.itemId ?? item.ownerEntityId,
          beforeWriting ? 'error' : 'warn',
        )
      }
    }
    if (clock?.dayOffset !== undefined && clock.dayOffset < state.dayOffset)
      mark('seam_continuity', '本章日期早于前文，请确认是否为插叙。', clock.eraLabel, id, 'error')
  }
  const threads = new Map(state.foreshadowing.map((t) => [t.foreshadowId ?? t.title, t]))
  for (const update of delta?.foreshadowingUpdates ?? []) {
    const key = update.foreshadowId ?? update.title
    const known = threads.get(key)
    threads.set(key, update)
    if (
      update.action === 'resolve' &&
      (!known || known.action === 'resolve' || known.action === 'abandon')
    ) {
      mark(
        'rule_foreshadow',
        `不能回收尚未埋设或已关闭的伏笔：${update.title}`,
        update.title,
        id,
        'error',
      )
    }
  }
  if (node.povMode !== 'omniscient') {
    const known = new Map(
      state.knowledge
        .filter((k) => k.holderEntityId === node.povEntityId)
        .map((k) => [k.factKey, k.epistemicStatus]),
    )
    const blind = new Set<string>()
    for (const k of state.knowledge) {
      if (known.get(k.factKey) !== 'knows' && text.includes(k.summary) && !blind.has(k.factKey)) {
        mark(
          'epistemic_leak',
          '当前视角角色尚未确认这条事实，请核对信息来源。',
          k.summary,
          k.holderEntityId,
        )
        blind.add(k.factKey)
      }
    }
  }
  for (const rule of project.rules) {
    if (!rule.enabled) continue
    const phrase = rule.content
      .match(/^(?:禁用词|禁止使用|禁用|禁止出现|不得出现)[：:\s「“]*([^」”\n。]+)[」”。]*$/u)?.[1]
      ?.trim()
    if (phrase && text.includes(phrase))
      mark('rule_foreshadow', `命中设定库禁用词：${phrase}`, phrase, rule.id, 'error')
  }
  for (const term of project.antiClicheTerms) {
    if (text.includes(term)) mark('cliche', `发现易重复的套话：${term}`, term)
  }
  for (const term of ['缓缓', '冷笑', '不由得']) {
    const occurrences = [...text.matchAll(new RegExp(term, 'gu'))]
    if (
      occurrences.some((entry, i) => i >= 3 && entry.index - (occurrences[i - 3]?.index ?? 0) < 500)
    ) {
      mark('cliche', `500 字内多次出现：${term}`, term)
    }
  }
  if (!beforeWriting) checkAddressing(path, node, state, issues)
  return issues
}
function checkAddressing(
  path: StoryNode[],
  node: StoryNode,
  state: EffectiveState,
  issues: Issue[],
) {
  for (const previous of path) {
    for (const old of previous.committedDelta?.relationshipUpdates ?? []) {
      const latest = state.relationships.find(
        (r) => r.fromEntityId === old.fromEntityId && r.toEntityId === old.toEntityId,
      )
      const oldNames = [old.publicAddressTerm, old.privateAddressTerm]
      for (const term of oldNames) {
        if (!term || latest?.privateAddressTerm === term || latest?.publicAddressTerm === term)
          continue
        if (node.contentMd.includes(`“${term}`) && !issues.some((i) => i.currentExcerpt === term)) {
          issues.push({
            dimension: 'pov_voice',
            severity: 'warn',
            message: `称谓可能已变更：${term}`,
            currentExcerpt: term,
            sourceRefId: previous.id,
          })
        }
      }
    }
  }
}
export function lintNode(project: Project, id: string): Issue[] {
  return scan(project, id, false)
}
export function preflight(project: Project, id: string): Issue[] {
  return scan(project, id, true)
}
