import { readFileSync } from 'node:fs'

export function operationKey({ api, method, path }) {
  if (
    !api ||
    typeof api !== 'string' ||
    !/^(get|put|delete|patch|post|options|head|trace)$/i.test(method) ||
    typeof path !== 'string' ||
    !path.startsWith('/')
  )
    throw new Error('Invalid operation')
  return JSON.stringify([api, method.toUpperCase(), path])
}

export function consumers(rows, operation, { publicOnly = false } = {}) {
  const key = operation && operationKey(operation)
  return rows.filter((row) => {
    if (
      ![row.service, row.owner, row.kb_ref, row.source].every((x) => typeof x === 'string' && x.trim()) ||
      !row.kb_ref.startsWith('kb://') ||
      !['manual', 'import', 'test'].includes(row.kind)
    )
      throw new Error('Invalid consumer')
    return (!publicOnly || row.visibility === 'public') && (!key || operationKey(row) === key)
  })
}

if (import.meta.main && process.argv[2] === '--dependencies') {
  const load = (file) => JSON.parse(readFileSync(file, 'utf8'))
  console.log(
    JSON.stringify(dependencySuggestions(load(process.argv[3]), process.argv[4] ? load(process.argv[4]) : [])),
  )
} else if (import.meta.main) {
  const rows = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const options = { publicOnly: process.argv.includes('--public') }
  const input = process.argv[3]
  const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
  const model = process.argv[4] && !process.argv[4].startsWith('--') ? json(process.argv[4]) : {}
  console.log(
    JSON.stringify(
      input && !input.startsWith('--')
        ? impact(json(input), rows, {
            ...options,
            results: model.results,
            slug: model.slug,
            nodes: Object.keys(model.nodes ?? {}),
          })
        : consumers(rows, null, options),
      null,
      2,
    ),
  )
}

export function impact(report, rows, options = {}) {
  if (report.schema !== 'contracts/v1' || report.status !== 'compared') return { status: 'unknown', items: [] }
  const items = report.changes.map((change) => {
    const links = consumers(rows, change, options).map((row) => {
      const node = options.nodes?.includes(row.node) ? row.node : null
      const query = new URLSearchParams({ node, rule: change.rule, version: change.after })
      const href = node && options.slug ? '/project/' + encodeURIComponent(options.slug) + '/?' + query : null
      return {
        service: row.service,
        owner: row.owner,
        source: row.source,
        kind: row.kind,
        kb_ref: row.kb_ref,
        node,
        href,
        adr: row.adr,
        verification: verification(change, row, options.results ?? []),
      }
    })
    return { change, links }
  })
  return { status: 'compared', items }
}

export function verification(change, row, results) {
  if (!row.version || !row.environment || !change.after || !change.api || !row.service) return 'unknown'
  const records = results.filter(
    (r) =>
      r?.api === change.api &&
      r.service === row.service &&
      r.environment === row.environment &&
      r.providerVersion === change.after &&
      r.consumerVersion === row.version,
  )
  if (records.length !== 1) return 'unknown'
  const [record] = records
  if (record.schema === 'pact-result/v1' && typeof record.success === 'boolean')
    return record.success ? 'passed' : 'failed'
  if (record.schema === 'buf-result/v1' && record.complete === true && Array.isArray(record.breaking)) {
    return record.breaking.length ? 'schema-incompatible' : 'schema-compatible'
  }
  return 'unknown'
}

export function dependencySuggestions(report, known = []) {
  if (!Array.isArray(report.modules)) throw new Error('Expected dependency-cruiser JSON')
  const edges = new Map()
  for (const m of report.modules) {
    if (!/\.[cm]?[jt]sx?$/.test(m.source)) continue
    for (const dep of m.dependencies ?? []) {
      if (!dep.resolved || dep.couldNotResolve || dep.coreModule || dep.resolved.includes('node_modules/'))
        continue
      const key = JSON.stringify([m.source, dep.resolved])
      edges.set(key, {
        from: m.source,
        to: dep.resolved,
        source: 'dependency-cruiser',
        status: 'needs-owner-confirmation',
      })
    }
  }
  const matched = known.filter((e) => edges.has(JSON.stringify([e.from, e.to]))).length
  return {
    suggestions: [...edges.values()],
    matched,
    total: known.length,
    coverage: known.length ? matched / known.length : null,
  }
}
