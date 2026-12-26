import { matchGlob, validateRule } from './path-v1.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectsPath = fileURLToPath(new URL('../projects/', import.meta.url))
const format = '--format=%x1e%H%x00%P%x00%as%x00%s'
const defaultLogOptions = ['--name-only', '-z', '--date=short', '--no-color', '--no-notes', '--no-show-signature', '--no-diff-merges', format]
const identifier = /^[\w-]+$/
const metadataFields = new Map([['watched_paths', 'watchedPaths'], ['kb_refs', 'kbRefs'], ['adr', 'adr']])
const unique = (values) => [...new Set(values)]

export function parseModel(source) {
  const tokens = (source.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|[{}\[\],=]|[^\s{}\[\],='"]+/g) ?? [])
    .filter((token) => !token.startsWith('//') && !token.startsWith('/*'))
  const quoted = (token) => token?.startsWith("'") || token?.startsWith('"')
  const unwrap = (token) => token.slice(1, -1).replace(/\\(['"\\])/g, '$1')
  const modelStart = tokens.findIndex((token, i) => token === 'model' && tokens[i + 1] === '{')
  if (modelStart < 0) throw new Error('model.c4 has no model block')

  const nodes = []
  let cursor = modelStart + 2

  function readBlock(parent, metadata = false) {
    while (cursor < tokens.length) {
      const name = tokens[cursor++]
      if (name === '}') return
      if (name === '{') {
        readBlock(null, true)
        continue
      }
      if (!metadata && identifier.test(name) && tokens[cursor] === '=' && identifier.test(tokens[cursor + 1] ?? '')) {
        cursor += 2
        const id = parent ? `${parent.id}.${name}` : name
        const title = quoted(tokens[cursor]) ? unwrap(tokens[cursor++]) : name
        const node = { id, title, tech: null, watchedPaths: [], kbRefs: [], adr: [] }
        nodes.push(node)
        if (tokens[cursor] === '{') {
          cursor++
          readBlock(node)
        }
        continue
      }
      if (!parent) continue
      if (!metadata && ['title', 'technology'].includes(name) && quoted(tokens[cursor])) {
        parent[name === 'title' ? 'title' : 'tech'] = unwrap(tokens[cursor++])
      }
      if (!metadata && name === 'metadata' && tokens[cursor] === '{') {
        cursor++
        readBlock(parent, true)
      }
      const field = metadataFields.get(name)
      if (metadata && field) {
        if (quoted(tokens[cursor])) parent[field].push(unwrap(tokens[cursor++]))
        if (tokens[cursor] === '[') {
          cursor++
          while (cursor < tokens.length && tokens[cursor] !== ']') {
            const value = tokens[cursor++]
            if (quoted(value)) parent[field].push(unwrap(value))
          }
          cursor++
        }
      }
    }
  }

  readBlock(null)
  return nodes
}

export function matchesPath(pattern, file) {
  const normalized = pattern.replace(/^\.\//, '').replace(/\/+$/, '')
  if (!normalized) return false
  if (!normalized.includes('*')) return file === normalized || file.startsWith(normalized + '/')

  const escape = (segment) => segment.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')
  const expression = normalized.split(/(\*\*\/|\*\*|\*)/).map((part) => {
    if (part === '**/') return '(?:[^/]+/)*'
    if (part === '**') return '.*'
    if (part === '*') return '[^/]*'
    return escape(part)
  }).join('')
  return new RegExp('^' + expression + '$').test(file)
}

export function parseLog(output) {
  return output.split(/\x1e(?=[\da-f]{40,64}\x00)/).filter(Boolean).map((record) => {
    const [sha, parents, date, subject, ...paths] = record.split('\0')
    if (paths[0]?.startsWith('\n')) paths[0] = paths[0].slice(1)
    return { sha, parents: parents ? parents.split(' ') : [], date, subject, files: unique(paths.filter(Boolean)).sort() }
  })
}

export function prNumber(subject) {
  return subject.match(/^Merge pull request #(\d+)\b|\(#(\d+)\)\s*$/)?.slice(1).find(Boolean)
}

function git(repoPath, args) {
  return execFileSync('git', ['-C', repoPath, ...args], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function readDrift(repoPath, branch) {
  let tip
  try {
    tip = git(repoPath, ['rev-parse', '--verify', '--quiet', '--end-of-options', branch + '^{commit}']).trim()
  } catch (error) {
    if (error.status === 1) return { branch, ahead: null, behind: null }
    throw error
  }
  const [ahead, behind] = git(repoPath, ['rev-list', '--left-right', '--count', 'HEAD...' + tip, '--'])
    .trim().split(/\s+/).map(Number)
  return { branch, ahead, behind }
}

function readStories(directory) {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith('.md'))
    .map((file) => file.name).sort().map((file) => {
      const source = readFileSync(join(directory, file), 'utf8')
      const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
      if (!frontmatter) throw new Error(`${file}: missing YAML frontmatter`)
      const story = Bun.YAML.parse(frontmatter[1])
      const fields = ['id', 'title', 'date', 'why', 'decision', 'tradeoffs']
      if (!fields.every((key) => typeof story?.[key] === 'string' && story[key].trim())
        || !['nodes', 'commits'].every((key) => Array.isArray(story[key]) && story[key].every((item) => typeof item === 'string'))) {
        throw new Error(`${file}: invalid story frontmatter`)
      }
      return { ...story, pr: story.pr == null ? undefined : String(story.pr) }
    })
}

export function pathCoverage(model, files, version = 'legacy') {
  if (!['legacy', 'v1'].includes(version)) throw new Error('unsupported_version')
  for (const node of model) {
    for (const rule of node.watchedPaths) {
      const error = version === 'v1' && validateRule(rule)
      if (error) throw new Error(node.id + ': ' + error)
    }
  }
  const match = version === 'legacy' ? matchesPath : (rule, file) => matchGlob(file, rule)
  const byFile = new Map()
  const uncovered = []
  const overlaps = []
  for (const file of new Set(files)) {
    const nodes = model.filter(node => node.watchedPaths.some(rule => match(rule, file))).map(node => node.id)
    byFile.set(file, nodes)
    if (!nodes.length) uncovered.push(file)
    if (nodes.length > 1) overlaps.push({ file, nodes })
  }
  return { byFile, summary: { version, files: byFile.size, uncovered, overlaps } }
}

export function previewPaths(model, files) {
  const before = pathCoverage(model, files)
  const after = pathCoverage(model, files, 'v1')
  const changes = []
  for (const [file, oldNodes] of before.byFile) {
    const newNodes = after.byFile.get(file)
    if (JSON.stringify(oldNodes) === JSON.stringify(newNodes)) continue
    const suggestions = model.flatMap(node => node.watchedPaths
      .filter(rule => !rule.includes('*') && file.startsWith(rule + '/') && !matchGlob(file, rule))
      .map(rule => ({ node: node.id, rule, useDirectory: rule + '/' })))
    changes.push({ file, oldNodes, newNodes, suggestions })
  }
  return { before: before.summary, after: after.summary, changes }
}

export function makeIndex(project, drift, model, commits, stories, mergeMembership = new Map()) {
  const coverage = pathCoverage(model, commits.flatMap(commit => commit.files), project.pathRules)
  const modelById = new Map(model.map((node) => [node.id, node]))
  const indexed = commits.map(({ parents, ...commit }) => ({
    ...commit,
    pr: mergeMembership.get(commit.sha) ?? prNumber(commit.subject),
    nodes: model.filter(node => commit.files.some(file => coverage.byFile.get(file).includes(node.id))).map(node => node.id),
  }))
  const groups = new Map()
  for (const commit of indexed) {
    if (!commit.pr && !commit.nodes.length) continue
    const key = commit.pr ? 'pr-' + commit.pr : 'commit-' + commit.sha
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(commit)
  }
  const taskFrom = (id, items) => {
    const primary = items.find(({ subject }) => !subject.startsWith('Merge pull request #')) ?? items[0]
    return {
      id,
      title: primary.subject,
      date: items[0].date,
      pr: primary.pr,
      narrative: false,
      nodes: unique(items.flatMap(({ nodes }) => nodes)).sort(),
      commits: items,
    }
  }

  const tasks = []
  const usedIds = new Set()
  const storyGroups = new Set()
  for (const story of stories) {
    if (usedIds.has(story.id)) throw new Error(`Duplicate story ID: ${story.id}`)
    usedIds.add(story.id)
    const group = story.pr ? 'pr-' + story.pr : story.id
    if (storyGroups.has(group)) throw new Error(`Duplicate story group: ${group}`)
    storyGroups.add(group)
    const storyCommits = story.commits.map((prefix) => {
      const matches = indexed.filter(({ sha }) => sha.startsWith(prefix))
      if (matches.length !== 1) throw new Error(`${story.id}: unknown or ambiguous commit ${prefix}`)
      return matches[0]
    })
    const items = [...new Map([...groups.get(group) ?? [], ...storyCommits].map((commit) => [commit.sha, commit])).values()]
    const nodes = unique([...story.nodes, ...items.flatMap((commit) => commit.nodes)]).sort()
    for (const node of nodes) {
      if (!modelById.has(node)) throw new Error(`${story.id}: unknown node ${node}`)
    }
    tasks.push({ ...story, narrative: true, commits: items, nodes })
  }

  let standaloneCount = 0
  for (const [id, items] of groups) {
    if (storyGroups.has(id)) continue
    if (!items[0].pr && standaloneCount++ >= 24) continue
    if (usedIds.has(id)) throw new Error(`Duplicate task ID: ${id}`)
    tasks.push(taskFrom(id, items))
  }
  tasks.sort((a, b) => Number(b.narrative) - Number(a.narrative) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id, 'en', { numeric: true }))

  const nodes = Object.fromEntries(model.map((node) => {
    const touchingTasks = tasks.filter((task) => task.nodes.includes(node.id))
    const touchingCommits = indexed.filter((commit) => commit.nodes.includes(node.id))
      .sort((a, b) => b.date.localeCompare(a.date))
    return [node.id, {
      ...node,
      commitCount: touchingCommits.length,
      taskIds: touchingTasks.map(({ id }) => id),
      lastCommitDate: touchingCommits[0]?.date ?? null,
      recentCommits: touchingCommits.slice(0, 8),
    }]
  }))
  return { project, drift, commits: indexed, tasks, nodes, coverage: coverage.summary }
}

export function resolveProjectMetadata(config, likec4Meta = {}, overrideRepo, pathExists = existsSync) {
  if (overrideRepo) {
    return {
      ...config,
      repoPath: overrideRepo,
      cbmProject:
        overrideRepo === likec4Meta.repo && likec4Meta.cbm_project
          ? likec4Meta.cbm_project
          : overrideRepo === config.repoPath
            ? config.cbmProject
            : overrideRepo.replace(/^\/+/, '').replaceAll('/', '-'),
    }
  }
  if (pathExists(config.repoPath)) return config
  if (likec4Meta.repo) {
    return {
      ...config,
      repoPath: likec4Meta.repo,
      cbmProject: likec4Meta.cbm_project || likec4Meta.repo.replace(/^\/+/, '').replaceAll('/', '-'),
    }
  }
  return config
}

function indexProject(slug, preview = false) {
  const directory = join(projectsPath, slug)
  const chronicle = join(directory, 'chronicle')
  const config = JSON.parse(readFileSync(join(directory, 'atlas.json'), 'utf8'))
  const override = process.env[`ARCH_ATLAS_${slug.toUpperCase().replaceAll('-', '_')}_REPO`]
  const likec4Config = join(directory, 'likec4.config.json')
  const likec4Meta = existsSync(likec4Config)
    ? (JSON.parse(readFileSync(likec4Config, 'utf8')).metadata ?? {})
    : {}
  const resolved = resolveProjectMetadata(config, likec4Meta, override)
  const repoPath = resolved.repoPath
  if (preview) {
    const model = parseModel(readFileSync(join(directory, 'model.c4'), 'utf8'))
    const files = git(repoPath, ['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0').filter(Boolean)
    console.log(JSON.stringify(previewPaths(model, files), null, 2))
    return
  }
  const logOptions = config.pathRules === 'v1' ? ['--no-renames', ...defaultLogOptions] : defaultLogOptions
  const commits = parseLog(git(repoPath, ['log', '-n', '120', '--topo-order', ...logOptions]))
  const stories = readStories(join(chronicle, 'stories'))
  for (const revision of unique(stories.flatMap((story) => story.commits))) {
    if (!/^[\da-f]{7,64}$/.test(revision)) throw new Error(`Invalid story commit: ${revision}`)
    if (!commits.some(({ sha }) => sha.startsWith(revision))) {
      commits.push(...parseLog(git(repoPath, ['show', ...logOptions, revision, '--'])))
    }
  }
  const recent = new Set(commits.map(({ sha }) => sha))
  const membership = new Map()
  // Attribute branch commits to the PR that merged them, even if their subjects reference another PR.
  for (const { sha, parents, subject } of [...commits].reverse()) {
    const pr = subject.match(/^Merge pull request #(\d+)\b/)?.[1]
    if (!pr || parents.length < 2) continue
    const introduced = git(repoPath, ['rev-list', `${parents[0]}..${sha}`, '--']).trim().split('\n')
    for (const revision of introduced) {
      if (recent.has(revision) && !membership.has(revision)) membership.set(revision, pr)
    }
    membership.set(sha, pr)
  }
  const model = parseModel(readFileSync(join(directory, 'model.c4'), 'utf8'))
  const index = makeIndex(resolved, readDrift(repoPath, config.defaultBranch), model, commits, stories, membership)
  mkdirSync(chronicle, { recursive: true })
  writeFileSync(join(chronicle, 'git-index.json'), JSON.stringify(index, null, 2) + '\n')
  writeFileSync(join(chronicle, 'index.generated.ts'), generatedTypes)
  console.log(`${slug}: ${index.commits.length} commits, ${index.tasks.length} tasks, ${Object.values(index.nodes).filter((node) => node.commitCount > 0).length}/${model.length} nodes matched`)
}

const generatedTypes = `// Generated by scripts/index-git.mjs.
import data from './git-index.json'

export type Commit = { sha: string; date: string; subject: string; pr?: string; files: string[]; nodes: string[] }
export type Task = { id: string; title: string; date: string; pr?: string; narrative: boolean; nodes: string[]; commits: Commit[]; why?: string; decision?: string; tradeoffs?: string }
export type AtlasNode = { id: string; title: string; tech: string | null; watchedPaths: string[]; kbRefs: string[]; adr: string[]; commitCount: number; taskIds: string[]; lastCommitDate: string | null; recentCommits: Commit[] }

export const gitIndex: {
  project: { slug: string; title: string; repoPath: string; cbmProject: string; defaultBranch: string }
  drift: { branch: string; ahead: number | null; behind: number | null }
  commits: Commit[]
  tasks: Task[]
  nodes: Record<string, AtlasNode>
} = data
`

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--all') {
    if (existsSync(projectsPath)) {
      for (const entry of readdirSync(projectsPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
        if (entry.isDirectory() && await Bun.file(join(projectsPath, entry.name, 'atlas.json')).exists()) indexProject(entry.name)
      }
    }
  } else if (args.length === 2 && args[0] === '--preview-paths' && identifier.test(args[1])) {
    indexProject(args[1], true)
  } else if (args.length === 2 && args[0] === '--project' && identifier.test(args[1])) {
    indexProject(args[1])
  } else {
    console.error('Usage: bun scripts/index-git.mjs --project <slug> | --preview-paths <slug> | --all')
    process.exitCode = 1
  }
}
