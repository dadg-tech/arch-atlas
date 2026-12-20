import { describe, expect, test } from 'bun:test'
import { ATLAS_PROTOCOL, buildAskPayload, isAllowedHostOrigin, originFromReferrer, parseHostMessage } from './bridge'
import type { AtlasAskContext } from './bridge'
import { splinePath } from './GraphCanvas'

describe('Graphviz splines', () => {
  test('preserves every cubic segment and its starting point', () => {
    expect(splinePath([[1, 2], [3, 4], [5, 6], [7, 8], [-9, 10.5], [11, 12], [13, 14]]))
      .toBe('M 1 2 C 3 4 5 6 7 8 C -9 10.5 11 12 13 14')
  })

  test('supports non-spline points and degenerate paths', () => {
    expect(splinePath([[0, 0], [15, 5], [20, 7]])).toBe('M 0 0 L 15 5 L 20 7')
    expect(splinePath([[0, 0]])).toBe('M 0 0')
    expect(splinePath([])).toBe('')
  })
})

describe('host origin', () => {
  test('accepts loopback HTTP(S) and the T3 custom schemes', () => {
    for (const origin of ['http://127.0.0.1:5199', 'https://localhost', 'https://localhost:3773', 'app://t3code', 't3code://glasshouse.local']) {
      expect(isAllowedHostOrigin(origin)).toBe(true)
    }
  })

  test('rejects unverified and non-origin strings', () => {
    for (const origin of ['*', 'null', 'file://localhost', 'http://127.0.0.2:5199', 'http://localhost:0',
      'http://localhost.evil.test', 'http://localhost@evil.test', 'http://localhost/', 'http://localhost\n', 'app://t3code:65535']) {
      expect(isAllowedHostOrigin(origin)).toBe(false)
    }
  })

  test('extracts the origin from a referrer without normalizing a spoofed authority', () => {
    expect(originFromReferrer('https://LOCALHOST:443/example')).toBe('https://localhost')
    expect(originFromReferrer('app://t3code/index.html')).toBe('app://t3code')
    expect(originFromReferrer('http://127.1/index.html')).toBeNull()
    expect(originFromReferrer('https://elsewhere.test/?host=http://localhost')).toBeNull()
    expect(originFromReferrer('http://localhost:99999/path')).toBeNull()
    expect(originFromReferrer('')).toBeNull()
  })
})

describe('host messages', () => {
  const origin = 'http://localhost:3000'
  const navigate = { protocol: ATLAS_PROTOCOL, type: 'host:navigate', viewId: 'flow_outbox', nodeId: 'system.outbox', taskId: 'pr-42' }

  test('accepts pings and navigation with optional targets from the parent', () => {
    const ping = { protocol: ATLAS_PROTOCOL, type: 'host:ping' }
    expect(parseHostMessage(ping, origin, true)).toEqual(ping)
    expect(parseHostMessage(navigate, origin, true)).toEqual(navigate)
    expect(parseHostMessage({ ...navigate, viewId: undefined }, origin, true)).toEqual({
      protocol: ATLAS_PROTOCOL, type: 'host:navigate', nodeId: 'system.outbox', taskId: 'pr-42',
    })
  })

  test('rejects unsupported origins, senders, protocols and fields', () => {
    expect(parseHostMessage(navigate, origin, false)).toBeNull()
    expect(parseHostMessage(navigate, 'https://elsewhere.test', true)).toBeNull()
    for (const message of [null, [], { ...navigate, protocol: 'arch-atlas:v2' }, { ...navigate, type: 'atlas:ask' },
      { ...navigate, viewId: 5 }, { ...navigate, taskId: null }, { ...navigate, nodeId: ' ' }, { ...navigate, viewId: 'a'.repeat(257) },
      { ...navigate, extra: true }, { ...navigate, type: 'host:ping' }]) {
      expect(parseHostMessage(message, origin, true)).toBeNull()
    }
  })
})

describe('atlas:ask', () => {
  const question: AtlasAskContext = {
    project: 'car',
    watchedPaths: [],
    kbRefs: [],
    commits: [],
    question: 'Почему так?',
  }

  test('caps fields at the host limits and strips commit metadata', () => {
    const long = 'x'.repeat(5000)
    const list = Array.from({ length: 40 }, (_, index) => `${index}-${long}`)
    const result = buildAskPayload({
      ...question,
      projectRoot: long, cbmProject: long, viewId: long, viewTitle: long, nodeId: long, nodeTitle: long, nodeTech: long,
      watchedPaths: list, kbRefs: list, taskId: long, taskTitle: long, taskSummary: long,
      commits: list.map((sha) => ({ sha, date: long, subject: long, pr: long, files: ['private.txt'] })),
    })
    expect('payload' in result).toBe(true)
    if (!('payload' in result)) return
    const { payload } = result
    expect(payload.projectRoot?.length).toBe(1024)
    expect(payload.taskSummary?.length).toBe(4096)
    for (const id of [payload.cbmProject, payload.viewId, payload.nodeId, payload.taskId]) expect(id?.length).toBe(256)
    for (const value of [payload.viewTitle, payload.nodeTitle, payload.nodeTech, payload.taskTitle]) expect(value?.length).toBe(512)
    for (const items of [payload.watchedPaths, payload.kbRefs]) {
      expect(items).toHaveLength(24)
      expect(items.every((item) => item.length === 512)).toBe(true)
    }
    expect(payload.commits).toHaveLength(24)
    expect(payload.commits[0]).toEqual({ sha: list[0].slice(0, 256), date: long.slice(0, 256), subject: long.slice(0, 512), pr: long.slice(0, 512) })
  })

  test('accepts 4096 characters and rejects larger or empty questions before trimming', () => {
    expect(buildAskPayload({ ...question, question: 'а'.repeat(4096) })).toHaveProperty('payload')
    expect(buildAskPayload({ ...question, question: 'а'.repeat(4097) })).toEqual({ error: 'Вопрос слишком длинный (максимум 4096 символов).' })
    expect(buildAskPayload({ ...question, question: ' '.repeat(4096) + '?' })).toHaveProperty('error')
    expect(buildAskPayload({ ...question, question: ' ' })).toEqual({ error: 'Введите вопрос.' })
    expect(buildAskPayload({ ...question, project: '../car' })).toHaveProperty('error')
  })
})
