import type { AtlasDiagramEdge, AtlasDiagramNode, AtlasView, Point } from './types'

export const palette = {
  sky: '#38bdf8',
  emerald: '#34d399',
  violet: '#a78bfa',
  amber: '#fbbf24',
  rose: '#fb7185',
  slate: '#94a3b8',
} as const

export type SemanticRoleKey = keyof typeof palette | 'custom'

export interface SemanticRole {
  key: SemanticRoleKey
  color: string
  label: string
}

const roleLabels: Record<keyof typeof palette, string> = {
  sky: 'Сервисы',
  emerald: 'Клиенты и UI',
  violet: 'Воркеры и очереди',
  amber: 'Хранилища',
  rose: 'Безопасность',
  slate: 'Акторы и внешние',
}

const roleOrder: SemanticRoleKey[] = ['sky', 'emerald', 'violet', 'amber', 'rose', 'slate', 'custom']

function resolveRoleKey(color: string, kind: string, tech: string): SemanticRoleKey {
  const type = kind.toLowerCase()
  const name = color.toLowerCase()
  const target = `${type} ${tech.toLowerCase()}`
  if (/security|gotcha/.test(type) || /rose|red|#dc2626/.test(name)) return 'rose'
  if (/sqlite|storage|database|store|\bdata\b/.test(target) || /amber|orange|yellow|#d97706/.test(name)) return 'amber'
  if (/worker|outbox/.test(type) || /violet|purple|#7c3aed|#9333ea/.test(name)) return 'violet'
  if (/actor|external|person/.test(type) || /slate|gray|muted|#64748b/.test(name)) return 'slate'
  if (/web|client|frontend/.test(type) || /emerald|green|teal|web-sky|#059669/.test(name)) return 'emerald'
  if (/^#[0-9a-f]{6}$/i.test(color) && !/^#(?:2563eb|0284c7)$/i.test(color)) return 'custom'
  return 'sky'
}

export function semanticRole(color: string, kind = '', tech = ''): SemanticRole {
  const key = resolveRoleKey(color, kind, tech)
  if (key === 'custom') return { key, color, label: 'Прочее' }
  return { key, color: palette[key], label: roleLabels[key] }
}

export type NodeGlyphKind = 'person' | 'browser' | 'queue' | 'cylinder' | 'storage' | 'external' | 'default'

const shapeGlyphs = new Set<NodeGlyphKind>(['person', 'browser', 'queue', 'cylinder', 'storage'])

export function resolveNodeGlyph(shape: string, kind: string): NodeGlyphKind {
  const normalizedShape = shape.toLowerCase().trim()
  if (shapeGlyphs.has(normalizedShape as NodeGlyphKind)) return normalizedShape as NodeGlyphKind
  const normalizedKind = kind.toLowerCase().trim()
  if (/^(?:actor|person)$/.test(normalizedKind)) return 'person'
  if (/^(?:webapp|web|frontend|client)$/.test(normalizedKind)) return 'browser'
  if (/^(?:worker|queue|outbox)$/.test(normalizedKind)) return 'queue'
  if (/^(?:database|db|sqlite)$/.test(normalizedKind)) return 'cylinder'
  if (/^(?:storage|store|bucket|file)$/.test(normalizedKind)) return 'storage'
  if (/external/.test(normalizedKind)) return 'external'
  return 'default'
}

export function isExternalNode(kind: string): boolean {
  return /external/.test(kind.toLowerCase().trim())
}

export function collectViewLegend(view: Pick<AtlasView, 'nodes'> | null | undefined): SemanticRole[] {
  const nodes: readonly AtlasDiagramNode[] = view?.nodes ?? []
  const present = new Map<SemanticRoleKey, SemanticRole>()
  const customRoles = new Map<string, SemanticRole>()
  for (const node of nodes) {
    const role = semanticRole(node.color, node.kind, node.technology ?? '')
    if (role.key === 'custom') {
      const normalized = role.color.toLowerCase()
      if (!customRoles.has(normalized)) customRoles.set(normalized, role)
    } else if (!present.has(role.key)) {
      present.set(role.key, role)
    }
  }
  return roleOrder.flatMap((key) => {
    if (key === 'custom') return [...customRoles.values()]
    const role = present.get(key)
    return role ? [role] : []
  })
}

export interface NodeNeighborhood {
  nodes: ReadonlySet<string>
  edges: ReadonlySet<string>
}

export function collectNeighborhood(view: Pick<AtlasView, 'edges'> | null | undefined, selectedNodeId: string | null): NodeNeighborhood | null {
  if (!view || !selectedNodeId) return null
  const nodes = new Set<string>([selectedNodeId])
  const edges = new Set<string>()
  for (const edge of view.edges) {
    if (edge.source !== selectedNodeId && edge.target !== selectedNodeId) continue
    nodes.add(edge.source)
    nodes.add(edge.target)
    edges.add(edge.id)
  }
  return { nodes, edges }
}

export interface EdgeStyleLegendItem {
  line: AtlasDiagramEdge['line']
  label: string
}

export const edgeLineLabels: Record<AtlasDiagramEdge['line'], string> = {
  solid: 'Синхронный / запись / доступ',
  dashed: 'Асинхронный',
  dotted: 'Чтение',
}

const edgeLineOrder: AtlasDiagramEdge['line'][] = ['solid', 'dashed', 'dotted']

export function collectEdgeLegend(view: Pick<AtlasView, 'edges'> | null | undefined): EdgeStyleLegendItem[] {
  const present = new Set((view?.edges ?? []).map((edge) => edge.line))
  return edgeLineOrder.filter((line) => present.has(line)).map((line) => ({ line, label: edgeLineLabels[line] }))
}

export function edgeMidpoint(points: Point[]): Point | null {
  if (!points.length) return null
  const middle = Math.floor(points.length / 2)
  if (points.length % 2 === 1) return points[middle]
  const [x1, y1] = points[middle - 1]
  const [x2, y2] = points[middle]
  return [(x1 + x2) / 2, (y1 + y2) / 2]
}

export type HeatLevel = 0 | 1 | 2 | 3

export function computeHeatLevel(commitCount: number, maxCommits: number): HeatLevel {
  if (commitCount <= 0 || maxCommits <= 0) return 0
  const ratio = commitCount / maxCommits
  if (ratio >= 0.67) return 3
  if (ratio >= 0.34) return 2
  return 1
}

export function pushViewTrail(trail: readonly string[], fromViewId: string | undefined, toViewId: string): string[] {
  if (!fromViewId || fromViewId === toViewId) return [...trail]
  const existing = trail.indexOf(toViewId)
  if (existing !== -1) return trail.slice(0, existing)
  return [...trail.filter((id) => id !== fromViewId), fromViewId]
}
