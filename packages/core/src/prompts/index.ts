import type { Project, StoryNode } from '@inkloom/shared'
import type { EffectiveState } from '../state/fold.js'

export const WRITING_PROMPT_V2 = '仅根据本条叙事路径创作。历史证据不能覆盖已确认状态。'
export function constitution(project: Project, node: StoryNode): string {
  const pov = project.entities.find((e) => e.id === node.povEntityId)?.name
  const perspective =
    node.povMode === 'omniscient'
      ? '全知视角'
      : `${node.povMode === 'first_person' ? '第一人称' : '第三人称限制'}：${pov}`
  return [
    WRITING_PROMPT_V2,
    `视角：${perspective}`,
    project.stylePrompt,
    ...project.rules.filter((r) => r.enabled).map((r) => `红线：${r.content}`),
    ...project.styleAnchors.slice(0, 2).map((excerpt) => `文风范例：${excerpt}`),
    project.antiClicheTerms.length ? `避用：${project.antiClicheTerms.join('、')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/** A named fact key may itself give the twist away. Unknown truths are not emitted here. */
export function knowledgeBoundary(node: StoryNode, state: EffectiveState) {
  if (node.povMode === 'omniscient') return { text: '', hidden: [] as string[] }
  const own = new Map(
    state.knowledge.filter((k) => k.holderEntityId === node.povEntityId).map((k) => [k.factKey, k]),
  )
  const hidden = new Set<string>()
  const rows = ['认知边界：只写视角人物可获知的事实；严禁上帝视角、他人内心或未解锁秘密。']
  const grouped = new Map<string, typeof state.knowledge>()
  for (const record of state.knowledge) {
    const list = grouped.get(record.factKey) ?? []
    list.push(record)
    grouped.set(record.factKey, list)
  }
  // Compare all claims, not the first row: reader/POV ordering must not reveal a secret.
  for (const [key, reports] of grouped) {
    const item = own.get(key)
    if (item?.epistemicStatus === 'knows') {
      rows.push(`已知：${item.summary}`)
      continue
    }
    for (const report of reports) {
      if (report !== item || item.epistemicStatus !== 'suspects') hidden.add(report.summary)
    }
    if (item?.epistemicStatus === 'suspects') rows.push(`仅怀疑，不得断言：${item.summary}`)
    else if (item?.epistemicStatus === 'misled')
      rows.push(`误以为：${item.misledBelief || '事实尚未确认'}`)
    else
      rows.push(
        reports.some((r) => r.holderEntityId === '__READER__')
          ? '仅读者知晓，角色不知情。'
          : '角色不知情，不能据此行动。',
      )
  }
  return { text: rows.join('\n'), hidden: [...hidden] }
}

export function bridge(node: StoryNode, prior: StoryNode[]): string {
  const parent = prior.at(-1)
  if (!parent) return '开篇：从本章现场开始。'
  const mode =
    node.openingMode === 'scene_cut'
      ? `显式转场，延续伤势、物品和人物关系：${node.transitionNote}`
      : '紧承上章的时间、地点、动作与最后一句对白，不要复述。'
  const tail = [...parent.contentMd.slice(-5000)].slice(-2500).join('')
  const firstBreak = tail.indexOf('\n')
  const excerpt =
    tail.length < parent.contentMd.length && firstBreak >= 0 && firstBreak < 1500
      ? tail.slice(firstBreak + 1)
      : tail
  return `${mode}\n《${parent.title}》末尾：\n${excerpt}`
}
