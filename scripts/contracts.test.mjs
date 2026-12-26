import { test, expect } from 'bun:test'
import { consumers } from './contracts.mjs'
const row = {
  api: 'a',
  method: 'GET',
  path: '/users',
  owner: 'team',
  kb_ref: 'kb://contract/a',
  service: 'web',
  source: 'spec.json',
  kind: 'manual',
}
test('consumer scope includes API identity and source', () => {
  expect(consumers([row, { ...row, api: 'b' }], row)).toEqual([row])
  expect(() => consumers([{ ...row, source: '' }])).toThrow()
  expect(consumers([row], null, { publicOnly: true })).toEqual([])
})

import { impact } from './contracts.mjs'
test('public impact excludes private consumers and only links existing nodes', () => {
  const report = {
    schema: 'contracts/v1',
    status: 'compared',
    changes: [{ ...row, after: '2', rule: 'response-field' }],
  }
  const rows = [
    { ...row, visibility: 'public', node: 'app' },
    { ...row, service: 'secret' },
  ]
  const output = impact(report, rows, { publicOnly: true, slug: 'demo', nodes: ['app'] })
  expect(output.items[0].links[0].href).toContain('/project/demo/?node=app')
  expect(JSON.stringify(output)).not.toContain('secret')
  expect(impact(report, rows).items[0].links[0].href).toBeNull()
})

import { verification } from './contracts.mjs'
test('verification belongs to the exact environment and version pair', () => {
  const change = { api: 'a', after: '2' }
  const consumer = { ...row, version: '1', environment: 'dev' }
  const result = {
    schema: 'pact-result/v1',
    api: 'a',
    environment: 'dev',
    providerVersion: '2',
    consumerVersion: '1',
    service: 'web',
    success: true,
  }
  expect(verification(change, consumer, [result])).toBe('passed')
  for (const field of ['providerVersion', 'consumerVersion', 'environment', 'schema']) {
    expect(verification(change, consumer, [{ ...result, [field]: 'other' }])).toBe('unknown')
  }
  expect(
    verification(change, consumer, [{ ...result, schema: 'buf-result/v1', complete: true, breaking: [] }]),
  ).toBe('schema-compatible')
  expect(verification(change, consumer, [{ ...result, schema: 'buf-result/v2' }])).toBe('unknown')
})

import { dependencySuggestions } from './contracts.mjs'
test('only resolved imports become suggestions', () => {
  const result = dependencySuggestions(
    {
      modules: [
        { source: 'web.ts', dependencies: [{ resolved: 'api.ts' }, { resolved: '404', couldNotResolve: true }] },
      ],
    },
    [{ from: 'web.ts', to: 'api.ts' }],
  )
  expect(result.coverage).toBe(1)
  expect(result.suggestions.map((d) => d.status)).toEqual(['needs-owner-confirmation'])
})
