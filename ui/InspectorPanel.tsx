import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { MAX_QUESTION_LENGTH } from './bridge'
import { edgeLineLabels } from './semantics'
import type { AtlasCommit, AtlasDiagramEdge, AtlasDiagramNode, AtlasProjectBundle, AtlasTask } from './types'

export type InspectorTab = 'tasks' | 'node'

const quickQuestions = [
  ['Как устроен?', 'Как устроен выбранный узел или текущий вид?'],
  ['Почему так?', 'Почему выбрали такое решение?'],
  ['Что затронет?', 'Какие части системы затронет изменение в этом контексте?'],
]

const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeZone: 'UTC' })
function displayDate(date: string) {
  const value = new Date(date)
  return Number.isNaN(value.valueOf()) ? date : dateFormat.format(value)
}

export function InlineNotes({ text }: { text: string }) {
  return <>{text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={idx}>{part.slice(1, -1)}</code>
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={idx}><InlineNotes text={part.slice(2, -2)} /></strong>
    return part
  })}</>
}

function PR({ number }: { number?: string }) {
  return number ? <span className="pr-badge">PR #{number}</span> : null
}

function CommitList({ commits }: { commits: AtlasCommit[] }) {
  return <ul className="commit-list">
    {commits.map(({ sha, subject, date, pr }) => (
      <li key={sha}>
        <div className="commit-meta"><code title={sha}>{sha.slice(0, 8)}</code><time dateTime={date}>{displayDate(date)}</time><PR number={pr} /></div>
        <div>{subject}</div>
      </li>
    ))}
  </ul>
}

function TaskRow({ task, onSelect }: { task: AtlasTask; onSelect: (id: string) => void }) {
  return (
    <button type="button" className={`task-row${task.narrative ? ' is-story' : ''}`} onClick={() => onSelect(task.id)}>
      <span className="task-row-heading"><span>{task.title}</span><PR number={task.pr} /></span>
      <span className="task-meta">{task.narrative && <span className="story-tag">История</span>}<time dateTime={task.date}>{displayDate(task.date)}</time></span>
    </button>
  )
}

interface InspectorProps {
  chronicle: AtlasProjectBundle['chronicle']
  task: AtlasTask | undefined
  node: AtlasDiagramNode | undefined
  edge?: AtlasDiagramEdge
  titleForNode: (id: string) => string
  tab: InspectorTab
  onTab: (tab: InspectorTab) => void
  onTask: (id: string) => void
  onClearTask: () => void
  onFocus: (id: string) => void
  onNavigate: (id: string) => void
  onAsk: (question: string) => Promise<{ text: string; success: boolean }>
  onClose?: () => void
}

function TaskDetails({ task, titleForNode, onClearTask, onFocus }: Pick<InspectorProps, 'titleForNode' | 'onClearTask' | 'onFocus'> & { task: AtlasTask }) {
  return (
    <article className="task-detail">
      <div className="task-detail-head">
        <div className="task-meta"><PR number={task.pr} />{task.narrative && <span className="story-tag">История</span>}<time dateTime={task.date}>{displayDate(task.date)}</time></div>
        <h2>{task.title}</h2>
      </div>
      <div className="task-detail-body">
        {(task.why || task.decision || task.tradeoffs) && (
          <dl className="story-sections">
            {task.why && <><dt>Почему делали</dt><dd><InlineNotes text={task.why} /></dd></>}
            {task.decision && <><dt>Решение</dt><dd><InlineNotes text={task.decision} /></dd></>}
            {task.tradeoffs && <><dt>Компромиссы</dt><dd><InlineNotes text={task.tradeoffs} /></dd></>}
          </dl>
        )}
        <section className="detail-section">
          <h3>Затронутые узлы</h3>
          {task.nodes.length ? (
            <div className="chip-list">
              {task.nodes.map((id) => <button type="button" className="node-chip" key={id} title={id} onClick={() => onFocus(id)}>{titleForNode(id)}</button>)}
            </div>
          ) : <p className="muted">Узлы для этой задачи не определены.</p>}
        </section>
        {task.commits.length > 0 && (
          <details className="commit-details" key={task.id}>
            <summary>Коммиты <span className="count">{task.commits.length}</span></summary>
            <CommitList commits={task.commits} />
          </details>
        )}
        <button className="text-button clear-task" type="button" onClick={onClearTask}>Сбросить выбор</button>
      </div>
    </article>
  )
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="detail-section"><h3>{title}</h3>{children}</section>
}

function NodeDetails({ node, chronicle, onTask, onNavigate }: Pick<InspectorProps, 'chronicle' | 'onTask' | 'onNavigate'> & { node: AtlasDiagramNode }) {
  const indexed = chronicle.nodes[node.id]
  const taskIds = new Set(indexed?.taskIds)
  const relatedTasks = chronicle.tasks.filter((task) => taskIds.has(task.id) || task.nodes.includes(node.id))
  const tech = node.technology ?? indexed?.tech
  const paths = [...new Set([...node.metadata.watchedPaths, ...(indexed?.watchedPaths ?? [])])]
  const refs = [...new Set([...node.metadata.kbRefs, ...(indexed?.kbRefs ?? [])])]
  const adr = [...new Set([...node.metadata.adr, ...(indexed?.adr ?? [])])]
  const details = [
    { title: 'Пути в репозитории', items: paths },
    { title: 'Ссылки на базу знаний', items: refs },
    { title: 'ADR', items: adr },
  ]
  return (
    <article className="node-detail">
      <div className="node-detail-head">
        <h2>{node.title}</h2>
        <code className="id-pill">{node.id}</code>
        {tech && <span className="tech-pill">{tech}</span>}
        {node.description && <p className="node-detail-description"><InlineNotes text={node.description} /></p>}
        {node.navigateTo && <button type="button" className="detail-link" onClick={() => onNavigate(node.navigateTo!)}>Открыть детальный вид <span>→</span></button>}
      </div>
      {details.map(({ title, items }) => items.length > 0 && (
        <DetailSection title={title} key={title}><ul className="metadata-list">{items.map((item) => <li key={item}><code>{item}</code></li>)}</ul></DetailSection>
      ))}
      {relatedTasks.length > 0 && <DetailSection title="Связанные задачи"><div className="task-list">{relatedTasks.map((item) => <TaskRow key={item.id} task={item} onSelect={onTask} />)}</div></DetailSection>}
      {indexed?.recentCommits.length ? <DetailSection title="Недавние коммиты"><CommitList commits={indexed.recentCommits} /></DetailSection> : null}
    </article>
  )
}

function EdgeDetails({ edge, titleForNode, onFocus }: Pick<InspectorProps, 'titleForNode' | 'onFocus'> & { edge: AtlasDiagramEdge }) {
  return (
    <article className="node-detail edge-detail">
      <div className="node-detail-head">
        <div className="edge-detail-heading">
          <h2>{edge.label || 'Связь'}</h2>
          {edge.stepIndex != null && <span className="edge-step-pill">Шаг {edge.stepIndex}</span>}
        </div>
        <div className="chip-list">
          <span className="tech-pill">{edgeLineLabels[edge.line]}</span>
          {edge.kind && <span className="id-pill">{edge.kind}</span>}
        </div>
      </div>
      <DetailSection title="Направление">
        <div className="edge-route">
          <button type="button" className="node-chip" title={edge.source} onClick={() => onFocus(edge.source)}>{titleForNode(edge.source)}</button>
          <span className="edge-route-arrow" aria-hidden="true">→</span>
          <button type="button" className="node-chip" title={edge.target} onClick={() => onFocus(edge.target)}>{titleForNode(edge.target)}</button>
        </div>
      </DetailSection>
      {edge.notes && <DetailSection title="Описание"><p className="node-detail-description"><InlineNotes text={edge.notes} /></p></DetailSection>}
    </article>
  )
}

export function InspectorPanel({ chronicle, node, edge, task, titleForNode, tab, onTab, onTask, onClearTask, onFocus, onNavigate, onAsk, onClose }: InspectorProps) {
  const [search, setSearch] = useState('')
  const [storiesOnly, setStoriesOnly] = useState(false)
  const [question, setQuestion] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<{ text: string; success: boolean }>()
  const list = useRef<HTMLDivElement>(null)
  const searchIndex = useMemo(() => chronicle.tasks.map((item) => ({
    item,
    text: [item.id, item.title, item.pr && `#${item.pr}`, item.why, item.decision, item.tradeoffs,
      ...item.nodes.map(titleForNode), ...item.nodes, ...item.commits.map(({ subject, sha }) => `${subject} ${sha}`)]
      .filter(Boolean).join(' ').toLocaleLowerCase('ru'),
  })), [chronicle.tasks, titleForNode])
  const terms = search.trim().toLocaleLowerCase('ru').split(/\s+/).filter(Boolean)
  const results = searchIndex.filter(({ item, text }) => (!storiesOnly || item.narrative) && terms.every((term) => text.includes(term)))

  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [tab, task?.id, node?.id, edge?.id, search, storiesOnly])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(undefined), 3000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  async function ask(value: string, clearOnSuccess = false) {
    if (pending) return
    setPending(true)
    try {
      const response = await onAsk(value)
      setNotice(response)
      if (clearOnSuccess && response.success) setQuestion((current) => current === value ? '' : current)
    } finally {
      setPending(false)
    }
  }

  return (
    <aside className="inspector" id="atlas-inspector" aria-label="Инспектор">
      <div className="inspector-top">
        <div className="rail-head">
          <span>Инспектор</span>
          {onClose && <button type="button" className="rail-close" aria-label="Закрыть инспектор" title="Закрыть" onClick={onClose}>×</button>}
        </div>
        <div className="segmented" role="group" aria-label="Вкладки инспектора">
          <button type="button" aria-pressed={tab === 'node'} onClick={() => onTab('node')}>Узел</button>
          <button type="button" aria-pressed={tab === 'tasks'} onClick={() => onTab('tasks')}>Хроника <span className="count">{chronicle.tasks.length}</span></button>
        </div>
        {tab === 'tasks' && (
          <div className="task-filters">
            <div className="search-field">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6.8" cy="6.8" r="4.1" /><path d="m10 10 3.1 3.1" /></svg>
              <input type="search" aria-label="Поиск задач и PR" placeholder="Поиск задач и PR" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            <button type="button" className="filter-chip" aria-pressed={storiesOnly} title={storiesOnly ? 'Показать все задачи' : 'Показать только истории'}
              onClick={() => setStoriesOnly(!storiesOnly)}>{storiesOnly ? 'Все' : 'Только истории'}</button>
          </div>
        )}
      </div>
      <div className="inspector-scroll" ref={list}>
        {tab === 'tasks' ? (
          <>
            {task && <TaskDetails task={task} titleForNode={titleForNode} onClearTask={onClearTask} onFocus={onFocus} />}
            <div className="task-list">
              {results.filter(({ item }) => item.id !== task?.id).map(({ item }) => <TaskRow key={item.id} task={item} onSelect={onTask} />)}
              {results.length === 0 && <p className="empty-note">{search || storiesOnly ? 'Нет задач по этому фильтру.' : 'В проекте пока нет задач.'}</p>}
            </div>
          </>
        ) : node ? <NodeDetails key={node.id} node={node} chronicle={chronicle} onTask={onTask} onNavigate={onNavigate} />
          : edge ? <EdgeDetails key={edge.id} edge={edge} titleForNode={titleForNode} onFocus={onFocus} />
            : <p className="empty-note">Выберите узел или связь на диаграмме.</p>}
      </div>
      <div className="composer">
        {notice && <div className={'toast' + (notice.success ? '' : ' is-error')} role="status">{notice.text}</div>}
        <label htmlFor="atlas-question">Спросить агента</label>
        <div className="quick-asks">
          {quickQuestions.map(([label, prompt]) => <button key={label} type="button" className="quick-chip" disabled={pending} onClick={() => void ask(prompt)}>{label}</button>)}
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void ask(question, true) }}>
          <input id="atlas-question" value={question} placeholder="Вопрос об архитектуре" maxLength={MAX_QUESTION_LENGTH} onChange={(event) => setQuestion(event.target.value)} />
          <button className="primary-button" type="submit" disabled={!question.trim() || pending}>Спросить</button>
        </form>
      </div>
    </aside>
  )
}
