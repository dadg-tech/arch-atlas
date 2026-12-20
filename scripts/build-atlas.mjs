import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const defaultRoot = fileURLToPath(new URL('..', import.meta.url))
const slugPattern = /^[a-z0-9_-]+$/
const emptyBounds = () => ({ x: 0, y: 0, width: 0, height: 0 })

export function normalizeMetaList(value) {
  if (value == null) return []
  const raw = Array.isArray(value) ? value.flat(Infinity) : [value]
  const result = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed && !result.includes(trimmed)) result.push(trimmed)
  }
  return result
}

export function normalizeView(view) {
  const isDynamic = view?._type === 'dynamic'
  const nodes = Array.isArray(view?.nodes) ? view.nodes : []
  const edges = Array.isArray(view?.edges) ? view.edges : []
  return {
    id: view.id,
    title: view.title || view.id,
    kind: isDynamic ? 'dynamic' : 'element',
    description: view.description?.txt || view.description?.md || undefined,
    bounds: view.bounds ?? emptyBounds(),
    nodes: nodes.map((node) => ({
      id: node.id,
      parent: node.parent ?? null,
      level: node.level ?? 0,
      children: Array.isArray(node.children) ? node.children : [],
      title: node.title || node.id,
      technology: node.technology || undefined,
      description: node.description?.txt || node.description?.md || undefined,
      kind: node.kind || 'service',
      shape: node.shape || 'rectangle',
      color: node.color || 'primary',
      tags: Array.isArray(node.tags) ? node.tags : [],
      navigateTo: node.navigateTo || undefined,
      metadata: {
        watchedPaths: normalizeMetaList(node.metadata?.watched_paths),
        kbRefs: normalizeMetaList(node.metadata?.kb_refs),
        adr: normalizeMetaList(node.metadata?.adr),
      },
      x: node.x ?? 0,
      y: node.y ?? 0,
      width: node.width ?? 0,
      height: node.height ?? 0,
    })),
    edges: edges.map((edge, index) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: edge.label || undefined,
      points: Array.isArray(edge.points) ? edge.points : [],
      labelBBox: edge.labelBBox || undefined,
      color: edge.color || 'gray',
      line: edge.line === 'solid' || edge.line === 'dotted' ? edge.line : 'dashed',
      kind: edge.kind || undefined,
      notes: edge.notes?.md || edge.notes?.txt || undefined,
      stepIndex: isDynamic ? index + 1 : undefined,
    })),
  }
}

function compareTitles(a, b) {
  const left = a.title || a.id || ''
  const right = b.title || b.id || ''
  const byTitle = left.localeCompare(right, 'ru', { numeric: true })
  if (byTitle !== 0) return byTitle
  return String(a.id || '').localeCompare(String(b.id || ''), 'en')
}

export function checkViewDensity(views, options = {}) {
  const { maxIndexLeaves = 9 } = options
  const list = Array.isArray(views) ? views : []
  const index = list.find((view) => view?.id === 'index')
  if (!index) return []
  const nodes = Array.isArray(index.nodes) ? index.nodes : []
  const leaves = nodes.filter((node) => !(node?.children?.length))
  if (leaves.length <= maxIndexLeaves) return []

  const warnings = [
    `index view has ${leaves.length} leaf nodes (recommended 5–9); keep index as a C4 Context/Container overview and move details behind navigateTo drilldowns`,
  ]
  if (!nodes.some((node) => Boolean(node?.navigateTo))) {
    warnings.push('index view has no navigateTo drilldowns; link overview nodes to detailed views with navigateTo')
  }
  return warnings
}

export function sortViews(views) {
  const rank = (view) => (view.id === 'index' ? 0 : view.kind === 'dynamic' ? 2 : 1)
  return [...views].sort((a, b) => rank(a) - rank(b) || compareTitles(a, b))
}

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function asAssetList(value) {
  if (Array.isArray(value)) return value.filter(Boolean).map(String)
  return value ? [String(value)] : []
}

export function injectAssetsHtml(html, assets = {}) {
  if (typeof html !== 'string') throw new TypeError('html must be a string')
  const js = asAssetList(assets.js)
  const css = asAssetList(assets.css)
  const styleTags = css.map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">`)
  const scriptTags = js.map((src) => `<script type="module" src="${escapeAttr(src)}"></script>`)
  const tags = [...styleTags, ...scriptTags].join('\n  ')

  if (html.includes('<!-- ATLAS_SCRIPTS -->')) {
    return html.replace('<!-- ATLAS_SCRIPTS -->', () => tags)
  }

  const mainScript = /<script\b[^>]*\bsrc=["'](?:\.?\/)?main\.tsx["'][^>]*>(?:\s*<\/script>)?/i
  if (mainScript.test(html)) {
    return html.replace(mainScript, () => tags)
  }

  if (/(?:\.?\/)main\.tsx/.test(html)) {
    let output = html.replace(/(?:\.?\/)main\.tsx/g, () => escapeAttr(js[0] ?? ''))
    if (styleTags.length) {
      if (/<\/head>/i.test(output)) {
        output = output.replace(/<\/head>/i, () => `  ${styleTags.join('\n  ')}\n</head>`)
      } else {
        output = `${styleTags.join('\n')}\n${output}`
      }
    }
    return output
  }

  throw new Error('ui/index.html must contain <!-- ATLAS_SCRIPTS --> or /main.tsx to inject built assets')
}

export function listProjectSlugs(root = defaultRoot) {
  const projectsDir = join(root, 'projects')
  if (!existsSync(projectsDir)) return []
  return readdirSync(projectsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()
      && existsSync(join(projectsDir, entry.name, 'atlas.json'))
      && existsSync(join(projectsDir, entry.name, 'likec4.config.json')))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'))
}

function fallbackProject(root, slug) {
  let atlas = {}
  let config = {}
  try {
    atlas = JSON.parse(readFileSync(join(root, 'projects', slug, 'atlas.json'), 'utf8'))
  } catch {}
  try {
    config = JSON.parse(readFileSync(join(root, 'projects', slug, 'likec4.config.json'), 'utf8'))
  } catch {}
  return {
    slug,
    title: atlas.title || config.title || slug,
    repoPath: atlas.repoPath,
    cbmProject: atlas.cbmProject,
    defaultBranch: atlas.defaultBranch ?? 'main',
  }
}

async function loadRawViews(root, slug) {
  const tempDir = mkdtempSync(join(tmpdir(), `arch-atlas-${slug}-`))
  const tempFile = join(tempDir, 'model.ts')
  try {
    const nodeModules = join(root, 'node_modules')
    if (existsSync(nodeModules)) symlinkSync(nodeModules, join(tempDir, 'node_modules'), 'dir')

    const localBin = join(root, 'node_modules', '.bin', 'likec4')
    const command = existsSync(localBin)
      ? [localBin, 'gen', 'model', '--project', slug, '-o', tempFile]
      : ['bunx', 'likec4', 'gen', 'model', '--project', slug, '-o', tempFile]
    const result = spawnSync(command[0], command.slice(1), {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    if (result.error) throw result.error
    if (result.status !== 0) {
      const detail = [result.stderr, result.stdout].filter(Boolean).join('\n').trim().split('\n').slice(-12).join('\n')
      throw new Error(`likec4 gen model failed for ${slug} (exit ${result.status ?? 'unknown'})${detail ? `:\n${detail}` : ''}`)
    }
    if (!existsSync(tempFile)) throw new Error(`likec4 gen model produced no file for ${slug}: ${tempFile}`)

    const imported = await import(pathToFileURL(tempFile).href)
    const views = imported?.likec4model?.$data?.views
    if (!views) throw new Error(`likec4model.$data.views is missing for ${slug}`)
    return Array.isArray(views) ? views : Object.values(views)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

export async function buildProjectData(root, slug, generatedAt = new Date().toISOString()) {
  if (!slugPattern.test(slug)) throw new Error(`invalid project slug: ${slug}`)
  const rawViews = await loadRawViews(root, slug)
  const views = sortViews(rawViews.map(normalizeView))
  for (const warning of checkViewDensity(views)) {
    console.warn(`[data] warning: ${slug}: ${warning}`)
  }

  const projectDir = join(root, 'projects', slug)
  const indexFile = join(projectDir, 'chronicle', 'git-index.json')
  let gitIndex = null
  if (existsSync(indexFile)) {
    try {
      gitIndex = JSON.parse(readFileSync(indexFile, 'utf8'))
    } catch (error) {
      throw new Error(`${slug}: failed to parse ${indexFile}: ${error.message}`)
    }
  } else {
    console.warn(`[data] warning: ${slug}: chronicle/git-index.json is missing; writing empty chronicle`)
  }

  const project = gitIndex?.project ?? fallbackProject(root, slug)
  const chronicle = {
    drift: gitIndex?.drift ?? { branch: project.defaultBranch ?? 'main', ahead: null, behind: null },
    commits: Array.isArray(gitIndex?.commits) ? gitIndex.commits : [],
    tasks: Array.isArray(gitIndex?.tasks) ? gitIndex.tasks : [],
    nodes: gitIndex?.nodes && typeof gitIndex.nodes === 'object' ? gitIndex.nodes : {},
  }
  const data = { version: 1, generatedAt, project, views, chronicle }

  const outDir = join(root, 'dist-data')
  mkdirSync(outDir, { recursive: true })
  const outFile = join(outDir, `${slug}.json`)
  writeFileSync(outFile, JSON.stringify(data) + '\n')
  return { slug, data, outFile }
}

export function buildProjectsManifest(root = defaultRoot, generatedAt = new Date().toISOString()) {
  const slugs = listProjectSlugs(root)
  const projects = []
  for (const slug of slugs) {
    const dataFile = join(root, 'dist-data', `${slug}.json`)
    if (!existsSync(dataFile)) continue
    try {
      const data = JSON.parse(readFileSync(dataFile, 'utf8'))
      projects.push({
        slug,
        title: data.project?.title || slug,
        viewCount: Array.isArray(data.views) ? data.views.length : 0,
        taskCount: Array.isArray(data.chronicle?.tasks) ? data.chronicle.tasks.length : 0,
        commitCount: Array.isArray(data.chronicle?.commits) ? data.chronicle.commits.length : 0,
        driftBehind: data.chronicle?.drift?.behind ?? null,
      })
    } catch (error) {
      console.warn(`[data] warning: skipped ${slug} in projects.json: ${error.message}`)
    }
  }
  const manifest = { version: 1, generatedAt, projects }
  const outDir = join(root, 'dist-data')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'projects.json'), JSON.stringify(manifest, null, 2) + '\n')
  return manifest
}

function runIndexGit(root, project) {
  const script = join(root, 'scripts', 'index-git.mjs')
  if (!existsSync(script)) {
    console.warn(`[data] warning: indexer not found: ${script}; using existing git-index.json files`)
    return false
  }
  const args = project ? [script, '--project', project] : [script, '--all']
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
  if (result.error) {
    console.warn(`[data] warning: failed to run index-git.mjs: ${result.error.message}; continuing with existing git-index.json`)
    return false
  }
  if (result.status !== 0) {
    console.warn(`[data] warning: index-git.mjs exited with ${result.status ?? 'unknown'}; continuing with existing git-index.json`)
    return false
  }
  return true
}

export async function buildData(root = defaultRoot, { project } = {}) {
  const generatedAt = new Date().toISOString()
  const slugs = project ? [project] : listProjectSlugs(root)
  if (project && !slugPattern.test(project)) throw new Error(`invalid project slug: ${project}`)
  if (project && !slugs.includes(project)) {
    throw new Error(`unknown project '${project}' (projects/<slug> must contain atlas.json and likec4.config.json)`)
  }
  if (!slugs.length) {
    console.warn('[data] warning: no projects found under projects/*/ (need atlas.json and likec4.config.json)')
  }

  console.log(`[data] refreshing git index (bun scripts/index-git.mjs ${project ? `--project ${project}` : '--all'})...`)
  runIndexGit(root, project)

  const built = []
  for (const slug of slugs) {
    const { data } = await buildProjectData(root, slug, generatedAt)
    built.push({ slug, data })
    console.log(`[data] ${slug}: ${data.views.length} views, ${data.chronicle.tasks.length} tasks, ${data.chronicle.commits.length} commits -> dist-data/${slug}.json`)
  }
  const manifest = buildProjectsManifest(root, generatedAt)
  console.log(`[data] wrote dist-data/projects.json (${manifest.projects.length} project${manifest.projects.length === 1 ? '' : 's'})`)
  return { generatedAt, built, manifest }
}

export async function buildUi(root = defaultRoot, { required = false } = {}) {
  const uiDir = join(root, 'ui')
  const entry = join(uiDir, 'main.tsx')
  const htmlFile = join(uiDir, 'index.html')
  if (!existsSync(entry)) {
    if (required) throw new Error(`ui/main.tsx not found: ${entry}`)
    console.log('[ui] ui/main.tsx not found; skipping UI build')
    return { skipped: true }
  }
  if (!existsSync(htmlFile)) throw new Error(`ui/index.html not found: ${htmlFile}`)
  const template = readFileSync(htmlFile, 'utf8')
  const outDir = join(root, 'dist-ui')

  rmSync(outDir, { recursive: true, force: true })
  let result
  try {
    result = await Bun.build({
      entrypoints: [entry],
      outdir: outDir,
      target: 'browser',
      minify: true,
      sourcemap: 'linked',
      naming: 'assets/[name]-[hash].[ext]',
    })
  } catch (error) {
    // Bun.build throws an AggregateError for unresolved imports instead of returning logs.
    const messages = []
    for (const item of Array.isArray(error?.errors) ? error.errors : []) {
      messages.push(item?.message ?? String(item))
    }
    if (!messages.length) messages.push(error?.message ?? String(error))
    throw new Error(`UI bundle failed:\n${messages.join('\n')}`)
  }
  if (!result.success) {
    const messages = (result.logs ?? []).map((entryLog) => entryLog?.message ?? String(entryLog))
    throw new Error(`UI bundle failed${messages.length ? `:\n${messages.join('\n')}` : ''}`)
  }

  const toUrl = (filePath) => '/' + relative(outDir, filePath).split(sep).join('/')
  const js = result.outputs
    .filter((output) => output.kind === 'entry-point' && output.path.endsWith('.js'))
    .map((output) => toUrl(output.path))
  const css = result.outputs
    .filter((output) => output.path.endsWith('.css'))
    .map((output) => toUrl(output.path))
    .sort()
  if (!js.length) throw new Error('UI bundle produced no entry-point JavaScript')

  writeFileSync(join(outDir, 'index.html'), injectAssetsHtml(template, { js, css }))
  console.log(`[ui] built dist-ui/index.html (${js.length} script${js.length === 1 ? '' : 's'}, ${css.length} stylesheet${css.length === 1 ? '' : 's'})`)
  return { skipped: false, outDir, js, css }
}

function usage() {
  console.log(`Usage: bun scripts/build-atlas.mjs [--data-only | --ui-only] [--project <slug>]

  (no flags)        Build pre-layouted project data (dist-data/) and UI bundle (dist-ui/)
  --data-only       Only refresh git index + LikeC4 views + dist-data/*.json (skip UI bundle)
  --ui-only         Only bundle ui/main.tsx into dist-ui/ (skip LikeC4/git)
  --project <slug>  With data mode, rebuild data for one project and refresh projects.json
  -h, --help        Show this help`)
}

function parseArgs(argv) {
  let dataOnly = false
  let uiOnly = false
  let project
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--data-only') dataOnly = true
    else if (arg === '--ui-only') uiOnly = true
    else if (arg === '--project' || arg === '--project=' || arg.startsWith('--project=')) {
      let value
      if (arg.startsWith('--project=')) value = arg.slice('--project='.length)
      else {
        value = argv[++i]
        if (!value || value.startsWith('--')) throw new Error('--project requires a slug value')
      }
      if (!slugPattern.test(value)) throw new Error(`invalid project slug: ${value}`)
      project = value
    } else if (arg === '-h' || arg === '--help') {
      usage()
      process.exit(0)
    } else {
      throw new Error(`unknown option: ${arg}`)
    }
  }
  if (dataOnly && uiOnly) throw new Error('--data-only and --ui-only cannot be combined')
  if (project && uiOnly) throw new Error('--project cannot be combined with --ui-only')
  return { dataOnly, uiOnly, project }
}

async function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`build-atlas: ${error.message}`)
    usage()
    process.exit(2)
  }

  const root = defaultRoot
  const started = performance.now()
  try {
    if (!options.uiOnly) {
      await buildData(root, { project: options.project })
    }
    if (!options.dataOnly) {
      await buildUi(root, { required: options.uiOnly })
    }
  } catch (error) {
    console.error(`build-atlas: ${error?.message ?? error}`)
    process.exit(1)
  }
  console.log(`build-atlas: done in ${Math.round(performance.now() - started)} ms`)
}

if (import.meta.main) {
  await main()
}
