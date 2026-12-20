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

function Icon({ name }: { name: 'leftRail' | 'rightRail' | 'select' | 'topology' | 'flow' | 'fit' | 'minus' | 'plus' | 'previous' | 'next' | 'play' | 'pause' }) {
  const paths = {
    leftRail: 'M2.5 3h11v10h-11zM6 3v10',
    rightRail: 'M2.5 3h11v10h-11zM10 3v10',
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

function FlowPlayer({ steps, step, playing, onMove, onPlay, onAll, dockRef }: {
  steps: AtlasDiagramEdge[][]; step: number | null; playing: boolean
  dockRef: RefObject<HTMLDivElement | null>
  onMove: (delta: number) => void; onPlay: () => void; onAll: () => void
}) {
  const notes = step === null ? [] : [...new Set(steps[step]?.map(({ notes }) => notes).filter((note): note is string => Boolean(note)))]
  return (
    <div className="flow-dock" ref={dockRef}>
      {notes.length > 0 && <div className="flow-notes" aria-live="polite">{notes.map((note) => <p key={note}><InlineNotes text={note} /></p>)}</div>}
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

function Workspace({ bundle, initialView, projects, bridge, onProject }: ProjectProps & { bundle: AtlasProjectBundle }) {
  const { project, views, chronicle } = bundle
  const [viewId, setViewId] = useState(() => defaultView(views, initialView)?.id)
  const [nodeId, setNodeId] = useState<string | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [tab, setTab] = useState<InspectorTab>('tasks')
  const [left, setLeft] = useState(() => window.innerWidth >= 900)
  const [right, setRight] = useState(() => window.innerWidth >= 720)
  const [step, setStep] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const shell = useRef<HTMLDivElement>(null)
  const canvas = useRef<CanvasHandle>(null)
  const flowDock = useRef<HTMLDivElement>(null)
  const zoom = useRef(100)
  const zoomText = useRef<HTMLOutputElement>(null)
  const view = views.find((item) => item.id === viewId)
  const node = view?.nodes.find((item) => item.id === nodeId)
  const task = chronicle.tasks.find((item) => item.id === taskId)
  const touched = useMemo(() => task ? new Set(task.nodes) : null, [task])
  const steps = useMemo(() => stepsFor(view), [view])
  const stepWord = russianCount(steps.length, ['шаг', 'шага', 'шагов'])
  const activeEdges = step === null ? undefined : steps[step]

  const diagramTitles = useMemo(() => {
    const titles = new Map<string, string>()
    for (const item of views) for (const entry of item.nodes) if (!titles.has(entry.id)) titles.set(entry.id, entry.title)
    return titles
  }, [views])
  const titleForNode = useCallback((id: string) => chronicle.nodes[id]?.title ?? diagramTitles.get(id) ?? id, [chronicle.nodes, diagramTitles])

  const changeView = useCallback((id: string) => {
    setPlaying(false)
    if (id === viewId) return
    setStep(null)
    setViewId(id)
    setNodeId((selected) => selected && contains(views.find((item) => item.id === id), selected) ? selected : null)
  }, [viewId, views])
  const chooseNode = useCallback((id: string) => {
    setPlaying(false)
    setNodeId(id)
    setTab('node')
    setRight(true)
  }, [])
  const clearNode = useCallback(() => setNodeId(null), [])
  const chooseTask = useCallback((id: string) => {
    setPlaying(false)
    setTaskId(id)
    setTab('tasks')
    setRight(true)
  }, [])
  const chooseView = useCallback((id: string) => {
    if (views.some((item) => item.id === id)) changeView(id)
  }, [changeView, views])
  const focusNode = useCallback((id: string) => {
    const target = bestView(views, view, id)
    if (!target) return
    changeView(target.id)
    setNodeId(id)
    setFocus(id)
  }, [changeView, view, views])
  const onZoom = useCallback((percent: number) => {
    zoom.current = percent
    if (zoomText.current) zoomText.current.textContent = `${percent}%`
  }, [])

  const receive = useCallback(({ viewId: requested, nodeId: target, taskId: taskTarget }: Navigation) => {
    const requestedView = views.find((item) => item.id === requested)
    if (target) {
      const destination = bestView(views, requestedView ?? view, target)
      if (destination) {
        changeView(destination.id)
        chooseNode(target)
        setFocus(target)
      } else if (requestedView) changeView(requestedView.id)
    } else if (requestedView) changeView(requestedView.id)
    if (taskTarget && chronicle.tasks.some((item) => item.id === taskTarget)) chooseTask(taskTarget)
  }, [changeView, chooseNode, chooseTask, chronicle.tasks, view, views])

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
    if (target) chooseView(target.id)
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
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
        (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) return
      const key = event.key.toLowerCase()
      if (!['0', 'f', '[', ']', 'escape'].includes(key) && !(steps.length && ['arrowleft', 'arrowright'].includes(key))) return
      event.preventDefault()
      shell.current?.classList.add('keyboard-action')
      if (key === '0' || key === 'f') canvas.current?.fit()
      else if (key === '[') setLeft((open) => !open)
      else if (key === ']') setRight((open) => !open)
      else if (key === 'arrowleft' || key === 'arrowright') move(key === 'arrowleft' ? -1 : 1)
      else if (step !== null || playing) allSteps()
      else {
        clearNode()
        setTaskId(null)
      }
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [allSteps, clearNode, move, playing, step, steps.length])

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
    const embedded = window.parent !== window
    try {
      await navigator.clipboard.writeText(clipboardPrompt(built.payload))
      return { text: embedded ? 'Связь с T3 Code не подтверждена. Вопрос и контекст скопированы.' : 'Вопрос и контекст скопированы.', success: true }
    } catch {
      return { text: embedded ? 'Связь с T3 Code не подтверждена. Буфер обмена недоступен.' : 'Не удалось скопировать вопрос в буфер обмена.', success: false }
    }
  }

  return (
    <div className="atlas" ref={shell} data-left={left} data-right={right} onPointerDownCapture={(event) => {
      shell.current?.classList.remove('keyboard-action')
      if (!(event.target as Element).closest('[data-flow-play]')) setPlaying(false)
    }}>
      <header className="toolbar">
        <button type="button" className="icon-button rail-toggle" aria-label="Панель видов" aria-expanded={left} aria-controls="atlas-navigation"
          title="Панель видов ([)" onClick={() => setLeft(!left)}><Icon name="leftRail" /></button>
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
          <div className="zoom-controls" role="group" aria-label="Масштаб">
            <button type="button" className="icon-button" title="Уменьшить" aria-label="Уменьшить" onClick={() => canvas.current?.zoom(1 / 1.2)} disabled={!view}><Icon name="minus" /></button>
            <output ref={zoomText} className="zoom-value" aria-label="Текущий масштаб">{zoom.current}%</output>
            <button type="button" className="icon-button" title="Увеличить" aria-label="Увеличить" onClick={() => canvas.current?.zoom(1.2)} disabled={!view}><Icon name="plus" /></button>
          </div>
          <button type="button" className="fit-button" title="По размеру (0 или F)" aria-label="По размеру" onClick={() => canvas.current?.fit(true)} disabled={!view}><Icon name="fit" /><span>По размеру</span></button>
          <span className="toolbar-divider" />
          <button type="button" className="icon-button rail-toggle" aria-label="Инспектор" aria-expanded={right} aria-controls="atlas-inspector"
            title="Инспектор (])" onClick={() => setRight(!right)}><Icon name="rightRail" /></button>
        </div>
      </header>
      <div className="workspace">
        <div className="left-slot" inert={!left}>
          <aside className="navigation" id="atlas-navigation">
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
        <main className="canvas-pane">
          {view ? <GraphCanvas ref={canvas} flowDock={flowDock} view={view} index={chronicle.nodes} selectedId={nodeId} touchedIds={touched}
            activeEdges={activeEdges} onSelect={chooseNode} onNavigate={chooseView} onZoom={onZoom} onClearNode={clearNode} />
            : <p className="canvas-empty">В проекте пока нет диаграмм.</p>}
          {view?.kind === 'dynamic' && <FlowPlayer dockRef={flowDock} steps={steps} step={step} playing={playing} onMove={move} onPlay={togglePlay} onAll={allSteps} />}
        </main>
        <div className="right-slot" inert={!right}>
          <InspectorPanel chronicle={chronicle} node={node} task={task} titleForNode={titleForNode} tab={tab} onTab={setTab} onTask={chooseTask}
            onClearTask={() => setTaskId(null)} onFocus={focusNode} onNavigate={chooseView} onAsk={ask} />
        </div>
      </div>
    </div>
  )
}
