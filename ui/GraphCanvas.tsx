import React, { forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react'
import type { CSSProperties, PointerEvent, RefObject } from 'react'
import { collectNeighborhood, computeHeatLevel, edgeMidpoint, isExternalNode, resolveNodeGlyph, semanticRole } from './semantics'
import type { HeatLevel, NodeGlyphKind } from './semantics'
import type { AtlasDiagramEdge, AtlasDiagramNode, AtlasView, Bounds, ChronicleNode, Point } from './types'

export { semanticRole } from './semantics'

const MIN_SCALE = 0.2
const MAX_SCALE = 2.5
const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
const ACTIVE = '#2dd4bf'

export function splinePath(points: Point[]): string {
  if (!points.length) return ''
  const coordinate = ([x, y]: Point) => `${x} ${y}`
  let path = 'M ' + coordinate(points[0])
  if ((points.length - 1) % 3 !== 0) {
    return path + points.slice(1).map((point) => ' L ' + coordinate(point)).join('')
  }
  for (let index = 1; index < points.length; index += 3) {
    path += ' C ' + points.slice(index, index + 3).map(coordinate).join(' ')
  }
  return path
}

function Arrow({ id, color }: { id: string; color: string }) {
  return (
    <marker id={id} viewBox="0 0 10 8" refX="9" refY="4" markerWidth="10" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M 0 0.5 L 9 4 L 0 7.5 L 2.3 4 Z" fill={color} />
    </marker>
  )
}

function Edge({ edge, color, marker, active, selected, dimmed, muted, onSelect }: {
  edge: AtlasDiagramEdge; color: string; marker: string; active: boolean; selected: boolean; dimmed: boolean; muted: boolean
  onSelect: (id: string) => void
}) {
  const path = splinePath(edge.points)
  const label = edge.labelBBox
  const lines = edge.label?.split(/\r?\n/)
  const midpoint = edge.stepIndex != null && !label ? edgeMidpoint(edge.points) : null
  const badge = edge.stepIndex == null ? null
    : label ? { x: label.x - 19, y: label.y + label.height / 2 }
      : midpoint ? { x: midpoint[0], y: midpoint[1] } : null
  const ariaLabel = edge.label ? `Связь: ${edge.label}` : 'Связь'
  const select = (event: React.MouseEvent) => {
    event.stopPropagation()
    onSelect(edge.id)
  }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    event.stopPropagation()
    onSelect(edge.id)
  }
  return (
    <g className={`edge${active ? ' is-active' : ''}${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}${muted ? ' is-muted' : ''}`} style={{ '--tone': color } as CSSProperties}>
      <path className="edge-target" d={path} role="button" tabIndex={0} aria-label={ariaLabel} aria-pressed={selected} onClick={select} onKeyDown={onKeyDown} />
      <path className="edge-line" d={path} markerEnd={`url(#${marker})`} strokeDasharray={edge.line === 'dashed' ? '7 5' : edge.line === 'dotted' ? '1 5' : undefined} />
      {active && <path className="edge-pulse" d={path} />}
      {label && lines && (
        <g className="edge-label" onClick={select}>
          <rect x={label.x - 6} y={label.y - 3} width={label.width + 12} height={label.height + 6} rx="6" />
          <text x={label.x + label.width / 2} y={label.y + label.height / 2 - (lines.length - 1) * 8.5} textAnchor="middle" dominantBaseline="central">
            {lines.map((line, index) => <tspan key={index} x={label.x + label.width / 2} dy={index ? 17 : 0}>{line}</tspan>)}
          </text>
        </g>
      )}
      {badge && edge.stepIndex != null && (
        <g className="edge-step-badge" aria-hidden="true">
          <circle cx={badge.x} cy={badge.y} r="11" />
          <text x={badge.x} y={badge.y} textAnchor="middle" dominantBaseline="central">{edge.stepIndex}</text>
        </g>
      )}
    </g>
  )
}

function NodeGlyph({ kind }: { kind: NodeGlyphKind }) {
  if (kind === 'default') return <span className="node-dot" />
  const shapes: Record<Exclude<NodeGlyphKind, 'default'>, React.ReactNode> = {
    person: (
      <>
        <circle cx="8" cy="4.9" r="2.6" />
        <path d="M3 13.2c.4-2.5 2.2-4.2 5-4.2s4.6 1.7 5 4.2" />
      </>
    ),
    browser: (
      <>
        <rect x="2" y="2.8" width="12" height="10.4" rx="2" />
        <path d="M2 6.2h12M4.6 4.5h.01" />
      </>
    ),
    queue: (
      <>
        <path d="M2.5 4.2h11M2.5 8h11M2.5 11.8h7" />
      </>
    ),
    cylinder: (
      <>
        <ellipse cx="8" cy="4" rx="5" ry="2" />
        <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4" />
        <path d="M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
      </>
    ),
    storage: (
      <>
        <path d="M2.5 5.5 8 2.8l5.5 2.7v5L8 13.2 2.5 10.5Z" />
        <path d="M2.5 5.5 8 8.2l5.5-2.7M8 8.2v5" />
      </>
    ),
    external: (
      <>
        <path d="M9.5 2.8h3.7v3.7M13.2 2.8 8 8" />
        <path d="M7 4.2H4.4A1.6 1.6 0 0 0 2.8 5.8v5.8a1.6 1.6 0 0 0 1.6 1.6h5.8a1.6 1.6 0 0 0 1.6-1.6V9.9" />
      </>
    ),
  }
  return (
    <svg className="node-glyph" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {shapes[kind]}
    </svg>
  )
}

type NodeAction = (id: string) => void

function Node({ node, count, heatLevel, selected, touched, active, dimmed, muted, onSelect, onNavigate }: {
  node: AtlasDiagramNode; count: number; heatLevel: HeatLevel; selected: boolean; touched: boolean; active: boolean; dimmed: boolean; muted: boolean
  onSelect: NodeAction; onNavigate: NodeAction
}) {
  const compound = node.children.length > 0
  const tone = semanticRole(node.color, node.kind, node.technology ?? '').color
  const drill = node.navigateTo
  const classes = [
    compound ? 'graph-node graph-group' : 'graph-node graph-card',
    !compound && isExternalNode(node.kind) && 'is-external',
    drill && 'is-drillable',
    selected && 'is-selected',
    touched && 'is-touched',
    active && 'is-active',
    dimmed && 'is-dimmed',
    muted && 'is-muted',
  ].filter(Boolean).join(' ')
  const { x, y, width, height } = node
  const headerHeight = Math.min(height, 52)

  return (
    <g className={classes} style={{ '--tone': tone } as CSSProperties} data-level={compound ? Math.min(node.level, 3) : undefined} data-heat={heatLevel || undefined}>
      {compound && <rect className="group-frame" x={x} y={y} width={width} height={height} rx="14" />}
      {compound && <rect className="group-header-bg" x={x + 1} y={y + 1} width={Math.max(0, width - 2)} height={Math.max(0, headerHeight - 1)} rx="13" />}
      <rect
        className={compound ? 'group-target' : 'card-frame'}
        x={x} y={y} width={width} height={compound ? headerHeight : height} rx="12"
        role="button" tabIndex={0} aria-label={node.title} aria-pressed={selected}
        onClick={() => onSelect(node.id)}
        onDoubleClick={drill ? () => onNavigate(drill) : undefined}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          onSelect(node.id)
        }}
      />
      {!compound && <path className="card-accent" d={`M ${x + 13} ${y + 1.5} H ${x + width - 13}`} />}
      <foreignObject className="node-overlay" x={x} y={y} width={width} height={compound ? headerHeight : height}>
        <div className={compound ? 'group-content' : 'card-content'}>
          <div className="node-heading">
            {compound ? <span className="node-dot" /> : <NodeGlyph kind={resolveNodeGlyph(node.shape, node.kind)} />}
            <span className="node-title">{node.title}</span>
            {!!count && (
              <span className="node-count" title={`Коммитов в git-хронике: ${count}`} aria-label={`Коммитов в git-хронике: ${count}`}
                onClick={() => onSelect(node.id)} onDoubleClick={drill ? () => onNavigate(drill) : undefined}>
                <svg className="commit-glyph" width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><circle cx="6" cy="6" r="2.1" /><path d="M1 6h2.9M8.1 6H11" /></svg>
                {count}
              </span>
            )}
            {drill && (
              <button className="node-drill" type="button" aria-label={`Открыть детальный вид: ${node.title}`} title="Открыть детальный вид (или двойной клик)" onClick={() => onNavigate(drill)}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 12 12 4M5 4h7v7" /></svg>
              </button>
            )}
          </div>
          {!compound && node.technology && <span className="node-tech">{node.technology}</span>}
          {!compound && node.description && height >= (node.technology ? 104 : 80) && <span className="node-description">{node.description}</span>}
          {!compound && node.tags.length > 0 && (
            <div className="node-tags" title={node.tags.join(', ')} aria-label={node.tags.join(', ')}
              onClick={() => onSelect(node.id)} onDoubleClick={drill ? () => onNavigate(drill) : undefined}>
              {node.tags.slice(0, 3).map((tag) => <span className="node-tag" key={tag}>#{tag}</span>)}
              {node.tags.length > 3 && <span className="node-tag node-tag-more">+{node.tags.length - 3}</span>}
            </div>
          )}
        </div>
      </foreignObject>
    </g>
  )
}

interface SceneProps {
  view: AtlasView
  index: Record<string, ChronicleNode>
  selectedId: string | null
  selectedEdgeId?: string | null
  touchedIds: ReadonlySet<string> | null
  activeEdges: AtlasDiagramEdge[] | undefined
  heatmap?: boolean
  onSelect: NodeAction
  onNavigate: NodeAction
  onSelectEdge?: (id: string) => void
}

type SceneFocus =
  | { kind: 'flow'; nodes: ReadonlySet<string>; edges: ReadonlySet<string>; touched: ReadonlySet<string> | null }
  | { kind: 'touched'; touched: ReadonlySet<string> }
  | { kind: 'edge'; source: string; target: string }
  | { kind: 'neighborhood'; nodes: ReadonlySet<string>; edges: ReadonlySet<string> }

const ignoreEdgeSelect = () => {}

const Scene = memo(function Scene({
  view, index, selectedId, selectedEdgeId = null, touchedIds, activeEdges, heatmap = false, onSelect, onNavigate, onSelectEdge = ignoreEdgeSelect,
}: SceneProps) {
  const { x, y, width, height } = view.bounds
  const groups = useMemo(() => view.nodes.filter((node) => node.children.length).sort((a, b) => a.level - b.level), [view])
  const leaves = useMemo(() => view.nodes.filter((node) => !node.children.length), [view])
  const maxCommits = useMemo(() => {
    if (!heatmap) return 0
    let max = 0
    for (const node of leaves) max = Math.max(max, index[node.id]?.commitCount ?? 0)
    return max
  }, [heatmap, leaves, index])
  const edgeColors = useMemo(() => [...new Set(view.edges.map((edge) => semanticRole(edge.color, edge.kind ?? '').color))], [view])
  const neighborhood = useMemo(() => collectNeighborhood(view, selectedId), [view, selectedId])
  const selectedEdge = useMemo(() => selectedEdgeId ? view.edges.find((edge) => edge.id === selectedEdgeId) ?? null : null, [view, selectedEdgeId])
  const selectedEdgeEndpoints = useMemo(() => new Set(selectedEdge ? [selectedEdge.source, selectedEdge.target] : []), [selectedEdge])
  const flowNodes = useMemo(() => activeEdges ? new Set(activeEdges.flatMap((edge) => [edge.source, edge.target])) : null, [activeEdges])
  const flowEdges = useMemo(() => activeEdges ? new Set(activeEdges.map((edge) => edge.id)) : null, [activeEdges])

  const focus: SceneFocus | null = flowNodes && flowEdges
    ? { kind: 'flow', nodes: flowNodes, edges: flowEdges, touched: touchedIds ?? null }
    : touchedIds
      ? { kind: 'touched', touched: touchedIds }
      : selectedEdge
        ? { kind: 'edge', source: selectedEdge.source, target: selectedEdge.target }
        : neighborhood && neighborhood.edges.size > 0
          ? { kind: 'neighborhood', nodes: neighborhood.nodes, edges: neighborhood.edges }
          : null

  function nodeCard(node: AtlasDiagramNode) {
    const leaf = !node.children.length
    let active = false
    let touched = false
    let dimmed = false
    let muted = false
    if (focus?.kind === 'flow') {
      active = focus.nodes.has(node.id)
      touched = focus.touched?.has(node.id) ?? false
      dimmed = leaf && !active && !touched && !selectedEdgeEndpoints.has(node.id)
    } else if (focus?.kind === 'touched') {
      touched = focus.touched.has(node.id)
      dimmed = leaf && !touched && !selectedEdgeEndpoints.has(node.id)
    } else if (focus?.kind === 'edge') {
      active = node.id === focus.source || node.id === focus.target
      dimmed = leaf && !active
    } else if (focus?.kind === 'neighborhood') {
      active = focus.nodes.has(node.id)
      muted = leaf && !active && !selectedEdgeEndpoints.has(node.id)
    }
    const count = index[node.id]?.commitCount ?? 0
    const heatLevel: HeatLevel = heatmap && leaf ? computeHeatLevel(count, maxCommits) : 0
    return <Node key={node.id} node={node} count={count} heatLevel={heatLevel} selected={selectedId === node.id}
      touched={touched} active={active} dimmed={dimmed} muted={muted} onSelect={onSelect} onNavigate={onNavigate} />
  }

  return (
    <svg className="diagram" width={Math.max(1, width)} height={Math.max(1, height)} viewBox={`${x} ${y} ${Math.max(1, width)} ${Math.max(1, height)}`} style={{ left: x, top: y }}>
      <defs>
        {edgeColors.map((color, idx) => <Arrow key={color} id={`edge-arrow-${idx}`} color={color} />)}
        <Arrow id="flow-arrow" color={ACTIVE} />
      </defs>
      {groups.map(nodeCard)}
      {view.edges.map((edge) => {
        const active = focus?.kind === 'flow' && focus.edges.has(edge.id)
        const selected = edge.id === selectedEdgeId
        const dimmed = !selected && (focus?.kind === 'flow' ? !active : focus?.kind === 'edge')
        const muted = focus?.kind === 'neighborhood' && !focus.edges.has(edge.id)
        const color = semanticRole(edge.color, edge.kind ?? '').color
        return <Edge key={edge.id} edge={edge} color={active ? ACTIVE : color}
          marker={active ? 'flow-arrow' : `edge-arrow-${edgeColors.indexOf(color)}`}
          active={active} selected={selected} dimmed={dimmed} muted={muted} onSelect={onSelectEdge} />
      })}
      {leaves.map(nodeCard)}
    </svg>
  )
})

interface Transform { x: number; y: number; scale: number }
interface Drag { id: number; clientX: number; clientY: number; transform: Transform; moved: boolean }

export interface CanvasHandle {
  fit: (smooth?: boolean) => void
  zoom: (factor: number) => void
  focus: (bounds: Bounds[], smooth: boolean, onlyIfOutside?: boolean) => void
}

interface CanvasProps extends SceneProps {
  onZoom: (percent: number) => void
  flowDock: RefObject<HTMLDivElement | null>
  onClearNode: () => void
}

export const GraphCanvas = forwardRef<CanvasHandle, CanvasProps>(function GraphCanvas({ onZoom, onClearNode, flowDock, ...scene }, ref) {
  const surface = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const transform = useRef<Transform>({ x: 0, y: 0, scale: 1 })
  const frame = useRef(0)
  const lastZoom = useRef(0)
  const smooth = useRef(false)
  const fitted = useRef(true)
  const drag = useRef<Drag | null>(null)
  const skipClick = useRef(false)
  const { view } = scene

  function paint(animate: boolean) {
    if (!layer.current) return
    const { x, y, scale } = transform.current
    smooth.current = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches
    layer.current.style.transition = smooth.current ? 'transform 230ms cubic-bezier(.2,.75,.25,1)' : 'none'
    layer.current.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`
    surface.current?.classList.toggle('is-overview', scale < 0.35)
    const percent = Math.round(scale * 100)
    if (percent !== lastZoom.current) {
      lastZoom.current = percent
      onZoom(percent)
    }
  }

  function setTransform(next: Transform, animate = false, batch = false) {
    transform.current = next
    cancelAnimationFrame(frame.current)
    if (batch) frame.current = requestAnimationFrame(() => paint(false))
    else paint(animate)
  }

  function stopAnimation() {
    if (!smooth.current || !layer.current) return
    const matrix = new DOMMatrixReadOnly(getComputedStyle(layer.current).transform)
    setTransform({ x: matrix.e, y: matrix.f, scale: matrix.a })
  }

  function usableSize() {
    const width = surface.current?.clientWidth ?? 0
    const height = surface.current?.clientHeight ?? 0
    const dockHeight = flowDock.current?.offsetHeight ?? 0
    const reserved = view.kind === 'dynamic' ? Math.min(Math.max(66, dockHeight + 26), height / 2) : 0
    return { width, height: Math.max(1, height - reserved) }
  }

  function center(bounds: Bounds, smooth: boolean, keepScale: boolean) {
    const { width, height } = usableSize()
    if (!width) return
    const maxScale = keepScale ? transform.current.scale : MAX_SCALE
    const pad = Math.min(40, width * 0.08, height * 0.08)
    const scale = Math.min(maxScale, (width - 2 * pad) / Math.max(1, bounds.width), (height - 2 * pad) / Math.max(1, bounds.height))
    setTransform({ x: (width - scale * bounds.width) / 2 - bounds.x * scale, y: (height - scale * bounds.height) / 2 - bounds.y * scale, scale }, smooth)
  }

  function fit(smooth = false) {
    fitted.current = true
    center(view.bounds, smooth, false)
  }

  function focus(items: Bounds[], animate: boolean, onlyIfOutside = false) {
    if (!items.length) return
    const x = Math.min(...items.map((item) => item.x))
    const y = Math.min(...items.map((item) => item.y))
    const right = Math.max(...items.map((item) => item.x + item.width))
    const bottom = Math.max(...items.map((item) => item.y + item.height))
    const { width, height } = usableSize()
    const camera = transform.current
    const inset = Math.min(24, width * 0.04, height * 0.04)
    if (onlyIfOutside && x * camera.scale + camera.x >= inset && y * camera.scale + camera.y >= inset &&
      right * camera.scale + camera.x <= width - inset && bottom * camera.scale + camera.y <= height - inset) return
    fitted.current = false
    center({ x, y, width: right - x, height: bottom - y }, animate, onlyIfOutside)
  }

  function zoomAt(factor: number, x: number, y: number, batch: boolean) {
    stopAnimation()
    const previous = transform.current
    if (previous.scale < MIN_SCALE && factor < 1) return
    const scale = clampScale(previous.scale * factor)
    if (previous.scale === scale) return
    fitted.current = false
    const ratio = scale / previous.scale
    setTransform({ scale, x: x - (x - previous.x) * ratio, y: y - (y - previous.y) * ratio }, false, batch)
  }

  useImperativeHandle(ref, () => ({
    fit,
    focus,
    zoom: (factor) => {
      const { width, height } = usableSize()
      zoomAt(factor, width / 2, height / 2, false)
    },
  }))

  useLayoutEffect(() => {
    const element = surface.current
    if (!element) return
    fit()
    let width = element.clientWidth
    let height = element.clientHeight
    const resize = new ResizeObserver(() => {
      const nextWidth = element.clientWidth
      const nextHeight = element.clientHeight
      if (width === nextWidth && height === nextHeight) return
      if (fitted.current) fit()
      else {
        const current = transform.current
        setTransform({ ...current, x: current.x + (nextWidth - width) / 2, y: current.y + (nextHeight - height) / 2 })
      }
      width = nextWidth
      height = nextHeight
    })
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1
      zoomAt(Math.exp(-event.deltaY * unit * 0.0015), event.clientX - rect.left, event.clientY - rect.top, true)
    }
    resize.observe(element)
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      cancelAnimationFrame(frame.current)
      resize.disconnect()
      element.removeEventListener('wheel', wheel)
    }
  }, [view, onZoom])

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return
    skipClick.current = false
    if ((event.target as Element).closest('button')) return
    stopAnimation()
    drag.current = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, transform: transform.current, moved: false }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    const dx = event.clientX - current.clientX
    const dy = event.clientY - current.clientY
    if (!current.moved) {
      if (Math.hypot(dx, dy) < 4) return
      current.moved = true
      skipClick.current = true
      fitted.current = false
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.classList.add('is-dragging')
    }
    setTransform({ ...current.transform, x: current.transform.x + dx, y: current.transform.y + dy }, false, true)
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return
    drag.current = null
    event.currentTarget.classList.remove('is-dragging')
  }

  return (
    <div className="graph-surface" ref={surface} aria-label="Диаграмма архитектуры"
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onPointerLeave={(event) => { if (drag.current && !drag.current.moved) end(event) }}
      onClickCapture={(event) => {
        if (skipClick.current && event.detail > 0) {
          skipClick.current = false
          event.stopPropagation()
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget || (event.target as Element).classList.contains('diagram')) onClearNode()
      }}>
      <div className="graph-layer" ref={layer}><Scene {...scene} /></div>
    </div>
  )
})
