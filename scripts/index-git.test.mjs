import { describe, expect, test } from 'bun:test'
import { makeIndex, matchesPath, parseLog, parseModel, prNumber, resolveProjectMetadata } from './index-git.mjs'

const model = parseModel(`
  model {
    system = app "Гараж" {
      summary 'literal { metadata }'
      metadata {
        watched_paths [
          'web/src/**', // comment containing }
          'shared/contracts'
        ]
        kb_refs ['projects/car']
        adr 'adr/ADR-1'
      }
      description '''ignore { fake = app 'False' }'''
      api=service 'API' {
        style { color blue }
        technology 'Go'
        metadata { watched_paths ['server/*.go'] }
      }
      store = service {
        title "Хранилище"
      }
      leaf = service 'Лист'
    }
    system.api -> system.store 'Связь'
  }
`)

describe('model indexing', () => {
  test('keeps nested metadata on its own elements', () => {
    expect(model.map(({ id, title, tech }) => [id, title, tech])).toEqual([
      ['system', 'Гараж', null],
      ['system.api', 'API', 'Go'],
      ['system.store', 'Хранилище', null],
      ['system.leaf', 'Лист', null],
    ])
    expect(model[0]).toMatchObject({
      watchedPaths: ['web/src/**', 'shared/contracts'],
      kbRefs: ['projects/car'],
      adr: ['adr/ADR-1'],
    })
    expect(model[1].watchedPaths).toEqual(['server/*.go'])
  })

  test('matches exact files, directory boundaries, and globstars with zero or more directories', () => {
    expect(matchesPath('web/src', 'web/src/a.ts')).toBe(true)
    expect(matchesPath('web/src/', 'web/src-other/a.ts')).toBe(false)
    expect(matchesPath('server/*.go', 'server/api/handler.go')).toBe(false)
    expect(matchesPath('server/**/*.go', 'server/handler.go')).toBe(true)
    expect(matchesPath('server/**/*.go', 'server/api/v1/handler.go')).toBe(true)
    expect(matchesPath('server/a[1].*', 'server/a[1].go')).toBe(true)
    expect(matchesPath('server/a[1].*', 'server/a1.go')).toBe(false)
  })
})

describe('git indexing', () => {
  const sha = 'a'.repeat(40)
  const second = 'b'.repeat(40)
  const output = ['','\x1e' + sha, second, '2026-12-17', 'Calendar (#12)', '\nweb/src/a page.ts', 'shared/contracts/a\nb.md', ''].join('\0').slice(1)
    + '\x1e' + [second, '', '2026-12-16', 'Handler', '\nserver/handler.go', ''].join('\0')

  test('reads NUL-delimited git paths and extracts PR numbers', () => {
    expect(parseLog(output)[0]).toEqual({
      sha, parents: [second], date: '2026-12-17', subject: 'Calendar (#12)', files: ['shared/contracts/a\nb.md', 'web/src/a page.ts'],
    })
    expect(prNumber('Calendar (#12)')).toBe('12')
    expect(prNumber('Merge pull request #48 from account/branch')).toBe('48')
    expect(prNumber('Discuss #42 in this commit')).toBeUndefined()
  })

  test('merges curated stories with their PR, keeping commit matches distinct from story links', () => {
    const commits = parseLog(output)
    const story = { id: 'calendar', pr: '48', title: 'Календарь', date: '2026-12-17', nodes: ['system.store'], commits: [sha.slice(0, 8)] }
    const index = makeIndex({}, {}, model, commits, [story], new Map([[sha, '48']]))
    expect(index.tasks.map(({ id }) => id)).toEqual(['calendar', 'commit-' + second])
    expect(index.tasks[0]).toMatchObject({ nodes: ['system', 'system.store'], narrative: true, commits: [{ sha, pr: '48' }] })
    expect(index.nodes['system.api']).toMatchObject({ commitCount: 1, lastCommitDate: '2026-12-16' })
    expect(index.nodes['system.store']).toMatchObject({ commitCount: 0, taskIds: ['calendar'], recentCommits: [] })
  })

  test('updates cbmProject alongside fallback repoPath when configured checkout is missing', () => {
    const resolved = resolveProjectMetadata(
      { slug: 'car', repoPath: '/missing/car', cbmProject: 'missing-car' },
      { repo: '/actual/.t3/projects/car', cbm_project: 'actual-.t3-projects-car' },
      undefined,
      () => false,
    )
    expect(resolved).toMatchObject({
      repoPath: '/actual/.t3/projects/car',
      cbmProject: 'actual-.t3-projects-car',
    })
  })
})

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { previewPaths, pathCoverage } from './index-git.mjs'
import { matchGlob, validateRule } from './path-v1.mjs'

test('Atlas respects the path rule snapshot and preserves legacy behavior', () => {
  const cases = JSON.parse(readFileSync(new URL('./path-v1.json', import.meta.url)))
  const code = readFileSync(new URL('./path-v1.mjs', import.meta.url))
  expect(createHash('sha256').update(code).digest('hex')).toBe(cases.sha256)
  for (const c of cases.cases) {
    expect(matchesPath(c.pattern, c.file)).toBe(c.legacy.atlas)
    expect(validateRule(c.pattern) ?? matchGlob(c.file, c.pattern)).toBe(c.v1)
  }
})

test('preview explains directory migration, uncovered files and overlaps without changing the model', () => {
  const nodes = [{id:'api',watchedPaths:['src']},{id:'shared',watchedPaths:['src/**']}]
  const preview = previewPaths(nodes,['src/a.ts','docs/a.md','src/a.ts'])
  expect(preview.before.overlaps).toEqual([{file:'src/a.ts',nodes:['api','shared']}])
  expect(preview.after.uncovered).toEqual(['docs/a.md'])
  expect(preview.changes[0].suggestions[0].useDirectory).toBe('src/')
  expect(nodes[0].watchedPaths).toEqual(['src'])
  const commits = [{sha:'1234567',date:'2026-12-01',subject:'test',files:['src/a.ts']}]
  expect(makeIndex({}, {}, nodes, commits, []).commits[0].nodes).toEqual(['api','shared'])
  expect(makeIndex({pathRules:'v1'}, {}, nodes, commits, []).commits[0].nodes).toEqual(['shared'])
  expect(() => pathCoverage(nodes, [], 'v2')).toThrow('unsupported_version')
})

test('v1 attributes a rename to both the old and new paths', async () => {
  const { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { execFileSync } = await import('node:child_process')
  const cwd = mkdtempSync(tmpdir() + '/atlas-rename-')
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd })
    git('init', '-q')
    git('config', 'diff.renames', 'true')
    writeFileSync(cwd + '/old.ts', 'example')
    git('add', 'old.ts')
    git('commit', '-qm', 'before')
    git('mv', 'old.ts', 'new.txt')
    git('commit', '-qm', 'move')
    mkdirSync(cwd + '/scripts')
    for (const file of ['index-git.mjs', 'path-v1.mjs']) copyFileSync(new URL(file, import.meta.url), cwd + '/scripts/' + file)
    const dir = cwd + '/projects/demo'
    mkdirSync(dir, { recursive: true })
    writeFileSync(dir + '/atlas.json', JSON.stringify({ slug: 'demo', repoPath: cwd, defaultBranch: 'HEAD', pathRules: 'v1' }))
    writeFileSync(dir + '/model.c4', "model { system = app 'Demo' { metadata { watched_paths ['*.ts'] } } }")
    execFileSync(process.execPath, ['scripts/index-git.mjs', '--project', 'demo'], { cwd })
    const index = await Bun.file(dir + '/chronicle/git-index.json').json()
    expect(index.commits[0].files).toEqual(['new.txt', 'old.ts'])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
