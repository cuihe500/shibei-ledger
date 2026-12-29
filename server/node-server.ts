/** 自部署 Node.js 生产入口：同时提供静态 PWA 资源（dist/）与 /api/* 路由。 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import apiHandler from './router.ts'
import { closeDb } from './_lib/db.ts'
import type { ApiRequest, ApiResponse } from './_lib/http.ts'

const PORT = Number.parseInt(process.env.PORT ?? '8080', 10) || 8080
const HOST = process.env.HOST ?? '0.0.0.0'
const DIST_DIR = path.resolve(process.env.DIST_DIR ?? path.join(process.cwd(), 'dist'))
const MAX_BODY_BYTES = 2 * 1024 * 1024

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const key = part.slice(0, eq).trim()
    if (!key) continue
    const raw = part.slice(eq + 1).trim()
    try {
      cookies[key] = decodeURIComponent(raw)
    } catch {
      cookies[key] = raw
    }
  }
  return cookies
}

class PayloadTooLargeError extends Error {}

function readRawBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new PayloadTooLargeError('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined
  const raw = await readRawBody(req)
  if (raw.length === 0) return undefined
  const text = raw.toString('utf8')
  const type = String(req.headers['content-type'] ?? '')
  if (type.includes('application/json')) {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text))
  }
  return text
}

function cacheControlFor(relPath: string): string {
  if (relPath.startsWith('assets/')) return 'public, max-age=31536000, immutable'
  if (
    relPath === 'index.html' ||
    relPath === 'sw.js' ||
    relPath === 'registerSW.js' ||
    relPath === 'manifest.webmanifest' ||
    relPath.startsWith('workbox-')
  ) {
    return 'no-cache'
  }
  return 'public, max-age=3600'
}

function serveFile(req: http.IncomingMessage, res: http.ServerResponse, filePath: string, relPath: string): void {
  const stat = fs.statSync(filePath)
  const ext = path.extname(filePath).toLowerCase()
  res.statusCode = 200
  res.setHeader('content-type', MIME_TYPES[ext] ?? 'application/octet-stream')
  res.setHeader('content-length', stat.size)
  res.setHeader('cache-control', cacheControlFor(relPath))
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin')
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  const stream = fs.createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 500
    res.end()
  })
  stream.pipe(res)
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.end('Method Not Allowed')
    return
  }

  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    res.statusCode = 400
    res.end('Bad Request')
    return
  }

  const trimmed = decoded.replace(/^\/+/, '')
  const candidateRel = trimmed === '' ? 'index.html' : trimmed
  const resolved = path.resolve(DIST_DIR, candidateRel)

  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) {
    res.statusCode = 403
    res.end('Forbidden')
    return
  }

  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    const actualRel = path.relative(DIST_DIR, resolved).split(path.sep).join('/')
    // 禁止暴露隐藏文件
    if (actualRel.split('/').some((seg) => seg.startsWith('.'))) {
      res.statusCode = 404
      res.end('Not Found')
      return
    }
    serveFile(req, res, resolved, actualRel)
    return
  }

  // SPA 回退仅用于无扩展名的前端路由
  if (path.extname(candidateRel) === '') {
    const indexPath = path.join(DIST_DIR, 'index.html')
    if (fs.existsSync(indexPath)) {
      serveFile(req, res, indexPath, 'index.html')
      return
    }
  }

  res.statusCode = 404
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.end('Not Found')
}

const server = http.createServer((req, res) => {
  const pathname = (req.url ?? '/').split('?')[0] ?? '/'
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    void (async () => {
      try {
        const augmented = req as ApiRequest
        augmented.cookies = parseCookies(req.headers.cookie)
        augmented.body = await readBody(req)
        await apiHandler(augmented, res as ApiResponse)
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          if (!res.headersSent) {
            res.statusCode = 413
            res.setHeader('content-type', 'application/json; charset=utf-8')
          }
          if (!res.writableEnded) res.end(JSON.stringify({ error: '请求体过大', code: 'payload_too_large' }))
          return
        }
        console.error('[server] API 处理异常:', err)
        if (!res.headersSent) {
          res.statusCode = 500
          res.setHeader('content-type', 'application/json; charset=utf-8')
        }
        if (!res.writableEnded) res.end(JSON.stringify({ error: '服务内部错误', code: 'internal_error' }))
      }
    })()
    return
  }

  serveStatic(req, res, pathname)
})

server.listen(PORT, HOST, () => {
  console.log(JSON.stringify({ event: 'started', host: HOST, port: PORT, dist: DIST_DIR, node: process.version }))
})

async function shutdown(signal: string): Promise<void> {
  console.log(JSON.stringify({ event: 'shutdown', signal }))
  server.close(async () => {
    await closeDb().catch(() => {})
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
