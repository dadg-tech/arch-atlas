import React, { forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react'
import type { CSSProperties, PointerEvent, RefObject } from 'react'
import type { AtlasDiagramEdge, AtlasDiagramNode, AtlasView, Bounds, ChronicleNode, Point } from './types'

const MIN_SCALE = 0.2
const MAX_SCALE = 2.5
const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
const ACTIVE = '#2dd4bf'

const palette = {
  sky: '#38bdf8',
  emerald: '#34d399',
  violet: '#a78bfa',
  amber: '#fbbf24',
  rose: '#fb7185',
  slate: '#94a3b8',
}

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

function semanticColor(color: string, kind = '', tech = ''): string {
  const type = kind.toLowerCase()
  const name = color.toLowerCase()
  if (/security|gotcha/.test(type) || /rose|red|#dc2626/.test(name)) return palette.rose
  if (/sqlite|storage|database|store|\bdata\b/.test(type + ' ' + tech.toLowerCase()) || /amber|orange|yellow|#d97706/.test(name)) return palette.amber
  if (/worker|outbox/.test(type) || /violet|purple|#7c3aed|#9333ea/.test(name)) return palette.violet
  if (/actor|external|person/.test(type) || /slate|gray|muted|#64748b/.test(name)) return palette.slate
  if (/web|client|frontend/.test(type) || /emerald|green|teal|web-sky|#059669/.test(name)) return palette.emerald
  if (/^#[0-9a-f]{6}$/i.test(color) && !/^#(?:2563eb|0284c7)$/i.test(color)) return color
  return palette.sky
}

function Arrow({ id, color }: { id: string; color: string }) {
  return (
    <marker id={id} viewBox="0 0 10 8" refX="9" refY="4" markerWidth="10" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
      <path d="M 0 0.5 L 9 4 L 0 7.5 L 2.3 4 Z" fill={color} />
    </marker>
  )
}

function Edge({ edge, color, marker, active, dimmed }: {
  edge: AtlasDiagramEdge; color: string; marker: string; active: boolean; dimmed: boolean
}) {
  const path = splinePath(edge.points)
  const label = edge.labelBBox
  const lines = edge.label?.split(/\r?\n/)
  return (
    <g className={`edge${active ? ' is-active' : ''}${dimmed ? ' is-dimmed' : ''}`} style={{ '--tone': color } as CSSProperties}>
      <path className="edge-target" d={path} />
      <path className="edge-line" d={path} markerEnd={`url(#${marker})`} strokeDasharray={edge.line === 'dashed' ? '7 5' : edge.line === 'dotted' ? '1 5' : undefined} />
      {active && <path className="edge-pulse" d={path} />}
      {label && lines && (
        <g className="edge-label">
          <rect x={label.x - 6} y={label.y - 3} width={label.width + 12} height={label.height + 6} rx="6" />
          <text x={label.x + label.width / 2} y={label.y + label.height / 2 - (lines.length - 1) * 8.5} textAnchor="middle" dominantBaseline="central">
            {lines.map((line, index) => <tspan key={index} x={label.x + label.width / 2} dy={index ? 17 : 0}>{line}</tspan>)}
          </text>
        </g>
      )}
    </g>
  )
}

type NodeAction = (id: string) => void

function Node({ node, count, selected, touched, active, dimmed, onSelect, onNavigate }: {
  node: AtlasDiagramNode; count: number; selected: boolean; touched: boolean; active: boolean; dimmed: boolean
  onSelect: NodeAction; onNavigate: NodeAction
}) {
  const compound = node.children.length > 0
  const tone = semanticColor(node.color, node.kind, node.technology ?? '')
  const drill = node.navigateTo
  const classes = [
    compound ? 'graph-node graph-group' : 'graph-node graph-card',
    selected && 'is-selected',
    touched && 'is-touched',
    active && 'is-active',
    dimmed && 'is-dimmed',
  ].filter(Boolean).join(' ')
  const { x, y, width, height } = node
  const headerHeight = Math.min(height, 52)

  return (
    <g className={classes} style={{ '--tone': tone } as CSSProperties}>
      {compound && <rect className="group-frame" x={x} y={y} width={width} height={height} rx="14" />}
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
            <span className="node-dot" />
            <span className="node-title">{node.title}</span>
            {!!count && <span className="node-count" aria-label={`Коммиты: ${count}`}>{count}</span>}
            {drill && (
              <button className="node-drill" type="button" aria-label={`Открыть детальный вид: ${node.title}`} title="Открыть детальный вид" onClick={() => onNavigate(drill)}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 12 12 4M5 4h7v7" /></svg>
              </button>
            )}
          </div>
          {!compound && node.technology && <span className="node-tech">{node.technology}</span>}
          {!compound && node.description && height >= (node.technology ? 104 : 80) && <span className="node-description">{node.description}</span>}
          {!compound && node.tags.length > 0 && <div className="node-tags" aria-label={node.tags.join(', ')}>{node.tags.slice(0, 4).map((tag) => <i key={tag} />)}</div>}
        </div>
      </foreignObject>
    </g>
  )
}

interface SceneProps {
  view: AtlasView
  index: Record<string, ChronicleNode>
  selectedId: string | null
  touchedIds: ReadonlySet<string> | null
  activeEdges: AtlasDiagramEdge[] | undefined
  onSelect: NodeAction
  onNavigate: NodeAction
}

const Scene = memo(function Scene({ view, index, selectedId, touchedIds, activeEdges, onSelect, onNavigate }: SceneProps) {
  const { x, y, width, height } = view.bounds
  const groups = useMemo(() => view.nodes.filter((node) => node.children.length).sort((a, b) => a.level - b.level), [view])
  const leaves = useMemo(() => view.nodes.filter((node) => !node.children.length), [view])
  const edgeColors = useMemo(() => [...new Set(view.edges.map((edge) => semanticColor(edge.color, edge.kind)))], [view])
  const flowNodes = activeEdges && new Set(activeEdges.flatMap((edge) => [edge.source, edge.target]))
  const flowEdges = activeEdges && new Set(activeEdges.map((edge) => edge.id))

  function nodeCard(node: AtlasDiagramNode) {
    const active = flowNodes?.has(node.id) ?? false
    const touched = touchedIds?.has(node.id) ?? false
    const dimmed = !node.children.length && (flowNodes ? !active && !touched : !!touchedIds && !touched)
    return <Node key={node.id} node={node} count={index[node.id]?.commitCount ?? 0} selected={selectedId === node.id}
      touched={touched} active={active} dimmed={dimmed} onSelect={onSelect} onNavigate={onNavigate} />
  }

  return (
    <svg className="diagram" width={Math.max(1, width)} height={Math.max(1, height)} viewBox={`${x} ${y} ${Math.max(1, width)} ${Math.max(1, height)}`} style={{ left: x, top: y }}>
      <defs>
        {edgeColors.map((color, idx) => <Arrow key={color} id={`edge-arrow-${idx}`} color={color} />)}
        <Arrow id="flow-arrow" color={ACTIVE} />
      </defs>
      {groups.map(nodeCard)}
      {view.edges.map((edge) => {
        const active = flowEdges?.has(edge.id) ?? false
        const color = semanticColor(edge.color, edge.kind)
        return <Edge key={edge.id} edge={edge} color={active ? ACTIVE : color}
          marker={active ? 'flow-arrow' : `edge-arrow-${edgeColors.indexOf(color)}`}
          active={active} dimmed={!!flowEdges && !active} />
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
