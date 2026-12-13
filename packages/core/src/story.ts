import { blankDelta, type Project } from '@inkloom/shared'
import {
  addNode,
  createProject,
  forkNode,
  setEntity,
  setRule,
  updateNode,
} from './graph/project.js'
import { ancestors } from './graph/tree.js'
import { knowledgeBoundary } from './prompts/index.js'
import { foldState } from './state/fold.js'
import { commitDelta, proposeDelta } from './state/ripple.js'

/** An original sample with two mutually exclusive continuations. */
export function createDemoProject(id = 'demo'): Project {
  let project = createProject({
    id,
    title: '雾港的第十三声',
    rootId: 'night',
    synopsis: '守钟人失踪后，夜班接线员听见海面传来多出的一声钟响。',
    stylePrompt: '少写判断，多用声音和潮水留下的痕迹。',
  })
  project = setEntity(project, {
    id: 'lin',
    name: '林渡',
    type: 'character',
    aliases: ['小渡'],
    alive: true,
    location: '雾港值班室',
    description: '接替失踪守钟人的夜班接线员。',
  })
  project = setRule(project, {
    id: 'clock',
    content: '港钟每天只在午夜敲响十二次。',
    enabled: true,
  })
  project = updateNode(project, 'night', {
    title: '夜班',
    x: 0,
    y: 110,
    summary: '停摆的港钟多响了一声，接线员接到了没有来源的电话。',
    beats: ['交接夜班', '听见第十三声钟响', '接起无声的电话'],
    contentMd:
      '午夜，林渡拿铅笔在交班簿上画正字。\n\n港口的钟响了十三声。\n\n她把最后一画擦掉。钟楼上那枚生锈的分针已经整整七年没动过了。\n\n电话响了。听筒里只有潮水，和一个人用指甲轻轻敲玻璃的声音。',
  })
  const opening = blankDelta()
  opening.foreshadowingUpdates.push({
    title: '第十三声',
    action: 'plant',
    detail: '多出的一声来自海面。',
  })
  opening.atomicEvents.push({
    eventId: 'ring',
    summary: '值班时，林渡听见了额外的钟声。',
    involvedEntityIds: ['lin'],
    quoteAnchor: '港口的钟响了十三声。',
  })
  project = commitDelta(proposeDelta(project, 'night', opening), 'night')
  project = addNode(project, {
    parentId: 'night',
    id: 'island',
    title: '上岛',
    x: 340,
    y: 0,
    beats: ['检查船票', '紫票登船', '辨认船舱里的声音'],
    summary: '循着紫色船票登船。',
    contentMd:
      '窗下的缝隙里夹着一张紫色船票，日期印的是明天。\n\n林渡踏上渡轮，身后的跳板立刻收了起来。船上没有乘客，只有一支铅笔，在空荡荡的驾驶室里一遍遍写她的名字。',
  })
  const island = blankDelta()
  island.characterUpdates.push({ entityId: 'lin', location: '离岸的渡轮' })
  island.inventoryUpdates.push({ ownerEntityId: 'lin', itemName: '紫色船票', action: 'acquire' })
  project = commitDelta(proposeDelta(project, 'island', island), 'island')
  project = forkNode(project, 'night', {
    id: 'harbor',
    title: '留港',
    x: 340,
    y: 220,
    beats: ['蓝灯三闪', '调取旧值班记录'],
    summary: '灯塔的蓝灯闪了三次。',
    contentMd:
      '林渡没有推门。雾里亮起一盏蓝灯，闪了三次。\n\n她翻到七年前的那一页。纸上没有字，只有指甲划破的三道口子，迎着窗一看，恰好漏出海上的三点光。',
  })
  return project
}

/** Only the main spine is exported. Keep body text verbatim, including its spacing. */
export function exportMainline(project: Project, format: 'txt' | 'md' = 'txt'): string {
  const markdown = format === 'md'
  return `${[
    (markdown ? '# ' : '') + project.title,
    ...ancestors(project, project.mainHeadId).map(
      (node) => `${(markdown ? '## ' : '') + node.title}\n\n${node.contentMd}`,
    ),
  ].join('\n\n')}\n`
}

/** Offline, deterministic prompts for an author. Never represented as an AI call. */
export function suggestContinuation(project: Project, nodeId: string, direction = ''): string {
  const path = ancestors(project, nodeId)
  const node = path.at(-1)
  if (!node) throw new Error('找不到章节')
  const { hidden } = knowledgeBoundary(node, foldState(project.entities, path.slice(0, -1)))
  const safe = (text: string) => hidden.reduce((s, secret) => s.replaceAll(secret, '■'), text)
  const text = safe(node.contentMd.trim() || path.at(-2)?.contentMd.trim() || '')
  const lastLine = text.split(/\r?\n/).at(-1) ?? ''
  const hook = [...lastLine].slice(-48).join('')
  const beat =
    direction.trim() ||
    node.beats.find((b) => b.trim() && !node.contentMd.includes(b)) ||
    node.summary ||
    node.title
  const focus = project.entities.find((e) => e.id === node.povEntityId)?.name ?? '主角'
  const lead =
    node.openingMode === 'scene_cut' && node.transitionNote
      ? `转到${safe(node.transitionNote)}，用一件随身物品连接前后两幕。`
      : hook
        ? `接住「${hook}」，先写一个回应它的动作。`
        : '从一个能听见或看见的细节开始。'
  return (
    lead +
    '\n围绕「' +
    [...safe(beat)].slice(0, 120).join('') +
    '」，让' +
    focus +
    '做一次有代价的选择。\n先给读者看结果，暂时藏起原因。'
  )
}
