import { describe, expect, test } from 'bun:test'
import { semanticRole as semanticRoleFromCanvas } from './GraphCanvas'
import { collectViewLegend, semanticRole } from './semantics'
import type { AtlasDiagramNode } from './types'

const node = (id: string, color: string, kind: string, technology?: string) => ({
  id, color, kind, technology, children: [], title: id, shape: 'rectangle', tags: [], metadata: { watchedPaths: [], kbRefs: [], adr: [] },
} as AtlasDiagramNode)

describe('semanticRole', () => {
  test('maps the six palette categories to Russian labels and canonical colors', () => {
    expect(semanticRole('primary', 'service')).toEqual({ key: 'sky', color: '#38bdf8', label: 'Сервисы' })
    expect(semanticRole('primary', 'web')).toEqual({ key: 'emerald', color: '#34d399', label: 'Клиенты и UI' })
    expect(semanticRole('primary', 'worker')).toEqual({ key: 'violet', color: '#a78bfa', label: 'Воркеры и очереди' })
    expect(semanticRole('primary', 'storage')).toEqual({ key: 'amber', color: '#fbbf24', label: 'Хранилища' })
    expect(semanticRole('primary', 'security')).toEqual({ key: 'rose', color: '#fb7185', label: 'Безопасность' })
    expect(semanticRole('primary', 'actor')).toEqual({ key: 'slate', color: '#94a3b8', label: 'Акторы и внешние' })
  })

  test('uses color names, hex values, and technology keywords before falling back to sky', () => {
    expect(semanticRole('rose', '')).toMatchObject({ key: 'rose' })
    expect(semanticRole('amber', 'service')).toMatchObject({ key: 'amber' })
    expect(semanticRole('violet', 'service')).toMatchObject({ key: 'violet' })
    expect(semanticRole('slate', 'service')).toMatchObject({ key: 'slate' })
    expect(semanticRole('emerald', 'service')).toMatchObject({ key: 'emerald' })
    expect(semanticRole('primary', 'component', 'sqlite')).toMatchObject({ key: 'amber', label: 'Хранилища' })
    expect(semanticRole('#2563eb', 'service')).toEqual({ key: 'sky', color: '#38bdf8', label: 'Сервисы' })
    expect(semanticRole('primary', 'unknown')).toMatchObject({ key: 'sky' })
  })

  test('returns a custom fallback role for arbitrary hex colors', () => {
    expect(semanticRole('#123456', 'service')).toEqual({ key: 'custom', color: '#123456', label: 'Прочее' })
  })

  test('is re-exported from GraphCanvas for canvas consumers', () => {
    expect(semanticRoleFromCanvas).toBe(semanticRole)
  })
})

describe('collectViewLegend', () => {
  test('returns only roles present in the active view, ordered by palette order and deduped', () => {
    const legend = collectViewLegend({
      nodes: [
        node('actor', 'primary', 'actor'),
        node('db', 'primary', 'storage'),
        node('api', 'primary', 'service'),
        node('auth', 'primary', 'security'),
        node('web', 'primary', 'web'),
        node('api2', 'primary', 'service'),
      ],
    })
    expect(legend.map((role) => role.key)).toEqual(['sky', 'emerald', 'amber', 'rose', 'slate'])
    expect(legend.map((role) => role.label)).toEqual([
      'Сервисы', 'Клиенты и UI', 'Хранилища', 'Безопасность', 'Акторы и внешние',
    ])
  })

  test('preserves distinct custom hex colors deduped case-insensitively and tolerates empty input', () => {
    expect(collectViewLegend({
      nodes: [
        node('custom-a', '#123456', 'service'),
        node('custom-a-dup', '#123456', 'service'),
        node('custom-b', '#abcdef', 'service'),
        node('custom-b-upper', '#ABCDEF', 'service'),
      ],
    })).toEqual([
      { key: 'custom', color: '#123456', label: 'Прочее' },
      { key: 'custom', color: '#abcdef', label: 'Прочее' },
    ])
    expect(collectViewLegend(undefined)).toEqual([])
    expect(collectViewLegend({ nodes: [] })).toEqual([])
  })
})
