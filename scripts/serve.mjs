#!/usr/bin/env bun
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SERVER_NAME = 'dadg-arch-atlas'
export const SERVER_HEADER = 'X-Atlas-Server'
const DEFAULT_PORT = 5199
const HOST = '127.0.0.1'
const slugPattern = /^[a-z0-9_-]+$/

const defaultRoot = fileURLToPath(new URL('..', import.meta.url))
const defaultDistDataDir = join(defaultRoot, 'dist-data')
const defaultDistUiDir = join(defaultRoot, 'dist-ui')

const contentTypes = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      ...extraHeaders,
    },
  })
}

function textFileResponse(text, contentType, extraHeaders = {}) {
  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      ...extraHeaders,
    },
  })
}

export function safeAssetPath(assetsDir, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || relativePath.includes('\0')) return null
  let decoded
  try {
    decoded = decodeURIComponent(relativePath)
  } catch {
    return null
  }
  if (!decoded || decoded.includes('\0')) return null
  const normalized = decoded.replace(/\\/g, '/')
  if (normalized.startsWith('/')) return null
  const base = resolve(assetsDir)
  const resolved = resolve(base, normalized)
  if (resolved === base || !resolved.startsWith(base + sep)) return null
  try {
    if (!existsSync(resolved) || !statSync(resolved).isFile()) return null
  } catch {
    return null
  }
  return resolved
}

function unbuiltHtml() {
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Arch Atlas — UI не собран</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0f1115; color: #e6e8ee; font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    main { max-width: 640px; padding: 32px; border: 1px solid #2a2f3a; border-radius: 14px; background: #161a22; }
    h1 { margin: 0 0 12px; font-size: 20px; }
    p { margin: 8px 0; color: #c3c8d4; }
    code, pre { background: #0f1115; border: 1px solid #2a2f3a; border-radius: 8px; color: #9fe3b5; }
    code { padding: 1px 6px; }
    pre { padding: 12px 14px; overflow: auto; }
  </style>
</head>
<body>
  <main>
    <h1>Arch Atlas: интерфейс ещё не собран</h1>
    <p>Сервер данных уже работает, но статической сборки <code>dist-ui/index.html</code> пока нет.</p>
    <p>Соберите атлас в каталоге <code>~/arch-atlas</code>:</p>
    <pre>cd ~/arch-atlas
bun run build</pre>
    <p>После сборки просто обновите страницу — перезапускать сервер не нужно.</p>
  </main>
</body>
</html>
`
}

export function createHandler({ distDataDir = defaultDistDataDir, distUiDir = defaultDistUiDir } = {}) {
  const assetsDir = join(distUiDir, 'assets')
  const indexFile = join(distUiDir, 'index.html')
  const projectsFile = join(distDataDir, 'projects.json')

  const readProjectsText = () => {
    try {
      if (!existsSync(projectsFile)) return null
      return readFileSync(projectsFile, 'utf8')
    } catch {
      return null
    }
  }

  const getProjectSlugs = () => {
    const text = readProjectsText()
    if (!text) return []
    try {
      const data = JSON.parse(text)
      if (!Array.isArray(data?.projects)) return []
      return data.projects.map((project) => project?.slug).filter((slug) => typeof slug === 'string')
    } catch {
      return []
    }
  }

  const serveIndex = () => {
    if (!existsSync(indexFile)) {
      return new Response(unbuiltHtml(), {
        status: 503,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Retry-After': '5',
        },
      })
    }
    try {
      return textFileResponse(readFileSync(indexFile, 'utf8'), 'text/html; charset=utf-8')
    } catch {
      return new Response(unbuiltHtml(), {
        status: 503,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          'Retry-After': '5',
        },
      })
    }
  }

  const serveAsset = (relativePath) => {
    const filePath = safeAssetPath(assetsDir, relativePath)
    if (!filePath) return jsonResponse({ error: 'asset_not_found' }, 404)
    const file = Bun.file(filePath)
    const contentType = contentTypes[extname(filePath).toLowerCase()] || file.type || 'application/octet-stream'
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    })
  }

  return async function handleRequest(request) {
    const url = new URL(request.url)
    const pathname = url.pathname
    let response

    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response = jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD' })
      } else if (pathname === '/health') {
        response = jsonResponse({ ok: true, server: SERVER_NAME, projects: getProjectSlugs() })
      } else if (pathname === '/api/projects') {
        const text = readProjectsText()
        if (text == null) {
          response = jsonResponse({
            error: 'projects_not_built',
            message: 'dist-data/projects.json is missing; run: bun scripts/build-atlas.mjs --data-only',
          }, 404)
        } else {
          response = textFileResponse(text, 'application/json; charset=utf-8')
        }
      } else if (pathname.startsWith('/api/project/')) {
        const slug = pathname.slice('/api/project/'.length)
        if (!slugPattern.test(slug)) {
          response = jsonResponse({ error: 'invalid_project_slug', slug }, 400)
        } else {
          const file = join(distDataDir, `${slug}.json`)
          if (!existsSync(file)) {
            response = jsonResponse({ error: 'project_not_found', slug }, 404)
          } else {
            response = textFileResponse(readFileSync(file, 'utf8'), 'application/json; charset=utf-8')
          }
        }
      } else if (pathname.startsWith('/assets/')) {
        response = serveAsset(pathname.slice('/assets/'.length))
      } else if (
        pathname === '/'
        || /^\/project\/[^/]+\/?$/.test(pathname)
        || /^\/project\/[^/]+\/view\/[^/]+\/?$/.test(pathname)
      ) {
        response = serveIndex()
      } else {
        response = jsonResponse({ error: 'not_found', path: pathname }, 404)
      }
    } catch (error) {
      response = jsonResponse({ error: 'internal_error', message: error?.message ?? String(error) }, 500)
    }

    const headers = new Headers(response.headers)
    headers.set(SERVER_HEADER, SERVER_NAME)
    const body = request.method === 'HEAD' ? null : response.body
    return new Response(body, { status: response.status, statusText: response.statusText, headers })
  }
}

export function startAtlasServer({
  port = Number(process.env.ARCH_ATLAS_PORT || DEFAULT_PORT),
  hostname = HOST,
  distDataDir = defaultDistDataDir,
  distUiDir = defaultDistUiDir,
} = {}) {
  const handleRequest = createHandler({ distDataDir, distUiDir })
  return Bun.serve({
    hostname,
    port,
    development: false,
    fetch: handleRequest,
    error(error) {
      return jsonResponse(
        { error: 'internal_error', message: error?.message ?? String(error) },
        500,
        { [SERVER_HEADER]: SERVER_NAME },
      )
    },
  })
}

function usage() {
  console.log(`Usage: bun scripts/serve.mjs [--port <port>]

  --port <port>   Port to listen on (or ARCH_ATLAS_PORT; default ${DEFAULT_PORT})
  -h, --help      Show this help

Listens strictly on ${HOST}. Serves pre-built dist-data/ and dist-ui/.`)
}

function parseArgs(argv) {
  let port = process.env.ARCH_ATLAS_PORT ? Number(process.env.ARCH_ATLAS_PORT) : DEFAULT_PORT
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--port') {
      const value = argv[++i]
      if (value == null) throw new Error('--port requires a value')
      port = Number(value)
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length))
    } else if (arg === '-h' || arg === '--help') {
      usage()
      process.exit(0)
    } else {
      throw new Error(`unknown option: ${arg}`)
    }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid port: ${Number.isNaN(port) ? 'not a number' : port}`)
  }
  return { port }
}

function main() {
  let port
  try {
    ;({ port } = parseArgs(process.argv.slice(2)))
  } catch (error) {
    console.error(`arch-atlas server: ${error.message}`)
    usage()
    process.exit(2)
  }

  let server
  try {
    server = startAtlasServer({ port })
  } catch (error) {
    const hint = error?.code === 'EADDRINUSE' ? ' (port is already in use)' : ''
    console.error(`arch-atlas server: failed to listen on ${HOST}:${port}${hint}: ${error?.message ?? error}`)
    process.exit(1)
  }

  const actualPort = server.port ?? port
  console.log(`arch-atlas server listening at http://${HOST}:${actualPort}/`)

  let stopping = false
  const shutdown = async () => {
    if (stopping) return
    stopping = true
    try {
      await server.stop(true)
    } catch {}
    process.exit(0)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

if (import.meta.main) {
  main()
}
