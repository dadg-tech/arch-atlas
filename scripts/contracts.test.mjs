import {test,expect} from 'bun:test'
import {consumers} from './contracts.mjs'
const row = {api:'a',method:'GET',path:'/users',owner:'team',kb_ref:'kb://contract/a',service:'web',source:'spec.json',kind:'manual'}
test('consumer scope includes API identity and source',()=>{
  expect(consumers([row,{...row,api:'b'}],row)).toEqual([row])
  expect(()=>consumers([{...row,source:''}])).toThrow()
  expect(consumers([row],null,{publicOnly:true})).toEqual([])
})

import {impact} from './contracts.mjs'
test('public impact excludes private consumers and only links existing nodes',()=>{
  const report={schema:'contracts/v1',status:'compared',changes:[{...row,after:'2',rule:'response-field'}]}
  const rows=[{...row,visibility:'public',node:'app'},{...row,service:'secret'}]
  const output=impact(report,rows,{publicOnly:true,slug:'demo',nodes:['app']})
  expect(output.items[0].links[0].href).toContain('/project/demo/?node=app')
  expect(JSON.stringify(output)).not.toContain('secret')
  expect(impact(report,rows).items[0].links[0].href).toBeNull()
})
