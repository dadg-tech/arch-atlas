import type { AtlasCommit } from './types'

export const ATLAS_PROTOCOL = 'arch-atlas:v1'
export const MAX_QUESTION_LENGTH = 4096
const MAX_ID_LENGTH = 256
const MAX_TEXT_LENGTH = 512
const MAX_ARRAY_ITEMS = 24
const HOST_ORIGIN = /^(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?|(?:app|t3code):\/\/[a-z0-9._-]+)$/i

export interface AtlasAskContext {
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
  commits: Array<Pick<AtlasCommit, 'sha' | 'date' | 'subject' | 'pr'>>
  question: string
}

type Location = { project: string; viewId: string | null }
export type AtlasOutgoing =
  | (Location & { protocol: typeof ATLAS_PROTOCOL; type: 'atlas:ready' })
  | (Location & { protocol: typeof ATLAS_PROTOCOL; type: 'atlas:selection'; nodeId: string | null; taskId: string | null })
  | { protocol: typeof ATLAS_PROTOCOL; type: 'atlas:ask'; payload: AtlasAskContext }

export type Navigation = {
  protocol: typeof ATLAS_PROTOCOL
  type: 'host:navigate'
  viewId?: string
  nodeId?: string
  taskId?: string
}

type AtlasIncoming = Navigation | { protocol: typeof ATLAS_PROTOCOL; type: 'host:ping' }

export function isAllowedHostOrigin(origin: string): boolean {
  return HOST_ORIGIN.exec(origin)?.[0] === origin
}

export function originFromReferrer(referrer: string): string | null {
  // Check the literal authority before URL normalization can rewrite a lookalike host.
  const authority = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]+/i.exec(referrer)?.[0]
  if (!authority || !isAllowedHostOrigin(authority)) return null
  try {
    const url = new URL(referrer)
    return url.origin === 'null' ? authority.toLowerCase() : url.origin
  } catch {
    return null
  }
}

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_ID_LENGTH && value.trim().length > 0

export function parseHostMessage(data: unknown, origin: string, fromParent: boolean): AtlasIncoming | null {
  if (!fromParent || !isAllowedHostOrigin(origin) || !data || Object.getPrototypeOf(data) !== Object.prototype) return null
  const message = data as Record<string, unknown>
  if (message.protocol !== ATLAS_PROTOCOL) return null
  if (message.type === 'host:ping' && Object.keys(message).length === 2) return { protocol: ATLAS_PROTOCOL, type: message.type }
  if (message.type !== 'host:navigate') return null

  const navigation: Navigation = { protocol: ATLAS_PROTOCOL, type: message.type }
  for (const key of Object.keys(message)) {
    if (key === 'protocol' || key === 'type') continue
    if (key !== 'viewId' && key !== 'nodeId' && key !== 'taskId') return null
    const value = message[key]
    if (value !== undefined && !isId(value)) return null
    if (value !== undefined) navigation[key] = value
  }
  return navigation
}

const text = (value: string | undefined, limit = MAX_TEXT_LENGTH) => value?.slice(0, limit)
export function clampId(value: string | null | undefined): string | undefined {
  const id = value?.slice(0, MAX_ID_LENGTH)
  return isId(id) ? id : undefined
}

export function clampProject(value: string): string | undefined {
  const project = clampId(value)
  return project && /^[a-z0-9_-]+$/.exec(project)?.[0] === project ? project : undefined
}

function clampList(values: string[]): string[] {
  return [...new Set(values.map((value) => value.slice(0, MAX_TEXT_LENGTH)))].slice(0, MAX_ARRAY_ITEMS)
}

export function buildAskPayload(input: AtlasAskContext): { payload: AtlasAskContext } | { error: string } {
  if (input.question.length > MAX_QUESTION_LENGTH) return { error: 'Вопрос слишком длинный (максимум 4096 символов).' }
  const question = input.question.trim()
  if (!question) return { error: 'Введите вопрос.' }
  const project = clampProject(input.project)
  if (!project) return { error: 'Некорректный идентификатор проекта.' }

  const commits: AtlasAskContext['commits'] = []
  for (const item of input.commits) {
    const sha = clampId(item.sha)
    const date = clampId(item.date)
    if (!sha || !date) continue
    commits.push({ sha, date, subject: item.subject.slice(0, MAX_TEXT_LENGTH), pr: text(item.pr) })
    if (commits.length === MAX_ARRAY_ITEMS) break
  }
  return {
    payload: {
      project,
      projectRoot: text(input.projectRoot, 1024),
      cbmProject: clampId(input.cbmProject),
      viewId: clampId(input.viewId),
      viewTitle: text(input.viewTitle),
      nodeId: clampId(input.nodeId),
      nodeTitle: text(input.nodeTitle),
      nodeTech: text(input.nodeTech),
      watchedPaths: clampList(input.watchedPaths),
      kbRefs: clampList(input.kbRefs),
      taskId: clampId(input.taskId),
      taskTitle: text(input.taskTitle),
      taskSummary: text(input.taskSummary, 4096),
      commits,
      question,
    },
  }
}

export function clipboardPrompt(payload: AtlasAskContext): string {
  const { question, ...context } = payload
  return [
    'Используй навык atlas-explainer. Отвечай по-русски и работай в режиме чтения.',
    JSON.stringify(context, null, 2),
    'Вопрос пользователя\n' + question,
  ].join('\n\n')
}
