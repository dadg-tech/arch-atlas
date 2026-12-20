import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkViewDensity, injectAssetsHtml, normalizeMetaList, normalizeView, sortViews } from './build-atlas.mjs'
import { SERVER_NAME, safeAssetPath } from './serve.mjs'

describe('normalizeMetaList', () => {
  test('normalizes strings, arrays, trims, dedupes, and drops non-strings', () => {
    expect(normalizeMetaList(undefined)).toEqual([])
    expect(normalizeMetaList(null)).toEqual([])
    expect(normalizeMetaList('  kb://projects/car  ')).toEqual(['kb://projects/car'])
    expect(normalizeMetaList(['server/**', ' server/** ', '', '  ', 42, null, ['adr/ADR-1']])).toEqual([
      'server/**',
      'adr/ADR-1',
    ])
  })
})

describe('normalizeView', () => {
  test('normalizes element views, node metadata, and edge defaults', () => {
    const raw = {
      id: 'runtime',
      _type: 'element',
      title: '02 · Рантайм',
      description: { txt: 'Текстовое описание', md: '**md**' },
      bounds: { x: 0, y: 0, width: 1200, height: 600 },
      nodes: [
        {
          id: 'checkin.api',
          parent: 'checkin',
          level: 1,
          children: ['checkin.api.http'],
          title: 'API',
          technology: 'Go',
          description: { md: '**MD**' },
          kind: 'service',
          shape: 'browser',
          color: 'blue',
          tags: ['security'],
          navigateTo: 'backend_modules',
          metadata: {
            watched_paths: ['server/**', ' server/** ', ''],
            kb_refs: 'kb://projects/car',
            adr: ['adr/ADR-1', 42],
          },
          x: 10,
          y: 20,
          width: 300,
          height: 180,
        },
        { id: 'bare' },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          label: 'Зовёт',
          points: [[1, 2], [3, 4]],
          labelBBox: { x: 1, y: 2, width: 3, height: 4 },
          color: 'amber',
          line: 'dotted',
          kind: 'writes',
          notes: { md: 'Заметка', txt: 'игнор' },
        },
        { id: 'e2', source: 'a', target: 'b', line: 'weird' },
        { id: 'e3', source: 'a', target: 'b', line: 'solid' },
      ],
    }

    const view = normalizeView(raw)
    expect(view).toMatchObject({
      id: 'runtime',
      title: '02 · Рантайм',
      kind: 'element',
      description: 'Текстовое описание',
      bounds: { x: 0, y: 0, width: 1200, height: 600 },
    })

    expect(view.nodes[0]).toEqual({
      id: 'checkin.api',
      parent: 'checkin',
      level: 1,
      children: ['checkin.api.http'],
      title: 'API',
      technology: 'Go',
      description: '**MD**',
      kind: 'service',
      shape: 'browser',
      color: 'blue',
      tags: ['security'],
      navigateTo: 'backend_modules',
      metadata: {
        watchedPaths: ['server/**'],
        kbRefs: ['kb://projects/car'],
        adr: ['adr/ADR-1'],
      },
      x: 10,
      y: 20,
      width: 300,
      height: 180,
    })

    expect(view.nodes[1]).toEqual({
      id: 'bare',
      parent: null,
      level: 0,
      children: [],
      title: 'bare',
      technology: undefined,
      description: undefined,
      kind: 'service',
      shape: 'rectangle',
      color: 'primary',
      tags: [],
      navigateTo: undefined,
      metadata: { watchedPaths: [], kbRefs: [], adr: [] },
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    })

    expect(view.edges[0]).toEqual({
      id: 'e1',
      source: 'a',
      target: 'b',
      label: 'Зовёт',
      points: [[1, 2], [3, 4]],
      labelBBox: { x: 1, y: 2, width: 3, height: 4 },
      color: 'amber',
      line: 'dotted',
      kind: 'writes',
      notes: 'Заметка',
      stepIndex: undefined,
    })
    expect(view.edges[1]).toEqual({
      id: 'e2',
      source: 'a',
      target: 'b',
      label: undefined,
      points: [],
      labelBBox: undefined,
      color: 'gray',
      line: 'dashed',
      kind: undefined,
      notes: undefined,
      stepIndex: undefined,
    })
    expect(view.edges[2].line).toBe('solid')
  })

  test('normalizes dynamic views with stepIndex and notes fallbacks', () => {
    const raw = {
      id: 'flow_expense',
      _type: 'dynamic',
      title: 'Поток 1 · Создание расхода',
      description: { md: '**Шаги**' },
      bounds: { x: 0, y: 0, width: 4000, height: 900 },
      nodes: [
        { id: 'owner', title: 'Владелец', kind: 'actor', shape: 'person', color: 'slate', x: 0, y: 0, width: 320, height: 180 },
      ],
      edges: [
        { id: 'step-01', source: 'owner', target: 'api', label: '1. Отправляет', points: [[1, 2]], notes: { txt: 'plain note' } },
        { id: 'step-02', source: 'api', target: 'db', notes: { md: '**md note**', txt: 'txt' } },
      ],
    }

    const view = normalizeView(raw)
    expect(view.kind).toBe('dynamic')
    expect(view.description).toBe('**Шаги**')
    expect(view.edges.map((edge) => edge.stepIndex)).toEqual([1, 2])
    expect(view.edges[0]).toMatchObject({ id: 'step-01', label: '1. Отправляет', notes: 'plain note', line: 'dashed', color: 'gray' })
    expect(view.edges[1]).toMatchObject({ id: 'step-02', notes: '**md note**', kind: undefined })
  })

  test('falls back to id for missing titles and tolerates missing collections', () => {
    const view = normalizeView({ id: 'minimal', _type: 'element' })
    expect(view).toMatchObject({
      id: 'minimal',
      title: 'minimal',
      kind: 'element',
      description: undefined,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      nodes: [],
      edges: [],
    })
  })
})

describe('sortViews', () => {
  test('puts index first, elements by Russian title, then dynamics in numeric order', () => {
    const views = [
      { id: 'flow_b', kind: 'dynamic', title: 'Поток 2 · Приём' },
      { id: 'runtime', kind: 'element', title: '02 · Рантайм' },
      { id: 'index', kind: 'element', title: '01 · Контекст' },
      { id: 'flow_a', kind: 'dynamic', title: 'Поток 1 · Создание' },
      { id: 'flow_10', kind: 'dynamic', title: 'Поток 10 · Ярлыки' },
      { id: 'backend', kind: 'element', title: '03 · Бэкенд' },
      { id: 'web', kind: 'element', title: '04 · Веб' },
      { id: 'other', kind: 'element', title: '02 · Рантайм' },
    ]
    const before = views.map((view) => view.id)

    const sorted = sortViews(views)
    expect(sorted.map((view) => view.id)).toEqual([
      'index',
      'other',
      'runtime',
      'backend',
      'web',
      'flow_a',
      'flow_b',
      'flow_10',
    ])
    expect(views.map((view) => view.id)).toEqual(before)
  })

  test('sorts Russian element titles with Russian locale', () => {
    const sorted = sortViews([
      { id: 'ya', kind: 'element', title: 'Яблоко' },
      { id: 'ar', kind: 'element', title: 'Арбуз' },
      { id: 'yo', kind: 'element', title: 'Ёлка' },
      { id: 'zh', kind: 'element', title: 'Жук' },
    ])
    expect(sorted.map((view) => view.id)).toEqual(['ar', 'yo', 'zh', 'ya'])
  })
})

describe('checkViewDensity', () => {
  const leaf = (id, extra = {}) => ({ id, children: [], ...extra })
  const indexView = (nodes) => ({ id: 'index', nodes })

  test('returns no warnings when index is within the limit or missing', () => {
    expect(checkViewDensity([])).toEqual([])
    expect(checkViewDensity([{ id: 'other', nodes: Array.from({ length: 12 }, (_, i) => leaf(`n${i}`)) }])).toEqual([])
    expect(checkViewDensity([indexView(Array.from({ length: 9 }, (_, i) => leaf(`n${i}`)))])).toEqual([])
  })

  test('warns when index exceeds 9 leaf nodes and advises a 5–9 node overview with navigateTo drilldowns', () => {
    const nodes = Array.from({ length: 10 }, (_, i) => leaf(`n${i}`, i === 0 ? { navigateTo: 'detail' } : {}))
    const warnings = checkViewDensity([indexView(nodes)])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('10')
    expect(warnings[0]).toContain('5–9')
    expect(warnings[0]).toContain('navigateTo')
  })

  test('adds a second warning when index leaves have no navigateTo drilldowns', () => {
    const warnings = checkViewDensity([indexView(Array.from({ length: 10 }, (_, i) => leaf(`n${i}`)))])
    expect(warnings).toHaveLength(2)
    expect(warnings[1]).toMatch(/no navigateTo/)
  })

  test('excludes compound nodes from the leaf count, recognizes compound navigateTo, and respects maxIndexLeaves', () => {
    const compounds = Array.from({ length: 6 }, (_, i) => ({ id: `group${i}`, children: ['child'], ...(i === 0 ? { navigateTo: 'group_detail' } : {}) }))
    const leaves = Array.from({ length: 9 }, (_, i) => leaf(`n${i}`))
    expect(checkViewDensity([indexView([...compounds, ...leaves])])).toEqual([])
    expect(checkViewDensity([indexView([...compounds, ...leaves])], { maxIndexLeaves: 8 })).toHaveLength(1)
  })
})

describe('injectAssetsHtml', () => {
  test('replaces <!-- ATLAS_SCRIPTS --> with stylesheet links followed by module scripts', () => {
    const html = '<!doctype html><html><head><!-- ATLAS_SCRIPTS --></head><body></body></html>'
    const out = injectAssetsHtml(html, { js: '/assets/main-abc.js', css: ['/assets/main-def.css'] })
    expect(out).not.toContain('ATLAS_SCRIPTS')
    expect(out).toContain('<link rel="stylesheet" href="/assets/main-def.css">')
    expect(out).toContain('<script type="module" src="/assets/main-abc.js"></script>')
    expect(out.indexOf('/assets/main-def.css')).toBeLessThan(out.indexOf('/assets/main-abc.js'))
  })

  test('replaces a Vite-style /main.tsx module script tag', () => {
    const html = '<html><head><title>x</title></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>'
    const out = injectAssetsHtml(html, { js: ['/assets/main-abc.js'], css: ['/assets/main-def.css'] })
    expect(out).not.toContain('/main.tsx')
    expect(out).toContain('<link rel="stylesheet" href="/assets/main-def.css">')
    expect(out).toContain('<script type="module" src="/assets/main-abc.js"></script>')
    expect(out.match(/<script/g)?.length).toBe(1)
  })

  test('rewrites bare /main.tsx references and adds stylesheet links to head', () => {
    const html = '<html><head><link rel="modulepreload" href="/main.tsx"></head><body></body></html>'
    const out = injectAssetsHtml(html, { js: '/assets/main-abc.js', css: '/assets/main-def.css' })
    expect(out).not.toContain('/main.tsx')
    expect(out).toContain('href="/assets/main-abc.js"')
    expect(out).toContain('<link rel="stylesheet" href="/assets/main-def.css">')
    expect(out.indexOf('main-def.css')).toBeLessThan(out.indexOf('</head>'))
  })

  test('throws when the template has no injection marker', () => {
    expect(() => injectAssetsHtml('<html><body></body></html>', { js: '/assets/main-abc.js' })).toThrow(/ATLAS_SCRIPTS|\/main\.tsx/)
  })
})

describe('serve helpers', () => {
  test('server name matches the shared contract header value', () => {
    expect(SERVER_NAME).toBe('dadg-arch-atlas')
  })

  test('safeAssetPath resolves files inside assetsDir and blocks traversal', () => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-serve-test-'))
    try {
      const assetsDir = join(root, 'assets')
      mkdirSync(join(assetsDir, 'nested'), { recursive: true })
      writeFileSync(join(root, 'secret.txt'), 'secret')
      writeFileSync(join(assetsDir, 'main-abc.js'), 'export {}')
      writeFileSync(join(assetsDir, 'nested', 'chunk.js'), 'export {}')

      expect(safeAssetPath(assetsDir, 'main-abc.js')).toBe(join(assetsDir, 'main-abc.js'))
      expect(safeAssetPath(assetsDir, 'nested/chunk.js')).toBe(join(assetsDir, 'nested', 'chunk.js'))
      expect(safeAssetPath(assetsDir, '../secret.txt')).toBeNull()
      expect(safeAssetPath(assetsDir, '%2e%2e%2fsecret.txt')).toBeNull()
      expect(safeAssetPath(assetsDir, '..%5csecret.txt')).toBeNull()
      expect(safeAssetPath(assetsDir, '%2Fetc%2Fpasswd')).toBeNull()
      expect(safeAssetPath(assetsDir, '')).toBeNull()
      expect(safeAssetPath(assetsDir, '%E0%A4%A')).toBeNull()
      expect(safeAssetPath(assetsDir, 'nested')).toBeNull()
      expect(safeAssetPath(assetsDir, 'missing.js')).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
