import {readFileSync} from 'node:fs'

export function operationKey({api, method, path}) {
  if (!api || typeof api !== 'string' || !/^(get|put|delete|patch|post|options|head|trace)$/i.test(method) ||
      typeof path !== 'string' || !path.startsWith('/')) throw new Error('Invalid operation')
  return JSON.stringify([api,method.toUpperCase(),path])
}

export function consumers(rows, operation, {publicOnly=false}={}) {
  const key = operation && operationKey(operation)
  return rows.filter(row => {
    if (![row.service,row.owner,row.kb_ref,row.source].every(x=>typeof x === 'string' && x.trim()) ||
        !row.kb_ref.startsWith('kb://') || !['manual','import','test'].includes(row.kind)) throw new Error('Invalid consumer')
    return (!publicOnly || row.visibility === 'public') && (!key || operationKey(row) === key)
  })
}

if (import.meta.main) {
  const rows = JSON.parse(readFileSync(process.argv[2],'utf8'))
  console.log(JSON.stringify(consumers(rows,null,{publicOnly:process.argv.includes('--public')}),null,2))
}
