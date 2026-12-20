export type Point = [number, number]

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export interface NodeMetadata {
  watchedPaths: string[]
  kbRefs: string[]
  adr: string[]
}

export interface AtlasDiagramNode extends Bounds {
  id: string
  parent: string | null
  level: number
  children: string[]
  title: string
  technology?: string | null
  description?: string | null
  kind: string
  shape: string
  color: string
  tags: string[]
  navigateTo?: string | null
  metadata: NodeMetadata
}

export interface AtlasDiagramEdge {
  id: string
  source: string
  target: string
  label?: string | null
  points: Point[]
  labelBBox?: Bounds | null
  color: string
  line: 'solid' | 'dashed' | 'dotted'
  kind?: string | null
  notes?: string | null
  stepIndex?: number | null
}

export interface AtlasView {
  id: string
  title: string
  kind: 'element' | 'dynamic'
  description?: string | null
  bounds: Bounds
  nodes: AtlasDiagramNode[]
  edges: AtlasDiagramEdge[]
}

export interface AtlasCommit {
  sha: string
  date: string
  subject: string
  pr?: string
  files: string[]
  nodes: string[]
}

export interface AtlasTask {
  id: string
  title: string
  pr?: string
  date: string
  narrative: boolean
  nodes: string[]
  commits: AtlasCommit[]
  why?: string
  decision?: string
  tradeoffs?: string
}

export interface ChronicleNode extends NodeMetadata {
  id: string
  title: string
  tech: string | null
  commitCount: number
  taskIds: string[]
  lastCommitDate: string | null
  recentCommits: AtlasCommit[]
}

export interface AtlasProjectBundle {
  project: { slug: string; title: string; repoPath: string; cbmProject: string; defaultBranch: string }
  views: AtlasView[]
  chronicle: {
    drift: { behind: number | null; ahead: number | null; head?: string | null; defaultBranch?: string; branch?: string; error?: string }
    commits: AtlasCommit[]
    tasks: AtlasTask[]
    nodes: Record<string, ChronicleNode>
  }
}

export interface ProjectSummary {
  slug: string
  title: string
  viewCount: number
  taskCount: number
  commitCount: number
  driftBehind: number | null
}

export interface AtlasProjects {
  version: 1
  projects: ProjectSummary[]
}
