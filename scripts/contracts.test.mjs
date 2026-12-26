import {test,expect} from 'bun:test'
import {consumers} from './contracts.mjs'
const row = {api:'a',method:'GET',path:'/users',owner:'team',kb_ref:'kb://contract/a',service:'web',source:'spec.json',kind:'manual'}
test('consumer scope includes API identity and source',()=>{
  expect(consumers([row,{...row,api:'b'}],row)).toEqual([row])
  expect(()=>consumers([{...row,source:''}])).toThrow()
  expect(consumers([row],null,{publicOnly:true})).toEqual([])
})
