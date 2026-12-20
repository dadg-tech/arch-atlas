import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, PropsWithChildren } from 'react'
import { createCustomization, customizeComponents, useLikeC4Model } from 'likec4/react'
import type { DiagramApi, LikeC4DiagramProps } from 'likec4/react'
import { gitIndex } from './projects/car/chronicle/index.generated'
import type { Commit, Task } from './projects/car/chronicle/index.generated'

export const ATLAS_PROTOCOL = 'arch-atlas:v1' as const

export type AtlasAskContext = {
  project: string
  projectRoot?: string
  cbmProject?: string
  viewId?: string
  viewTitle?: string
  nodeId?: string
  nodeTitle?: string
  nodeTech?: string
  watchedPaths: string[]
  kbRefs: string[]
  taskId?: string
  taskTitle?: string
  taskSummary?: string
  commits: Array<{ sha: string; date: string; subject: string; pr?: string }>
  question: string
}

export type AtlasOutgoing =
  | { protocol: typeof ATLAS_PROTOCOL; type: 'atlas:ready'; project: string; viewId: string | null }
  | { protocol: typeof ATLAS_PROTOCOL; type: 'atlas:selection'; project: string; viewId: string | null; nodeId: string | null; taskId: string | null }
  | { protocol: typeof ATLAS_PROTOCOL; type: 'atlas:ask'; payload: AtlasAskContext }

export type AtlasIncoming =
  | { protocol: typeof ATLAS_PROTOCOL; type: 'host:ping' }
  | { protocol: typeof ATLAS_PROTOCOL; type: 'host:navigate'; viewId?: string; nodeId?: string; taskId?: string }

type Navigation = Extract<AtlasIncoming, { type: 'host:navigate' }>
type Tab = 'tasks' | 'node'

const { project, tasks, nodes, drift } = gitIndex
const taskById = new Map(tasks.map((task) => [task.id, task]))
const quickQuestions = ['Как устроен узел?', 'Почему так сделали?', 'Что затронет изменение?']
const MAX_QUESTION_LENGTH = 4096
const MAX_ARRAY_ITEMS = 24
const MAX_TEXT_LENGTH = 512

function isAllowedHostOrigin(origin: string): boolean {
  return /^(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?|(?:app|t3code):\/\/[a-z0-9._-]+)$/i.test(origin)
}

function initialHostOrigin(): string | null {
  if (typeof window === 'undefined' || window.parent === window) return null
  if (document.referrer) {
    try {
      const origin = new URL(document.referrer).origin
      if (isAllowedHostOrigin(origin)) return origin
    } catch {
      // Ignore malformed referrer; wait for verified host:ping.
    }
  }
  return null
}

function clampText(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined
  return value.length <= max ? value : value.slice(0, max)
}

function post(message: AtlasOutgoing, targetOrigin: string | null): boolean {
  if (window.parent === window || !targetOrigin || !isAllowedHostOrigin(targetOrigin)) return false
  window.parent.postMessage(message, targetOrigin)
  return true
}

function useAtlasState() {
  const [viewId, setViewId] = useState<string | null>(null)
  const [nodeId, setNodeId] = useState<string | null>(null)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [navigation, setNavigation] = useState<Navigation | null>(null)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('tasks')
  const hostOrigin = useRef<string | null>(initialHostOrigin())

  useEffect(() => {
    const ready = (origin: string | null) =>
      post({ protocol: ATLAS_PROTOCOL, type: 'atlas:ready', project: project.slug, viewId }, origin)
    ready(hostOrigin.current)
    const receive = (event: MessageEvent<unknown>) => {
      if (window.parent === window || event.source !== window.parent) return
      if (!isAllowedHostOrigin(event.origin)) return
      const data = event.data as Partial<AtlasIncoming> | null
      if (data?.protocol !== ATLAS_PROTOCOL) return
      hostOrigin.current = event.origin
      if (data.type === 'host:ping') {
        ready(event.origin)
        return
      }
      if (data.type !== 'host:navigate') return
      const { viewId: view, nodeId: node, taskId: task } = data
      if ([view, node, task].some((value) => value !== undefined && typeof value !== 'string')) return

      if (task && taskById.has(task)) {
        setTaskId(task)
        setTab('tasks')
        setOpen(true)
      }
      if (node && Object.hasOwn(nodes, node)) {
        setNodeId(node)
        if (!task) setTab('node')
        setOpen(true)
      }
      if (view || node) setNavigation({ protocol: ATLAS_PROTOCOL, type: 'host:navigate', viewId: view, nodeId: node })
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [viewId])

  useEffect(() => {
    post({ protocol: ATLAS_PROTOCOL, type: 'atlas:selection', project: project.slug, viewId, nodeId, taskId }, hostOrigin.current)
  }, [viewId, nodeId, taskId])

  useEffect(() => {
    if (viewId || !navigation || /\/view\//.test(location.pathname + location.hash)) return
    const openView = () => {
      const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')]
      const viewLink = (id: string) => links.find((link) => {
        const url = new URL(link.href)
        return url.origin === location.origin
          && [url.pathname, url.hash.slice(1)].some((path) => path.replace(/\/$/, '').endsWith('/view/' + encodeURIComponent(id)))
      })
      const link = (navigation.viewId && viewLink(navigation.viewId)) || viewLink('index')
      if (!link) return false
      link.click()
      return true
    }
    if (openView()) return
    const observer = new MutationObserver(() => {
      if (openView()) observer.disconnect()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [navigation, viewId])

  return { viewId, setViewId, nodeId, setNodeId, taskId, setTaskId, navigation, setNavigation, open, setOpen, tab, setTab, hostOrigin }
}

const AtlasContext = createContext<ReturnType<typeof useAtlasState> | null>(null)

function useAtlas() {
  const atlas = useContext(AtlasContext)
  if (!atlas) throw new Error('Missing AtlasContext')
  return atlas
}

function AtlasProvider({ children }: PropsWithChildren) {
  const atlas = useAtlasState()
  return <AtlasContext.Provider value={atlas}>{children}</AtlasContext.Provider>
}

type DiagramWrapperProps = LikeC4DiagramProps & { Original: React.ComponentType<LikeC4DiagramProps> }
type View = LikeC4DiagramProps['view']
const elementId = (node: View['nodes'][number]) => node.modelRef ?? node.id

function AtlasDiagram({ Original, ...props }: DiagramWrapperProps) {
  const { view, onInitialized, onNodeClick } = props
  const { setViewId, setNodeId, setTab, navigation, setNavigation, taskId, nodeId } = useAtlas()
  const model = useLikeC4Model()
  const root = useRef<HTMLDivElement>(null)
  const [diagram, setDiagram] = useState<DiagramApi | null>(null)
  const requested = useRef<{ navigation: Navigation; from: string } | null>(null)
  const task = taskId ? taskById.get(taskId) : undefined
  const diagramNodes = useMemo(() => new Map<string, string>(view.nodes.map((node) => [node.id, elementId(node)])), [view.nodes])

  useEffect(() => {
    setViewId(view.id)
    return () => setViewId((active) => active === view.id ? null : active)
  }, [view.id, setViewId])

  useEffect(() => {
    if (!diagram || !navigation) return
    const target = navigation.nodeId
    const explicitView = navigation.viewId ? model.findView(navigation.viewId) : null
    const currentNode = view.nodes.find((node) => elementId(node) === target)
    const targetView = explicitView ?? (target && !currentNode
      ? [...model.views()].find((candidate) => candidate.$view.nodes.some((node) => elementId(node) === target))
      : undefined)
    if (targetView && targetView.id !== view.id) {
      if (requested.current?.navigation === navigation && requested.current.from === view.id) return
      requested.current = { navigation, from: view.id }
      diagram.navigateTo(targetView.id)
      return
    }
    if (currentNode) {
      diagram.select({ nodes: [currentNode.id] })
      diagram.centerViewportOnNode(currentNode.id)
    }
    setNavigation(null)
  }, [diagram, model, navigation, setNavigation, view])

  useEffect(() => {
    const container = root.current
    if (!container) return
    const touched = new Set(task?.nodes)
    const decorate = () => {
      for (const element of container.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')) {
        const id = diagramNodes.get(element.dataset.id ?? '')
        const node = id ? nodes[id] : undefined
        const count = node?.commitCount || node?.taskIds.length || 0
        if (count) element.dataset.atlasCount = String(count)
        else delete element.dataset.atlasCount
        element.toggleAttribute('data-atlas-touched', !!id && touched.has(id))
        element.toggleAttribute('data-atlas-selected', !!id && id === nodeId)
      }
    }
    decorate()
    const observer = new MutationObserver(decorate)
    observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-id'] })
    return () => observer.disconnect()
  }, [diagramNodes, nodeId, task])

  return <div ref={root} className="atlas-canvas">
    <Original {...props}
      onInitialized={(event) => {
        onInitialized?.(event)
        setDiagram(event.diagram)
      }}
      onNodeClick={(node, event) => {
        onNodeClick?.(node, event)
        const id = elementId(node)
        if (Object.hasOwn(nodes, id)) {
          setNodeId(id)
          setTab('node')
        }
      }}
    />
    <Chronicle view={view} />
    <style>{styles}</style>
  </div>
}

function CommitList({ commits }: { commits: Commit[] }) {
  if (!commits.length) return <p>Нет связанных коммитов.</p>
  return <ul className="atlas-commits">
    {commits.map((commit) => <li key={commit.sha}>
      <code title={commit.sha}>{commit.sha.slice(0, 8)}</code> · <time>{commit.date}</time>
      <br />{commit.subject}
    </li>)}
  </ul>
}

function promptText(payload: AtlasAskContext) {
  return [
    `Проект: ${project.title} (${payload.project})`,
    payload.projectRoot && `Репозиторий: ${payload.projectRoot}`,
    payload.cbmProject && `Проект графа кода: ${payload.cbmProject}`,
    payload.viewId && `Схема: ${payload.viewTitle || payload.viewId} (${payload.viewId})`,
    payload.nodeId && `Узел: ${payload.nodeTitle || payload.nodeId} (${payload.nodeId})`,
    payload.nodeTech && `Технология: ${payload.nodeTech}`,
    payload.watchedPaths.length > 0 && `Отслеживаемые пути: ${payload.watchedPaths.join(', ')}`,
    payload.kbRefs.length > 0 && `Материалы базы знаний: ${payload.kbRefs.join(', ')}`,
    payload.taskId && `Задача: ${payload.taskTitle || payload.taskId} (${payload.taskId})`,
    payload.taskSummary,
    ...payload.commits.map(({ sha, date, subject, pr }) => `- ${sha} · ${date} · ${subject}${pr ? ` (PR #${pr})` : ''}`),
    `Вопрос: ${payload.question}`,
  ].filter(Boolean).join('\n')
}

function Chronicle({ view }: { view: View }) {
  const { open, setOpen, tab, setTab, nodeId, setNodeId, taskId, setTaskId, setNavigation, hostOrigin } = useAtlas()
  const [search, setSearch] = useState('')
  const [question, setQuestion] = useState('')
  const [message, setMessage] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const node = nodeId ? nodes[nodeId] : undefined
  const task = taskId ? taskById.get(taskId) : undefined
  const searchTerms = search.trim().toLocaleLowerCase('ru').split(/\s+/).filter(Boolean)
  const results = tasks.filter((item) => {
    const haystack = [item.id, item.title, item.pr && `#${item.pr}`, item.why, item.decision, item.tradeoffs,
      ...item.commits.map((commit) => commit.subject)].join(' ').toLocaleLowerCase('ru')
    return searchTerms.every((term) => haystack.includes(term))
  })

  useEffect(() => {
    if (!message) return
    const timeout = window.setTimeout(() => setMessage(''), 3000)
    return () => window.clearTimeout(timeout)
  }, [message])

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [taskId, tab])

  function focusNode(id: string) {
    setNodeId(id)
    setNavigation({ protocol: ATLAS_PROTOCOL, type: 'host:navigate', nodeId: id })
  }

  async function ask(value: string) {
    const question = value.trim()
    if (!question) return
    if (question.length > MAX_QUESTION_LENGTH) {
      setMessage(`Вопрос слишком длинный (максимум ${MAX_QUESTION_LENGTH} символов).`)
      return
    }
    const contextNodes = node ? [node] : (task?.nodes ?? []).map((id) => nodes[id]).filter(Boolean)
    const payload: AtlasAskContext = {
      project: project.slug,
      projectRoot: clampText(project.repoPath, 1024),
      cbmProject: clampText(project.cbmProject, 256),
      viewId: clampText(view.id, 256),
      viewTitle: clampText(view.title || undefined, MAX_TEXT_LENGTH),
      nodeId: clampText(node?.id, 256),
      nodeTitle: clampText(node?.title, MAX_TEXT_LENGTH),
      nodeTech: clampText(node?.tech ?? undefined, MAX_TEXT_LENGTH),
      watchedPaths: [...new Set(contextNodes.flatMap((item) => item.watchedPaths))]
        .map((item) => item.slice(0, MAX_TEXT_LENGTH))
        .slice(0, MAX_ARRAY_ITEMS),
      kbRefs: [...new Set(contextNodes.flatMap((item) => [...item.kbRefs, ...item.adr]))]
        .map((item) => item.slice(0, MAX_TEXT_LENGTH))
        .slice(0, MAX_ARRAY_ITEMS),
      taskId: clampText(task?.id, 256),
      taskTitle: clampText(task?.title, MAX_TEXT_LENGTH),
      taskSummary: clampText(
        task && [task.why, task.decision, task.tradeoffs].filter(Boolean).join('\n') || undefined,
        MAX_QUESTION_LENGTH,
      ),
      commits: (task?.commits ?? node?.recentCommits ?? [])
        .slice(0, MAX_ARRAY_ITEMS)
        .map(({ sha, date, subject, pr }) => ({
          sha: sha.slice(0, 256),
          date: date.slice(0, 256),
          subject: subject.slice(0, MAX_TEXT_LENGTH),
          ...(pr ? { pr: pr.slice(0, MAX_TEXT_LENGTH) } : {}),
        })),
      question,
    }

    if (window.parent !== window) {
      if (post({ protocol: ATLAS_PROTOCOL, type: 'atlas:ask', payload }, hostOrigin.current)) {
        setMessage('Вопрос отправлен агенту.')
        return
      }
      try {
        await navigator.clipboard.writeText(promptText(payload))
        setMessage('Хост T3 Code не подтверждён — вопрос скопирован в буфер.')
      } catch {
        setMessage('Хост T3 Code не подтверждён и буфер обмена недоступен.')
      }
      return
    }
    try {
      await navigator.clipboard.writeText(promptText(payload))
      setMessage('Вопрос и контекст скопированы.')
    } catch {
      setMessage('Не удалось скопировать вопрос. Проверьте доступ к буферу обмена.')
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void ask(question)
  }

  return <div className="atlas-panel" onKeyDown={(event) => {
    event.stopPropagation()
    if (event.key === 'Escape') setOpen(false)
  }}>
    {!open ? <button className="atlas-toggle" type="button" aria-expanded={false} onClick={() => setOpen(true)}>Хроника и задачи</button>
      : <aside aria-label="Хроника и задачи">
        <header><h2>Хроника и задачи</h2><button type="button" aria-label="Свернуть хронику" aria-expanded={true} onClick={() => setOpen(false)}>×</button></header>
        <nav aria-label="Раздел хроники">
          <button type="button" aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>Задачи</button>
          <button type="button" aria-pressed={tab === 'node'} onClick={() => setTab('node')}>Узел</button>
        </nav>
        <div ref={scroll} className="atlas-scroll">
          {drift.behind != null && drift.behind > 0 && <p className="atlas-drift">Локальная ветка отстаёт от {drift.branch} на {drift.behind} коммитов.</p>}
          {tab === 'tasks' ? <>
            {task && <section className="atlas-task">
              <header><h3>{task.pr && `PR #${task.pr} · `}{task.title}</h3><button type="button" aria-label="Снять выделение задачи" onClick={() => setTaskId(null)}>×</button></header>
              {task.narrative && <dl>
                <dt>Почему</dt><dd>{task.why}</dd>
                <dt>Решение</dt><dd>{task.decision}</dd>
                <dt>Компромиссы</dt><dd>{task.tradeoffs}</dd>
              </dl>}
              {!!task.nodes.length && <><h4>Затронутые узлы</h4><ul>{task.nodes.map((id) => <li key={id}>
                <button type="button" onClick={() => focusNode(id)}>{nodes[id].title}</button>
              </li>)}</ul></>}
              <h4>Коммиты</h4><CommitList commits={task.commits} />
            </section>}
            <input aria-label="Поиск задач" placeholder="Поиск задач по заголовку или PR" value={search} onChange={(event) => setSearch(event.target.value)} />
            {results.length ? <ul className="atlas-results">{results.map((item) => <li key={item.id}>
              <button type="button" className={item.narrative ? 'atlas-story' : undefined} aria-pressed={taskId === item.id} onClick={() => setTaskId(item.id)}>
                {item.pr && `#${item.pr} · `}{item.title}
              </button>
            </li>)}</ul> : <p>Задачи не найдены.</p>}
          </> : node ? <section>
            <h3>{node.title}</h3>
            <p><code>{node.id}</code>{node.tech && <><br />{node.tech}</>}</p>
            <h4>Отслеживаемые пути</h4>
            {node.watchedPaths.length ? <ul>{node.watchedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul> : <p>Пути не заданы.</p>}
            <h4>База знаний и архитектурные решения</h4>
            {node.kbRefs.length || node.adr.length ? <ul>{[...new Set([...node.kbRefs, ...node.adr])].map((ref) => <li key={ref}><code>{ref}</code></li>)}</ul> : <p>Ссылок пока нет.</p>}
            <h4>Связанные задачи</h4>
            {node.taskIds.length ? <ul>{node.taskIds.map((id) => <li key={id}><button type="button" onClick={() => {
              setTaskId(id)
              setTab('tasks')
            }}>{taskById.get(id)?.title ?? id}</button></li>)}</ul> : <p>Задач пока нет.</p>}
            <h4>Недавние коммиты</h4><CommitList commits={node.recentCommits} />
          </section> : <p>Выберите узел на схеме.</p>}
        </div>
        <form onSubmit={submit}>
          <label htmlFor="atlas-question">Спросить агента</label>
          <div className="atlas-ask">
            <input id="atlas-question" maxLength={MAX_QUESTION_LENGTH} placeholder="Введите вопрос" value={question} onChange={(event) => setQuestion(event.target.value)} />
            <button type="submit" disabled={!question.trim()}>Спросить</button>
          </div>
          <div className="atlas-quick">{quickQuestions.map((item) => <button key={item} type="button" onClick={() => void ask(item)}>{item}</button>)}</div>
        </form>
      </aside>}
    <div className="atlas-toast" role="status">{message}</div>
  </div>
}

const styles = `
.atlas-canvas { position: relative; width: 100%; height: 100%; }
.atlas-canvas .react-flow__node[data-atlas-touched] {
  outline: 3px solid #15b8a6; outline-offset: 3px; border-radius: 8px;
}
.atlas-canvas .react-flow__node[data-atlas-selected] { box-shadow: 0 0 0 3px #3b82f6; border-radius: 8px; }
.atlas-canvas .react-flow__node[data-atlas-count]::after {
  content: attr(data-atlas-count); position: absolute; inset: 4px 4px auto auto; pointer-events: none;
  min-width: 20px; padding: 2px 5px; border-radius: 12px; background: #193b43; color: #e4fffb;
  text-align: center; font: 600 12px/16px system-ui; z-index: 2;
}
.atlas-panel {
  position: absolute; inset: 12px 12px 12px auto; z-index: 1000; pointer-events: none;
  display: flex; flex-direction: column; align-items: flex-end; justify-content: flex-end; max-width: calc(100% - 24px);
  font: 14px/1.45 system-ui; color: light-dark(#182525, #e8f3f2);
  --atlas-bg: light-dark(#f9fdfc, #172322); --atlas-line: light-dark(#c2d8d4, #43605b);
  --atlas-accent: light-dark(#d6f5eb, #254942);
}
.atlas-panel aside, .atlas-panel .atlas-toggle, .atlas-toast:not(:empty) {
  pointer-events: auto; border: 1px solid var(--atlas-line); border-radius: 10px; background: var(--atlas-bg);
  box-shadow: 0 10px 32px #0002;
}
.atlas-panel aside { display: flex; flex-direction: column; width: min(390px, 100%); max-height: 100%; min-height: 0; overflow: hidden; }
.atlas-panel header, .atlas-panel nav, .atlas-ask, .atlas-quick {
  display: flex; align-items: center; gap: 7px;
}
.atlas-panel header { justify-content: space-between; }
.atlas-panel aside > header, .atlas-panel nav, .atlas-scroll, .atlas-panel form { padding: 10px 14px; }
.atlas-panel nav, .atlas-panel aside > header { border-bottom: 1px solid var(--atlas-line); }
.atlas-panel form { border-top: 1px solid var(--atlas-line); }
.atlas-panel form label { display: block; font-weight: 650; margin-bottom: 6px; }
.atlas-panel h2, .atlas-panel h3 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
.atlas-panel h4 { margin: 12px 0 4px; }
.atlas-panel p, .atlas-panel ul, .atlas-panel dl { margin: 8px 0; }
.atlas-panel ul { padding-inline-start: 18px; }
.atlas-panel li { margin-block: 5px; overflow-wrap: anywhere; }
.atlas-panel dt { margin-top: 8px; font-weight: 650; }
.atlas-panel dd { margin: 0; }
.atlas-panel button, .atlas-panel input {
  border: 1px solid var(--atlas-line); border-radius: 6px; padding: 5px 8px;
  background: var(--atlas-bg); color: inherit; font: inherit; text-align: start;
}
.atlas-panel button { cursor: pointer; }
.atlas-panel button:hover, .atlas-panel button[aria-pressed=true] { background: var(--atlas-accent); }
.atlas-panel button:disabled { opacity: .55; cursor: default; }
.atlas-panel input { width: 100%; min-width: 0; }
.atlas-quick { margin-top: 8px; flex-wrap: wrap; }
.atlas-quick button { font-size: 12px; }
.atlas-scroll { min-height: 0; overflow: auto; overscroll-behavior: contain; }
.atlas-drift { padding: 7px; border-radius: 6px; background: light-dark(#fff0bf, #514113); }
.atlas-task { padding: 9px; margin-bottom: 12px; border: 1px solid var(--atlas-line); border-radius: 6px; }
.atlas-panel .atlas-results { list-style: none; padding: 0; }
.atlas-results button { width: 100%; }
.atlas-panel .atlas-story { border-inline-start: 3px solid #15a996; font-weight: 650; }
.atlas-toast:not(:empty) { margin-top: 6px; padding: 7px 10px; }
`

const Customization = createCustomization({
  components: customizeComponents(({ wrap }) => ({
    LikeC4Diagram: wrap(({ Original, ...props }) => (
      props.projectId === project.slug && props.onNavigateTo
        ? <AtlasDiagram Original={Original} {...props} />
        : <Original {...props} />
    )),
  })),
})

export default function AtlasCustomization({ children }: PropsWithChildren) {
  return <AtlasProvider><Customization>{children}</Customization></AtlasProvider>
}
