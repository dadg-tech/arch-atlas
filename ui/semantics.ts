import type { AtlasDiagramNode, AtlasView } from './types'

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
