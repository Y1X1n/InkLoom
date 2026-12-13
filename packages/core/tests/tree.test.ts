import { describe, expect, it } from 'vitest'
import {
  addEdge,
  addNode,
  ancestors,
  backupProject,
  blankDelta,
  countNovelWords,
  createDemoProject,
  createProject,
  deleteNode,
  descendants,
  exportMainline,
  forkNode,
  LIMITS,
  lowestCommonAncestor,
  type Project,
  parseBackup,
  promote,
  restoreVersion,
  setEntity,
  setRule,
  suggestContinuation,
  undoPromote,
  updateNode,
  validateProject,
} from '../src/index.js'

function story() {
  const book = createDemoProject()
  const draft = addNode(book, {
    parentId: 'island',
    id: 'tower',
    title: '灯塔',
    contentMd: '选中段落',
  })
  return addNode(draft, { parentId: 'harbor', id: 'reply', title: '回信', contentMd: '另一段落' })
}

describe('主线与分支', () => {
  it('only automatically extends the current head; an explicit fork is always exploratory', () => {
    const root = createProject({ id: 'a', title: '潮水' })
    const fork = forkNode(root, 'root', { id: 'b', title: '分支' })
    expect(fork.nodes.at(-1)?.branchStatus).toBe('exploring')
    expect(fork.mainHeadId).toBe('root')
    const extended = addNode(fork, { parentId: 'root', id: 'c', title: '继续' })
    expect(extended.mainHeadId).toBe('c')
    expect(extended.nodes.at(-1)?.y).not.toBe(extended.nodes[1]?.y)
    expect(ancestors(story(), 'reply').map((n) => n.id)).toEqual(['night', 'harbor', 'reply'])
    expect(descendants(story(), 'night').map((n) => n.id)).toEqual([
      'island',
      'harbor',
      'tower',
      'reply',
    ])
    expect(lowestCommonAncestor(story(), 'tower', 'reply').id).toBe('night')
    expect(lowestCommonAncestor(story(), 'tower', 'island').id).toBe('island')
    expect(() => addNode(root, { parentId: 'root', id: 'root', title: '重复' })).toThrow()
  })
  it('promotes only the target path and restores all statuses, drafts and metadata', () => {
    const book = story()
    const source = structuredClone(book)
    const next = promote(book, 'reply')
    expect(book).toEqual(source)
    expect(next.nodes.map((n) => n.branchStatus)).toEqual([
      'mainline',
      'archived',
      'mainline',
      'archived',
      'mainline',
    ])
    expect(next.promotions).toHaveLength(1)
    expect(promote(next, 'reply')).toBe(next)
    expect(undoPromote(parseBackup(backupProject(next)))).toEqual(book)
    expect(() => undoPromote(book)).toThrow()
    const imported = addNode(next, { parentId: 'reply', id: 'e', title: '新稿' })
    expect(undoPromote(imported).nodes.at(-1)?.branchStatus).toBe('archived')
    expect(undoPromote(promote(next, 'island'))).toEqual(next)
    expect(undoPromote(promote(book, 'night'))).toEqual(book)
  })
  it('never exports exploratory/archived text to the mainline manuscript', () => {
    const book = story()
    const main = exportMainline(book)
    expect(main).toContain('紫色船票')
    expect(main).toContain('选中段落')
    expect(main).not.toContain('另一段落')
    const md = exportMainline(promote(book, 'reply'), 'md')
    expect(md).toContain('# 雾港的第十三声')
    expect(md).toContain('## 回信')
    expect(md).not.toContain('紫色船票')
    expect(md).not.toContain('选中段落')
    expect(md.indexOf('夜班')).toBeLessThan(md.indexOf('留港'))
  })
  it('refuses unconfirmed cascades and removes obsolete links and log entries together', () => {
    const book = addEdge(promote(story(), 'reply'), {
      id: 'echo',
      sourceId: 'night',
      targetId: 'reply',
      type: 'callback',
      label: '回响',
    })
    expect(() => deleteNode(book, 'night', true)).toThrow()
    expect(() => deleteNode(book, 'harbor')).toThrow()
    expect(deleteNode(book, 'reply').mainHeadId).toBe('harbor')
    const next = deleteNode(book, 'harbor', true)
    expect(next.mainHeadId).toBe('night')
    expect(next.promotions).toEqual([])
    expect(next.edges).toEqual([])
    expect(next.nodes.map((n) => n.id)).toEqual(['night', 'island', 'tower'])
  })
})

describe('导入与版本', () => {
  it('preserves Unicode, BOM-tolerant JSON and every valid draft detail', () => {
    const source = updateNode(story(), 'night', {
      contentMd: '  海风🌊\n\n她说 “hello”。\r\n',
      beats: ['相遇'],
    })
    expect(parseBackup(`\uFEFF${backupProject(source)}`)).toEqual(source)
    expect(countNovelWords('雾中AI 2026🌊。')).toBe(4)
    expect(countNovelWords('雾中AI 2026🌊。', 'han')).toBe(2)
    expect(countNovelWords('雾 中🌊。', 'characters')).toBe(4)
    expect(countNovelWords('こんにちは')).toBe(5)
    expect(countNovelWords('')).toBe(0)
    expect(() => parseBackup('{ broken: 1')).toThrow()
    expect(() => parseBackup('a'.repeat(LIMITS.backup + 1))).toThrow()
  })
  it('rejects versions, shape drift, non-finite values and structural edits via chapter patches', () => {
    const book = story()
    expect(() => validateProject({ ...book, version: 2 })).toThrow()
    expect(() => validateProject({ ...book, providers: [] })).toThrow()
    expect(() => updateNode(book, 'night', { x: Infinity })).toThrow()
    expect(() => updateNode(book, 'night', { povMode: 'first_person' })).toThrow()
    expect(() => updateNode(book, 'night', { povEntityId: 'unknown' })).toThrow()
    expect(() => updateNode(book, 'night', JSON.parse('{"branchStatus":"exploring"}'))).toThrow()
    expect(() => createProject({ id: 'constructor', title: '无效' })).toThrow()
    expect(() => createProject({ id: 'one', title: '   ' })).toThrow()
    expect(() => createProject({ id: 'one', title: 'a\u0000b' })).toThrow()
    expect(() =>
      setEntity(book, {
        id: 'lin',
        type: 'item',
        name: '琴',
        alive: true,
        location: '',
        aliases: [],
        description: '',
      }),
    ).toThrow()
    expect(() => setRule(book, { id: 'q', content: '', enabled: true })).toThrow()
    expect(setRule(book, { id: 'clock', content: '新规', enabled: false }).rules).toHaveLength(1)
  })
  it('guards forgotten roots, disconnected cycles, duplicate ids, dangling references and forged status', () => {
    const book = story()
    function changed(id: string, patch: Partial<Project['nodes'][number]>): Project {
      return { ...book, nodes: book.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }
    }
    for (const variant of [
      { ...book, mainHeadId: 'missing' },
      changed('tower', { parentId: 'unknown' }),
      changed('night', { parentId: 'reply' }),
      changed('reply', { id: 'night' }),
      changed('reply', { parentId: null }),
      changed('harbor', { parentId: 'reply' }),
      changed('reply', { branchStatus: 'mainline' }),
      changed('island', { parentId: 'tower' }),
      changed('harbor', {
        pendingDelta: { ...blankDelta(), characterUpdates: [{ entityId: 'ghost' }] },
      }),
    ])
      expect(() => validateProject(variant)).toThrow()
    const edge = {
      id: 'e',
      sourceId: 'night',
      targetId: 'island',
      type: 'callback' as const,
      label: '钟声',
    }
    expect(() => addEdge(book, { ...edge, targetId: 'bad' })).toThrow()
    expect(() => addEdge(book, { ...edge, targetId: 'night' })).toThrow()
    expect(() => addEdge(addEdge(book, edge), { ...edge, id: 'e2' })).toThrow()
    expect(() => validateProject({ ...book, rules: [...book.rules, ...book.rules] })).toThrow()
    const log = { from: 'night', to: 'island', previous: [] }
    expect(() => validateProject({ ...book, promotions: [log] })).toThrow()
    expect(() => validateProject({ ...book, promotions: [{ ...log, from: 'island' }] })).toThrow()
    expect(() =>
      validateProject({
        ...book,
        promotions: [{ ...log, previous: [{ id: 'island', status: 'mainline' }] }],
      }),
    ).toThrow()
  })
  it('restores text and beats; protects pre-edit prose and caps history, not the draft', () => {
    let p = story()
    const prior = p.nodes.at(-1)
    p = updateNode(p, 'reply', { beats: ['试写'], contentMd: '初稿' }, 'before_ai')
    expect(p.nodes.at(-1)?.versions.at(-1)?.reason).toBe('before_ai')
    p = restoreVersion(p, 'reply', 0)
    expect(p.nodes.at(-1)?.contentMd).toBe(prior?.contentMd)
    expect(p.nodes.at(-1)?.beats).toEqual(prior?.beats)
    expect(() => restoreVersion(p, 'reply', 99)).toThrow()
    for (let i = 0; i < 55; i++) p = updateNode(p, 'reply', { contentMd: String(i) }, 'autosave')
    expect(p.nodes.at(-1)?.versions).toHaveLength(50)
    expect(p.nodes.at(-1)?.contentMd).toBe('54')
  })
  it('provides deterministic offline writing prompts with no neighboring branch material', () => {
    const book = story()
    const suggestion = suggestContinuation(book, 'harbor', '先发出信号')
    expect(suggestion).toContain('先发出信号')
    expect(suggestion).not.toContain('紫色船票')
    expect(suggestContinuation(book, 'harbor', '先发出信号')).toBe(suggestion)
    expect(suggestContinuation(createProject({ id: 'blank', title: '潮' }), 'root')).toContain(
      '细节',
    )
    const scene = updateNode(book, 'harbor', {
      openingMode: 'scene_cut',
      transitionNote: '三日之后',
    })
    expect(suggestContinuation(scene, 'harbor')).toContain('三日之后')
  })
})
