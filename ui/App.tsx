import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import {
  ATLAS_PROTOCOL, buildAskPayload, clampId, clampProject, clipboardPrompt, isAllowedHostOrigin, originFromReferrer, parseHostMessage,
} from './bridge'
import type { AtlasOutgoing, Navigation } from './bridge'
import { GraphCanvas } from './GraphCanvas'
import type { CanvasHandle } from './GraphCanvas'
import { InlineNotes, InspectorPanel } from './InspectorPanel'
import type { InspectorTab } from './InspectorPanel'
import { collectEdgeLegend, collectViewLegend, pushViewTrail } from './semantics'
import type { AtlasDiagramEdge, AtlasDiagramNode, AtlasProjectBundle, AtlasProjects, AtlasView, ProjectSummary } from './types'

function readRoute(): { slug?: string; viewId?: string } {
  const route = /^\/project\/([^/]+)(?:\/view\/([^/]+))?\/?$/.exec(window.location.pathname)
  try {
    return route ? { slug: decodeURIComponent(route[1]), viewId: route[2] && decodeURIComponent(route[2]) } : {}
  } catch {
    return {}
  }
}

function viewPath(slug: string, viewId?: string) {
  const base = `/project/${encodeURIComponent(slug)}/`
  if (!viewId || viewId === '.' || viewId === '..') return base
  return base + `view/${encodeURIComponent(viewId)}/`
}

function updatePath(slug: string, viewId?: string) {
  const path = viewPath(slug, viewId)
  if (window.location.pathname !== path) window.history.replaceState(window.history.state, '', path + location.search + location.hash)
}

function useResource<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: boolean }>({})
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    async function load() {
      try {
        const response = await fetch(path, { signal: abort.signal })
        if (!response.ok) throw new Error(String(response.status))
        const data = await response.json() as T
        if (!abort.signal.aborted) setState({ data })
      } catch {
        if (!abort.signal.aborted) setState({ error: true })
      }
    }
    void load()
    return () => abort.abort()
  }, [path, attempt])
  return { ...state, retry: () => { setState({}); setAttempt((value) => value + 1) } }
}

function StatusScreen({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return <main className="status-screen"><p role="status">{children}</p>{retry && <button type="button" onClick={retry}>Повторить</button>}</main>
}

interface HostBridge {
  post: (message: AtlasOutgoing) => boolean
  connect: (receive: (message: Navigation) => void, ready: () => void) => () => void
}

export function App() {
  const [route, setRoute] = useState(readRoute)
  const projects = useResource<AtlasProjects>('/api/projects')
  const hostOrigin = useRef(window.parent === window ? null : originFromReferrer(document.referrer))
  const pending = useRef<Navigation | null>(null)
  const listener = useRef<{ receive: (message: Navigation) => void; ready: () => void } | null>(null)
  const bridge = useMemo<HostBridge>(() => ({
    post(message) {
      const origin = hostOrigin.current
      if (!origin || !isAllowedHostOrigin(origin) || window.parent === window) return false
      try {
        window.parent.postMessage(message, origin)
        return true
      } catch {
        return false
      }
    },
    connect(receive, ready) {
      listener.current = { receive, ready }
      if (pending.current) {
        receive(pending.current)
        pending.current = null
      }
      return () => { listener.current = null }
    },
  }), [])

  useLayoutEffect(() => {
    const receive = (event: MessageEvent<unknown>) => {
      const message = parseHostMessage(event.data, event.origin, window.parent !== window && event.source === window.parent)
      if (!message) return
      const newlyVerified = hostOrigin.current !== event.origin
      hostOrigin.current = event.origin
      if (message.type === 'host:ping' || newlyVerified) listener.current?.ready()
      if (message.type === 'host:navigate') {
        if (listener.current) listener.current.receive(message)
        else pending.current = { ...pending.current, ...message }
      }
    }
    const pop = () => setRoute(readRoute())
    window.addEventListener('message', receive)
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('message', receive)
      window.removeEventListener('popstate', pop)
    }
  }, [])

  if (projects.error) return <StatusScreen retry={projects.retry}>Не удалось загрузить список проектов.</StatusScreen>
  if (!projects.data) return <StatusScreen>Загружаем атлас…</StatusScreen>
  const items = projects.data.projects
  const selected = items.find((item) => item.slug === route.slug) ?? items[0]
  if (!selected) return <StatusScreen>В атласе пока нет проектов.</StatusScreen>
  return <Project key={selected.slug} summary={selected} initialView={route.viewId} projects={items} bridge={bridge}
    onProject={(slug) => {
      if (slug === selected.slug) return
      updatePath(slug)
      setRoute({ slug })
    }} />
}

interface ProjectProps {
  summary: ProjectSummary
  initialView?: string
  projects: ProjectSummary[]
  bridge: HostBridge
  onProject: (slug: string) => void
}

function Project(props: ProjectProps) {
  const project = useResource<AtlasProjectBundle>(`/api/project/${encodeURIComponent(props.summary.slug)}`)
  if (project.error) return <StatusScreen retry={project.retry}>Не удалось загрузить проект «{props.summary.title}».</StatusScreen>
  if (!project.data) return <StatusScreen>Загружаем проект «{props.summary.title}»…</StatusScreen>
  return <Workspace {...props} bundle={project.data} />
}

function stepsFor(view?: AtlasView): AtlasDiagramEdge[][] {
  if (view?.kind !== 'dynamic') return []
  const steps = new Map<number, AtlasDiagramEdge[]>()
  for (const [index, edge] of view.edges.entries()) {
    const key = edge.stepIndex ?? -(index + 1)
    const group = steps.get(key)
    if (group) group.push(edge)
    else steps.set(key, [edge])
  }
  return [...steps].sort(([a], [b]) => {
    if (a < 0 && b < 0) return b - a
    if (a < 0) return 1
    if (b < 0) return -1
    return a - b
  }).map(([, edges]) => edges)
}

function defaultView(views: AtlasView[], requested?: string) {
  return views.find((view) => view.id === requested) ?? views.find((view) => view.id === 'index') ?? views[0]
}

function contains(view: AtlasView | undefined, nodeId: string) {
  return view?.nodes.some((node) => node.id === nodeId) ?? false
}

function bestView(views: AtlasView[], current: AtlasView | undefined, nodeId: string) {
  if (contains(current, nodeId)) return current
  return views.find((view) => view.kind === 'element' && view.nodes.some((node) => node.id === nodeId && !node.children.length)) ??
    views.find((view) => view.kind === 'element' && contains(view, nodeId)) ?? views.find((view) => contains(view, nodeId))
}

function Icon({ name }: { name: 'leftRail' | 'rightRail' | 'chronicle' | 'heat' | 'select' | 'topology' | 'flow' | 'fit' | 'minus' | 'plus' | 'previous' | 'next' | 'play' | 'pause' }) {
  const paths = {
    leftRail: 'M2.5 3h11v10h-11zM6 3v10',
    rightRail: 'M2.5 3h11v10h-11zM10 3v10',
    chronicle: 'M8 2.5a5.5 5.5 0 1 1-5.2 3.7M2.5 2.5v3.2h3.2M8 5v3l2 1.1',
    heat: 'M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1m6.2 6.2 1.1 1.1m0-8.4-1.1 1.1m-6.2 6.2-1.1 1.1',
    select: 'm4.5 6.5 3.5 3.5 3.5-3.5',
    topology: 'M2 2.5h4v4H2zM10 9.5h4v4h-4zM6 4.5h6v5',
    flow: 'M2.5 8h11m-4-4 4 4-4 4',
    fit: 'M6 3H3v3m7-3h3v3m0 4v3h-3m-4 0H3v-3',
    minus: 'M4 8h8',
    plus: 'M4 8h8M8 4v8',
    previous: 'M13 8H3m0 0 4-4M3 8l4 4',
    next: 'M3 8h10m0 0-4-4m4 4-4 4',
    play: 'm5 3 8 5-8 5z',
    pause: 'M5.5 3.5v9m5-9v9',
  }
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d={paths[name]} /></svg>
}

const plurals = new Intl.PluralRules('ru')
function russianCount(value: number, [one, few, many]: [string, string, string]) {
  const form = plurals.select(value)
  return form === 'one' ? one : form === 'few' ? few : many
}

function DriftStatus({ drift, defaultBranch }: { drift: AtlasProjectBundle['chronicle']['drift']; defaultBranch: string }) {
  const branch = drift.defaultBranch || drift.branch || defaultBranch
  const remote = branch.startsWith('origin/') ? branch : `origin/${branch}`
  const behind = drift.behind
  const label = behind === null ? 'Git-статус неизвестен'
    : behind > 0 ? `${behind} ${russianCount(behind, ['коммит', 'коммита', 'коммитов'])} до ${remote}`
      : 'Актуально'
  return <div className={`drift-status${behind === 0 ? ' is-current' : behind ? ' is-behind' : ''}`} title={drift.error}>
    <span className="drift-dot" />
    <div><div>{label}</div>{drift.head && <code title={drift.head}>{drift.head.slice(0, 8)}</code>}</div>
  </div>
}

function FlowPlayer({ steps, step, playing, onMove, onStep, onPlay, onAll, dockRef }: {
  steps: AtlasDiagramEdge[][]; step: number | null; playing: boolean
  dockRef: RefObject<HTMLDivElement | null>
  onMove: (delta: number) => void; onStep: (index: number) => void; onPlay: () => void; onAll: () => void
}) {
  const notes = step === null ? [] : [...new Set(steps[step]?.map(({ notes }) => notes).filter((note): note is string => Boolean(note)))]
  const compact = steps.length > 16
  const activeStepRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (step === null) return
    activeStepRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [step])
  return (
    <div className="flow-dock" ref={dockRef}>
      {notes.length > 0 && <div className="flow-notes" aria-live="polite">{notes.map((note) => <p key={note}><InlineNotes text={note} /></p>)}</div>}
      {steps.length > 1 && (
        <div className={'flow-scrubber' + (compact ? ' is-compact' : '')} role="group" aria-label="Шаги потока">
          {steps.map((edges, idx) => {
            const edgeLabel = edges.find((edge) => edge.label)?.label
            const title = edgeLabel ? `Шаг ${idx + 1}: ${edgeLabel}` : `Шаг ${idx + 1}`
            return (
              <button type="button" key={idx} ref={step === idx ? activeStepRef : undefined}
                className={'flow-step-dot' + (step === idx ? ' is-current' : '') + (step !== null && idx < step ? ' is-visited' : '')}
                aria-label={`Шаг ${idx + 1}`} aria-current={step === idx ? 'step' : undefined} title={title}
                onClick={() => onStep(idx)}>
                {compact ? null : idx + 1}
              </button>
            )
          })}
        </div>
      )}
      <div className="flow-player" role="group" aria-label="Воспроизведение потока">
        <button type="button" className="icon-button" title="Предыдущий шаг (←)" aria-label="Предыдущий шаг" disabled={!steps.length || step === 0} onClick={() => onMove(-1)}><Icon name="previous" /></button>
        <strong aria-live="polite">{step === null ? 'Все шаги' : `Шаг ${step + 1} / ${steps.length}`}</strong>
        <button type="button" className="icon-button" title="Следующий шаг (→)" aria-label="Следующий шаг" disabled={!steps.length || step === steps.length - 1} onClick={() => onMove(1)}><Icon name="next" /></button>
        <span className="control-divider" />
        <button type="button" className="flow-auto" data-flow-play aria-pressed={playing} disabled={!steps.length} onClick={onPlay}><Icon name={playing ? 'pause' : 'play'} />{playing ? 'Пауза' : 'Авто'}</button>
        <button type="button" className="flow-all" disabled={step === null} onClick={onAll}>Все</button>
      </div>
    </div>
  )
}

function CanvasLegend({ view, embedded, narrow, dockHeight }: { view: AtlasView | undefined; embedded: boolean; narrow: boolean; dockHeight: number }) {
  const roles = useMemo(() => collectViewLegend(view), [view])
  const edgeStyles = useMemo(() => collectEdgeLegend(view), [view])
  const drillable = useMemo(() => view?.nodes.some((node) => Boolean(node.navigateTo)) ?? false, [view])
  const [open, setOpen] = useState(() => !embedded && !narrow)
  useEffect(() => {
    if (embedded || narrow) setOpen(false)
  }, [embedded, narrow])
  if (!roles.length) return null
  const bottom = view?.kind === 'dynamic' && dockHeight ? 14 + dockHeight + 10 : undefined
  return (
    <aside className={'canvas-legend' + (open ? ' is-open' : '')} aria-label="Легенда и подсказки" style={bottom ? { bottom } : undefined}>
      <button type="button" className="legend-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="legend-swatches" aria-hidden="true">{roles.slice(0, 3).map((role) => <i key={`${role.key}:${role.color}`} style={{ background: role.color }} />)}</span>
        <span>Легенда</span>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d={open ? 'm4.5 9.5 3.5-3.5 3.5 3.5' : 'm4.5 6.5 3.5 3.5 3.5-3.5'} /></svg>
      </button>
      {open && (
        <div className="legend-body">
          <ul className="legend-roles">
            {roles.map((role) => <li key={`${role.key}:${role.color}`}><i style={{ background: role.color }} aria-hidden="true" />{role.label}</li>)}
          </ul>
          {edgeStyles.length > 0 && (
            <ul className="legend-edges" aria-label="Типы связей">
              {edgeStyles.map((item) => (
                <li key={item.line}>
                  <svg width="18" height="8" viewBox="0 0 18 8" aria-hidden="true">
                    <line className={`is-${item.line}`} x1="1" y1="4" x2="17" y2="4" />
                  </svg>
                  {item.label}
                </li>
              ))}
            </ul>
          )}
          <p className="legend-hint">Клик — детали узла или связи{drillable && <> · ↗ или двойной клик — углубиться</>}</p>
        </div>
      )}
    </aside>
  )
}

function Workspace({ bundle, initialView, projects, bridge, onProject }: ProjectProps & { bundle: AtlasProjectBundle }) {
  const { project, views, chronicle } = bundle
  const embedded = window.parent !== window
  const [narrowViewport, setNarrowViewport] = useState(() => window.matchMedia('(max-width: 760px)').matches)
  const drawerMode = embedded || narrowViewport
  const [viewId, setViewId] = useState(() => defaultView(views, initialView)?.id)
  const [nodeId, setNodeId] = useState<string | null>(null)
  const [edgeId, setEdgeId] = useState<string | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [tab, setTab] = useState<InspectorTab>('node')
  const [left, setLeft] = useState(() => !embedded && window.innerWidth >= 960)
  const [right, setRight] = useState(false)
  const [step, setStep] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [viewTrail, setViewTrail] = useState<string[]>([])
  const [heatmap, setHeatmap] = useState(false)
  const [dockHeight, setDockHeight] = useState(0)
  const shell = useRef<HTMLDivElement>(null)
  const canvas = useRef<CanvasHandle>(null)
  const flowDock = useRef<HTMLDivElement>(null)
  const zoom = useRef(100)
  const zoomText = useRef<HTMLOutputElement>(null)
  const view = views.find((item) => item.id === viewId)
  const node = view?.nodes.find((item) => item.id === nodeId)
  const selectedEdge = view?.edges.find((item) => item.id === edgeId)
  const task = chronicle.tasks.find((item) => item.id === taskId)
  const touched = useMemo(() => task ? new Set(task.nodes) : null, [task])
  const steps = useMemo(() => stepsFor(view), [view])
  const hasCommitActivity = useMemo(() => Object.values(chronicle.nodes).some((entry) => entry.commitCount > 0), [chronicle.nodes])
  const stepWord = russianCount(steps.length, ['шаг', 'шага', 'шагов'])
  const activeEdges = step === null ? undefined : steps[step]
  const chronicleOpen = right && tab === 'tasks'
  const drawerOpen = drawerMode && (left || right)
  const prevDrawerMode = useRef(drawerMode)
  const prevDrawerOpen = useRef(false)
  const lastFocusRef = useRef<HTMLElement | SVGElement | null>(null)
  const leftSlotRef = useRef<HTMLDivElement>(null)
  const rightSlotRef = useRef<HTMLDivElement>(null)
  const drillTimer = useRef<number | null>(null)

  const cancelPendingDrillOpen = useCallback(() => {
    if (drillTimer.current !== null) {
      window.clearTimeout(drillTimer.current)
      drillTimer.current = null
    }
  }, [])

  useEffect(() => cancelPendingDrillOpen, [cancelPendingDrillOpen])
  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)')
    const update = () => setNarrowViewport(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    if (prevDrawerMode.current === drawerMode) return
    prevDrawerMode.current = drawerMode
    if (!drawerMode) return
    cancelPendingDrillOpen()
    setLeft(false)
    setRight(false)
  }, [cancelPendingDrillOpen, drawerMode])
  useEffect(() => {
    const wasOpen = prevDrawerOpen.current
    prevDrawerOpen.current = drawerOpen
    if (drawerOpen) {
      const active = document.activeElement
      if (!wasOpen && (active instanceof HTMLElement || active instanceof SVGElement)) {
        lastFocusRef.current = active
      }
      const container = right ? rightSlotRef.current : left ? leftSlotRef.current : null
      const target = container?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="-1"]')
      if (target && (!container?.contains(document.activeElement))) {
        target.focus({ preventScroll: true })
      }
    } else if (wasOpen) {
      const previous = lastFocusRef.current
      lastFocusRef.current = null
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [drawerOpen, left, right])
  useEffect(() => {
    if (view?.kind !== 'dynamic') {
      setDockHeight(0)
      return
    }
    const element = flowDock.current
    if (!element) return
    const update = () => setDockHeight(Math.ceil(element.getBoundingClientRect().height))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [view?.kind, view?.id])

  const closeDrawers = useCallback(() => {
    cancelPendingDrillOpen()
    setLeft(false)
    setRight(false)
  }, [cancelPendingDrillOpen])
  const openRight = useCallback(() => {
    cancelPendingDrillOpen()
    setRight(true)
    if (drawerMode) setLeft(false)
  }, [cancelPendingDrillOpen, drawerMode])
  const toggleLeft = useCallback(() => {
    cancelPendingDrillOpen()
    const next = !left
    setLeft(next)
    if (next && drawerMode) setRight(false)
  }, [cancelPendingDrillOpen, left, drawerMode])
  const toggleRight = useCallback(() => {
    cancelPendingDrillOpen()
    const next = !right
    setRight(next)
    if (next && drawerMode) setLeft(false)
  }, [cancelPendingDrillOpen, right, drawerMode])
  const toggleChronicle = useCallback(() => {
    if (right && tab === 'tasks') {
      setRight(false)
      return
    }
    setTab('tasks')
    openRight()
  }, [openRight, right, tab])

  const diagramTitles = useMemo(() => {
    const titles = new Map<string, string>()
    for (const item of views) for (const entry of item.nodes) if (!titles.has(entry.id)) titles.set(entry.id, entry.title)
    return titles
  }, [views])
  const titleForNode = useCallback((id: string) => chronicle.nodes[id]?.title ?? diagramTitles.get(id) ?? id, [chronicle.nodes, diagramTitles])

  const changeView = useCallback((id: string) => {
    cancelPendingDrillOpen()
    setPlaying(false)
    if (id === viewId) return
    setStep(null)
    setViewId(id)
    setEdgeId(null)
    setNodeId((selected) => selected && contains(views.find((item) => item.id === id), selected) ? selected : null)
  }, [cancelPendingDrillOpen, viewId, views])
  const chooseNode = useCallback((id: string, immediate = false) => {
    setPlaying(false)
    setEdgeId(null)
    setNodeId(id)
    setTab('node')
    cancelPendingDrillOpen()
    const targetNode = view?.nodes.find((item) => item.id === id)
    // In drawer mode, defer opening the backdrop on drillable nodes so double-click can reach the SVG target.
    if (drawerMode && !immediate && targetNode?.navigateTo) {
      drillTimer.current = window.setTimeout(() => {
        drillTimer.current = null
        openRight()
      }, 220)
      return
    }
    openRight()
  }, [cancelPendingDrillOpen, drawerMode, openRight, view])
  const chooseEdge = useCallback((id: string) => {
    setPlaying(false)
    setNodeId(null)
    setEdgeId(id)
    setTab('node')
    openRight()
  }, [openRight])
  const clearSelection = useCallback(() => {
    setNodeId(null)
    setEdgeId(null)
  }, [])
  const chooseTask = useCallback((id: string) => {
    setPlaying(false)
    setTaskId(id)
    setTab('tasks')
    openRight()
  }, [openRight])
  const chooseView = useCallback((id: string) => {
    if (!views.some((item) => item.id === id)) return
    setViewTrail([])
    changeView(id)
  }, [changeView, views])
  const drillToView = useCallback((targetId: string) => {
    if (!views.some((item) => item.id === targetId)) return
    setViewTrail((trail) => pushViewTrail(trail, viewId, targetId))
    changeView(targetId)
  }, [changeView, viewId, views])
  const jumpBreadcrumb = useCallback((index: number) => {
    const target = viewTrail[index]
    if (!target || !views.some((item) => item.id === target)) return
    setViewTrail(viewTrail.slice(0, index))
    changeView(target)
  }, [changeView, viewTrail, views])
  const focusNode = useCallback((id: string) => {
    const target = bestView(views, view, id)
    if (!target) return
    if (target.id !== viewId) setViewTrail([])
    changeView(target.id)
    setEdgeId(null)
    setNodeId(id)
    setFocus(id)
  }, [changeView, view, viewId, views])
  const onZoom = useCallback((percent: number) => {
    zoom.current = percent
    if (zoomText.current) zoomText.current.textContent = `${percent}%`
  }, [])

  const receive = useCallback(({ viewId: requested, nodeId: target, taskId: taskTarget }: Navigation) => {
    const requestedView = views.find((item) => item.id === requested)
    if (target) {
      const destination = bestView(views, requestedView ?? view, target)
      if (destination) {
        if (destination.id !== viewId) setViewTrail([])
        changeView(destination.id)
        chooseNode(target, true)
        setFocus(target)
      } else if (requestedView) {
        if (requestedView.id !== viewId) setViewTrail([])
        changeView(requestedView.id)
      }
    } else if (requestedView) {
      if (requestedView.id !== viewId) setViewTrail([])
      changeView(requestedView.id)
    }
    if (taskTarget && chronicle.tasks.some((item) => item.id === taskTarget)) chooseTask(taskTarget)
  }, [changeView, chooseNode, chooseTask, chronicle.tasks, view, viewId, views])

  const selection = useMemo(() => ({
    protocol: ATLAS_PROTOCOL, project: clampProject(project.slug), viewId: clampId(viewId) ?? null,
    nodeId: clampId(nodeId) ?? null, taskId: clampId(taskId) ?? null,
  }), [project.slug, viewId, nodeId, taskId])
  const ready = useCallback(() => {
    const slug = clampProject(project.slug)
    if (slug) bridge.post({ protocol: ATLAS_PROTOCOL, type: 'atlas:ready', project: slug, viewId: clampId(viewId) ?? null })
  }, [bridge, project.slug, viewId])

  useLayoutEffect(() => bridge.connect(receive, ready), [bridge, receive, ready])
  useEffect(ready, [ready])
  useEffect(() => {
    if (selection.project) bridge.post({ ...selection, project: selection.project, type: 'atlas:selection' })
  }, [bridge, selection])
  useLayoutEffect(() => updatePath(project.slug, viewId), [project.slug, viewId])
  useEffect(() => {
    const target = defaultView(views, initialView)
    const requested = clampId(new URLSearchParams(location.search).get('node'))
    if (requested && bestView(views, target, requested)) {
      receive({ protocol: ATLAS_PROTOCOL, type: 'host:navigate', nodeId: requested, viewId: target?.id })
    } else if (target) chooseView(target.id)
    // Apply URL targets from popstate without resetting locally chosen views.
  }, [initialView, views])
  useLayoutEffect(() => {
    if (!focus) return
    const entry = view?.nodes.find((item) => item.id === focus)
    if (entry) canvas.current?.focus([entry], !shell.current?.classList.contains('keyboard-action'))
    setFocus(null)
  }, [focus, view])
  useLayoutEffect(() => {
    if (!activeEdges || !view) return
    const endpoints = new Set(activeEdges.flatMap(({ source, target }) => [source, target]))
    canvas.current?.focus(view.nodes.filter((item) => endpoints.has(item.id)), !shell.current?.classList.contains('keyboard-action'), true)
  }, [activeEdges, view])

  const move = useCallback((direction: number) => {
    setPlaying(false)
    if (steps.length) setStep((current) => current === null ? (direction > 0 ? 0 : steps.length - 1) : Math.max(0, Math.min(steps.length - 1, current + direction)))
  }, [steps.length])
  const allSteps = useCallback(() => {
    setStep(null)
    setPlaying(false)
  }, [])
  const goToStep = useCallback((index: number) => {
    setPlaying(false)
    setStep(index)
  }, [])
  function togglePlay() {
    if (playing) setPlaying(false)
    else {
      if (step === null || step === steps.length - 1) setStep(0)
      setPlaying(true)
    }
  }

  useEffect(() => {
    if (!playing || step === null) return
    const timer = window.setTimeout(() => {
      if (step < steps.length - 1) setStep(step + 1)
      else setPlaying(false)
    }, 2600)
    return () => window.clearTimeout(timer)
  }, [playing, step, steps.length])

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
      const key = event.key.toLowerCase()
      if (key === 'escape' && drawerMode && (left || right)) {
        event.preventDefault()
        shell.current?.classList.add('keyboard-action')
        closeDrawers()
        return
      }
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
      if (!['0', 'f', '[', ']', 'escape'].includes(key) && !(steps.length && ['arrowleft', 'arrowright'].includes(key))) return
      event.preventDefault()
      shell.current?.classList.add('keyboard-action')
      if (key === '0' || key === 'f') canvas.current?.fit()
      else if (key === '[') toggleLeft()
      else if (key === ']') toggleRight()
      else if (key === 'arrowleft' || key === 'arrowright') move(key === 'arrowleft' ? -1 : 1)
      else if (step !== null || playing) allSteps()
      else {
        clearSelection()
        setTaskId(null)
      }
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [allSteps, clearSelection, closeDrawers, drawerMode, left, move, playing, right, step, steps.length, toggleLeft, toggleRight])

  async function ask(question: string) {
    const context = [node?.metadata, ...(task?.nodes ?? []).map((id) => chronicle.nodes[id])].filter(Boolean)
    const built = buildAskPayload({
      project: project.slug,
      projectRoot: project.repoPath,
      cbmProject: project.cbmProject,
      viewId,
      viewTitle: view?.title,
      nodeId: node?.id,
      nodeTitle: node?.title,
      nodeTech: node?.technology ?? (node ? chronicle.nodes[node.id]?.tech : undefined) ?? undefined,
      watchedPaths: context.flatMap((item) => item?.watchedPaths ?? []),
      kbRefs: context.flatMap((item) => item ? [...item.kbRefs, ...item.adr] : []),
      taskId: task?.id,
      taskTitle: task?.title,
      taskSummary: task && [task.why, task.decision, task.tradeoffs].filter(Boolean).join('\n') || undefined,
      commits: task?.commits ?? (node ? chronicle.nodes[node.id]?.recentCommits : undefined) ?? [],
      question,
    })
    if ('error' in built) return { text: built.error, success: false }
    if (bridge.post({ protocol: ATLAS_PROTOCOL, type: 'atlas:ask', payload: built.payload })) {
      return { text: 'Вопрос отправлен в T3 Code.', success: true }
    }
    try {
      await navigator.clipboard.writeText(clipboardPrompt(built.payload))
      return { text: embedded ? 'Связь с T3 Code не подтверждена. Вопрос и контекст скопированы.' : 'Вопрос и контекст скопированы.', success: true }
    } catch {
      return { text: embedded ? 'Связь с T3 Code не подтверждена. Буфер обмена недоступен.' : 'Не удалось скопировать вопрос в буфер обмена.', success: false }
    }
  }

  return (
    <div className="atlas" ref={shell} data-left={left} data-right={right} data-embedded={embedded} data-drawer={drawerMode} onPointerDownCapture={(event) => {
      shell.current?.classList.remove('keyboard-action')
      if (!(event.target as Element).closest('[data-flow-play]')) setPlaying(false)
    }}>
      <header className="toolbar">
        <button type="button" className="icon-button rail-toggle" aria-label="Панель видов" aria-expanded={left} aria-controls="atlas-navigation"
          title="Панель видов ([)" onClick={toggleLeft}><Icon name="leftRail" /></button>
        {projects.length > 1 ? <label className="project-select">
          <select aria-label="Проект" value={project.slug} onChange={(event) => onProject(event.target.value)}>
            {projects.map((entry) => <option key={entry.slug} value={entry.slug}>{entry.title}</option>)}
          </select><Icon name="select" />
        </label> : <span className="project-badge" title={project.title}>{project.title}</span>}
        <span className="toolbar-divider" />
        <div className="view-heading">
          <h1 title={view?.title}>{view?.title ?? 'Архитектура'}</h1>
          {view && <span className={'view-kind' + (view.kind === 'dynamic' ? ' is-flow' : '')}>{view.kind === 'dynamic' ? `Поток · ${steps.length} ${stepWord}` : 'Топология'}</span>}
        </div>
        <div className="toolbar-controls">
          <button type="button" className="chronicle-toggle" aria-pressed={chronicleOpen} data-has-task={taskId !== null} title="Хроника проекта"
            onClick={toggleChronicle}>
            <Icon name="chronicle" /><span>Хроника</span>
            {chronicle.tasks.length > 0 && <span className="count">{chronicle.tasks.length}</span>}
          </button>
          {hasCommitActivity && (
            <button type="button" className="heat-toggle" aria-pressed={heatmap} title="Подсветка активности коммитов"
              onClick={() => setHeatmap((value) => !value)}>
              <Icon name="heat" /><span>Активность</span>
            </button>
          )}
          <span className="toolbar-divider" />
          <div className="zoom-controls" role="group" aria-label="Масштаб">
            <button type="button" className="icon-button" title="Уменьшить" aria-label="Уменьшить" onClick={() => canvas.current?.zoom(1 / 1.2)} disabled={!view}><Icon name="minus" /></button>
            <output ref={zoomText} className="zoom-value" aria-label="Текущий масштаб">{zoom.current}%</output>
            <button type="button" className="icon-button" title="Увеличить" aria-label="Увеличить" onClick={() => canvas.current?.zoom(1.2)} disabled={!view}><Icon name="plus" /></button>
          </div>
          <button type="button" className="fit-button" title="По размеру (0 или F)" aria-label="По размеру" onClick={() => canvas.current?.fit(true)} disabled={!view}><Icon name="fit" /><span>По размеру</span></button>
          <span className="toolbar-divider" />
          <button type="button" className="icon-button rail-toggle" aria-label="Инспектор" aria-expanded={right} aria-controls="atlas-inspector"
            title="Инспектор (])" onClick={toggleRight}><Icon name="rightRail" /></button>
        </div>
      </header>
      <div className="workspace">
        {drawerOpen && <div className="drawer-backdrop" aria-hidden="true" onClick={closeDrawers} />}
        <div className="left-slot" ref={leftSlotRef} inert={!left}>
          <aside className="navigation" id="atlas-navigation" tabIndex={-1}>
            <div className="rail-head">
              <span>Виды</span>
              <button type="button" className="rail-close" aria-label="Закрыть панель видов" title="Закрыть" onClick={() => setLeft(false)}>×</button>
            </div>
            <nav aria-label="Виды проекта">
              {(['element', 'dynamic'] as const).map((kind) => {
                const group = views.filter((item) => item.kind === kind)
                return group.length > 0 && <section key={kind} className="view-group">
                  <h2>{kind === 'element' ? 'Архитектура' : 'Потоки'}</h2>
                  {group.map((item) => <button type="button" key={item.id} title={[item.title, item.description].filter(Boolean).join('\n')}
                    aria-current={item.id === viewId ? 'page' : undefined} onClick={() => chooseView(item.id)}>
                    <Icon name={kind === 'element' ? 'topology' : 'flow'} /><span>{item.title}</span>
                  </button>)}
                </section>
              })}
            </nav>
            <DriftStatus drift={chronicle.drift} defaultBranch={project.defaultBranch} />
          </aside>
        </div>
        <main className="canvas-pane" data-flow={view?.kind === 'dynamic'} data-has-banner={task ? 'true' : undefined} inert={drawerOpen}>
          {view && viewTrail.length > 0 && (
            <nav className="view-breadcrumbs" aria-label="Путь углубления">
              {viewTrail.map((trailId, idx) => {
                const trailView = views.find((item) => item.id === trailId)
                const title = trailView?.title ?? trailId
                return (
                  <React.Fragment key={`${trailId}:${idx}`}>
                    {idx > 0 && <span className="crumb-sep" aria-hidden="true">/</span>}
                    <button type="button" className="crumb-link" title={title} onClick={() => jumpBreadcrumb(idx)}>{title}</button>
                  </React.Fragment>
                )
              })}
              <span className="crumb-sep" aria-hidden="true">/</span>
              <span className="crumb-current" aria-current="page" title={view.title}>{view.title}</span>
            </nav>
          )}
          {task && (
            <div className="chronicle-banner" role="status">
              <span className="chronicle-banner-label">Хроника:</span>
              {task.pr && <span className="pr-badge">PR #{task.pr}</span>}
              <span className="chronicle-banner-title" title={task.title}>{task.title}</span>
              <span className="chronicle-banner-count">{task.nodes.length} {russianCount(task.nodes.length, ['узел', 'узла', 'узлов'])}</span>
              <button type="button" className="banner-action" onClick={() => { setTab('tasks'); openRight() }}>Детали</button>
              <button type="button" className="banner-close" aria-label="Сбросить подсветку" title="Сбросить подсветку" onClick={() => setTaskId(null)}>×</button>
            </div>
          )}
          {view ? <GraphCanvas ref={canvas} flowDock={flowDock} view={view} index={chronicle.nodes} selectedId={nodeId} selectedEdgeId={edgeId}
            touchedIds={touched} activeEdges={activeEdges} heatmap={heatmap} onSelect={chooseNode} onSelectEdge={chooseEdge} onNavigate={drillToView} onZoom={onZoom}
            onClearNode={clearSelection} />
            : <p className="canvas-empty">В проекте пока нет диаграмм.</p>}
          <CanvasLegend view={view} embedded={embedded} narrow={narrowViewport} dockHeight={dockHeight} />
          {view?.kind === 'dynamic' && <FlowPlayer dockRef={flowDock} steps={steps} step={step} playing={playing} onMove={move} onStep={goToStep} onPlay={togglePlay} onAll={allSteps} />}
        </main>
        <div className="right-slot" ref={rightSlotRef} inert={!right}>
          <InspectorPanel chronicle={chronicle} node={node} edge={selectedEdge} task={task} titleForNode={titleForNode} tab={tab} onTab={setTab} onTask={chooseTask}
            onClearTask={() => setTaskId(null)} onFocus={focusNode} onNavigate={drillToView} onAsk={ask} onClose={() => setRight(false)} />
        </div>
      </div>
    </div>
  )
}
