import type { Project, StoryNode } from '@inkloom/core'
import {
  Background,
  BackgroundVariant,
  type Edge,
  Handle,
  MiniMap,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  type ReactFlowInstance,
  useNodesState,
  useStore,
} from '@xyflow/react'
import {
  Archive,
  ArrowDownWideNarrow,
  ArrowRightFromLine,
  ChevronDown,
  Crosshair,
  GitBranch,
  Maximize,
  Minus,
  Plus,
  Redo2,
  Undo2,
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { chapterOrder, ink, labels, layout, move, type Positions, positions, words } from './graph'
import type { Change } from './useManuscript'
import '@xyflow/react/dist/style.css'

type StoryCard = Node<
  {
    id: string
    title: string
    depth: number
    excerpt: string
    words: number
    head: boolean
    status: StoryNode['branchStatus']
    review: StoryNode['consistencyStatus']
    pending: boolean
  },
  'chapter'
>
const reviewLabel = { clean: '', impacted: '回查', stale: '复核', warn: '提示', error: '冲突' }

const ChapterCard = memo(
  function ChapterCard({ data, selected }: NodeProps<StoryCard>) {
    const compact = useStore((s) => s.transform[2] < 0.5)
    return (
      <article
        className={['card', data.status, selected ? 'current' : '', compact ? 'compact' : ''].join(
          ' ',
        )}
      >
        <Handle position={Position.Left} type="target" isConnectable={false} />
        <div className="card-meta">
          <span className="chapter-label">
            {String(data.depth).padStart(2, '0')} · {labels[data.status]}
          </span>
          {data.head && <span className="badge">主线末章</span>}
          {!data.head && data.status === 'exploring' && <GitBranch size={14} />}
          {!data.head && data.status === 'archived' && <Archive size={14} />}
        </div>
        <h3>{data.title || '未命名章节'}</h3>
        {!compact && (
          <>
            <p>{data.excerpt || '这章还没有落笔'}</p>
            <div className="card-info">
              <span>{data.words.toLocaleString('zh-CN')} 字</span>
              {data.pending ? (
                <span className="review-dot">待确认</span>
              ) : (
                data.review !== 'clean' && (
                  <span className="review-dot">{reviewLabel[data.review]}</span>
                )
              )}
            </div>
          </>
        )}
        <Handle position={Position.Right} type="source" isConnectable={false} />
      </article>
    )
  },
  (prev, next) => prev.data === next.data && prev.selected === next.selected,
)
const nodeTypes = { chapter: ChapterCard }
type Props = {
  project: Project
  selected: string
  open: (id: string) => void
  change: Change
  showArchived: boolean
  setArchived: (show: boolean) => void
}
export function Canvas({ project, selected, open, change, showArchived, setArchived }: Props) {
  const [flow, setFlow] = useState<ReactFlowInstance<StoryCard, Edge> | null>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState<StoryCard>([])
  const [menu, setMenu] = useState(false)
  const [undo, setUndo] = useState<Positions | null>(null)
  const [redo, setRedo] = useState<Positions | null>(null)
  const viewport = useRef<HTMLElement>(null)
  const dragging = useRef(new Set<string>())
  const cache = useRef(new WeakMap<StoryNode, StoryCard['data']>())
  const order = useMemo(
    () =>
      chapterOrder(project.nodes).filter(
        ({ node }) => showArchived || node.branchStatus !== 'archived' || node.id === selected,
      ),
    [project.nodes, selected, showArchived],
  )
  // The map initially has no dimensions on phones (and while in focus mode).
  // Wait for React Flow to observe the visible viewport before fitting the book.
  // Keep the component mounted so switching tabs won't lose layout undo/redo.
  const hasNodes = nodes.length > 0
  useEffect(() => {
    const target = viewport.current
    if (!target || !flow || !hasNodes) return
    let visible = false
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      const shown = !!entry && entry.contentRect.width > 0 && entry.contentRect.height > 0
      if (shown && !visible) {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => {
            if (target.clientWidth && target.clientHeight)
              void flow.fitView({ padding: 0.27, maxZoom: 1.04 })
          })
        })
      } else if (!shown) cancelAnimationFrame(frame)
      visible = shown
    })
    observer.observe(target)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [flow, hasNodes])
  const lastSelected = useRef(selected)
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]))
      return order.map(({ node: n, depth }) => {
        const head = n.id === project.mainHeadId
        let data = cache.current.get(n)
        if (!data || data.head !== head || data.depth !== depth) {
          data = {
            id: n.id,
            title: n.title,
            depth,
            head,
            words: words(n),
            excerpt: (n.summary || n.beats[0] || n.contentMd || '').slice(0, 80),
            status: n.branchStatus,
            review: n.consistencyStatus,
            pending: !!n.pendingDelta,
          }
          cache.current.set(n, data)
        }
        const prior = old.get(n.id)
        if (prior && dragging.current.has(n.id)) return prior
        if (
          prior &&
          prior.data === data &&
          prior.selected === (n.id === selected) &&
          prior.position.x === n.x &&
          prior.position.y === n.y
        )
          return prior
        return {
          id: n.id,
          data,
          type: 'chapter' as const,
          selected: n.id === selected,
          position: { x: n.x, y: n.y },
          ariaLabel: `画布章节：${n.title}`,
        }
      })
    })
  }, [order, selected, project.mainHeadId, setNodes])
  const edges = useMemo(() => {
    const visible = new Set(order.map(({ node }) => node.id))
    const links: Edge[] = []
    for (const { node } of order)
      if (node.parentId && visible.has(node.parentId))
        links.push({
          id: `story-${node.id}`,
          source: node.parentId,
          target: node.id,
          selectable: false,
          style: {
            stroke: ink[node.branchStatus],
            strokeWidth: node.branchStatus === 'mainline' ? 2.5 : 1.5,
            strokeDasharray: node.branchStatus === 'mainline' ? 'none' : '5 5',
          },
        })
    for (const edge of project.edges)
      if (visible.has(edge.sourceId) && visible.has(edge.targetId))
        links.push({
          id: `ref-${edge.id}`,
          source: edge.sourceId,
          target: edge.targetId,
          label: edge.label || '关联',
          style: { stroke: '#9677b4', strokeWidth: 1.5, strokeDasharray: '2 5' },
          selectable: false,
        })
    return links
  }, [order, project.edges])
  useEffect(() => {
    if (!flow || lastSelected.current === selected) return
    lastSelected.current = selected
    const raf = requestAnimationFrame(() => {
      const node = flow.getNode(selected)
      if (!node) return
      void flow.setCenter(node.position.x + 116, node.position.y + 74, {
        zoom: Math.min(1, Math.max(flow.getZoom(), 0.6)),
        duration: 180,
      })
    })
    return () => cancelAnimationFrame(raf)
  }, [selected, flow])
  const fit = () => {
    void flow?.fitView({ padding: 0.25, maxZoom: 1.04, duration: 250 })
  }
  const markLayout = (direction: 'LR' | 'TB') => {
    setMenu(false)
    setUndo(positions(project))
    setRedo(null)
    change((p) => layout(p, direction))
    requestAnimationFrame(() => requestAnimationFrame(fit))
  }
  function applyHistory(points: Positions | null, which: 'undo' | 'redo') {
    if (!points) return
    setMenu(false)
    if (which === 'undo') {
      setUndo(null)
      setRedo(positions(project))
    } else {
      setRedo(null)
      setUndo(positions(project))
    }
    change((p) => move(p, points))
    requestAnimationFrame(() => requestAnimationFrame(fit))
  }
  return (
    <section ref={viewport} className="canvas" aria-label="故事画布">
      <ReactFlow<StoryCard, Edge>
        nodes={nodes}
        nodeTypes={nodeTypes}
        edges={edges}
        onNodesChange={onNodesChange}
        onInit={setFlow}
        onNodeClick={(_, n) => open(n.id)}
        onNodeDoubleClick={(_, n) => open(n.id)}
        onNodeDragStart={(_, n, others) => {
          dragging.current = new Set([n.id, ...others.map((x) => x.id)])
        }}
        onNodeDragStop={(_, n, others) => {
          dragging.current.clear()
          const points = new Map([...others, n].map((m) => [m.id, m.position]))
          setUndo(positions(project))
          setRedo(null)
          change((p) => move(p, points))
        }}
        fitView
        fitViewOptions={{ padding: 0.27, maxZoom: 1.04 }}
        nodesConnectable={false}
        deleteKeyCode={null}
        onlyRenderVisibleElements={true}
        minZoom={0.12}
        maxZoom={2}
        zoomOnDoubleClick={false}
        selectionOnDrag={false}
        panOnDrag={true}
        panActivationKeyCode="Space"
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.1} color="#c6cec5" />
        {nodes.length > 3 && (
          <MiniMap<StoryCard>
            nodeColor={(n) => ink[n.data.status]}
            zoomable
            pannable
            maskColor="#f6f7f3b8"
          />
        )}
      </ReactFlow>
      <div className="canvas-head">
        <button
          type="button"
          className="canvas-label"
          onClick={() => setMenu(!menu)}
          aria-expanded={menu}
        >
          画布排版
          <ChevronDown />
        </button>
        <button
          className="canvas-label"
          type="button"
          aria-pressed={showArchived}
          onClick={() => setArchived(!showArchived)}
        >
          <Archive />
          {showArchived ? '隐藏归档' : '显示归档'}
        </button>
        {menu && (
          <div className="layout-menu">
            <button type="button" onClick={() => markLayout('LR')}>
              <ArrowRightFromLine />
              横向排版
            </button>
            <button type="button" onClick={() => markLayout('TB')}>
              <ArrowDownWideNarrow />
              纵向排版
            </button>
            <button type="button" disabled={!undo} onClick={() => applyHistory(undo, 'undo')}>
              <Undo2 />
              撤销位置
            </button>
            <button type="button" disabled={!redo} onClick={() => applyHistory(redo, 'redo')}>
              <Redo2 />
              重做位置
            </button>
          </div>
        )}
      </div>
      <div className="canvas-controls">
        <button type="button" aria-label="缩小" title="缩小" onClick={() => void flow?.zoomOut()}>
          <Minus />
        </button>
        <button type="button" aria-label="放大" title="放大" onClick={() => void flow?.zoomIn()}>
          <Plus />
        </button>
        <button type="button" aria-label="适应画布" title="适应画布" onClick={fit}>
          <Maximize />
        </button>
        <button
          type="button"
          aria-label="定位主线末章"
          title="定位主线末章"
          onClick={() => {
            const target = project.nodes.find((n) => n.id === project.mainHeadId)
            if (target) {
              open(target.id)
              void flow?.setCenter(target.x + 116, target.y + 75, { zoom: 1, duration: 220 })
            }
          }}
        >
          <Crosshair />
        </button>
      </div>
    </section>
  )
}
