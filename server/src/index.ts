import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import { createServer, type IncomingMessage } from 'http'
import type { Duplex } from 'stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { join } from 'path'
import { existsSync } from 'fs'
import { hocuspocus } from './hocuspocus.js'
import { api } from './routes/index.js'
import { mcpRouter } from './mcp/index.js'
import { sessionFromRequest, trackSocket, type User } from './auth.js'
import { securityHeaders, requireSameOrigin, isSameOrigin, HttpError, allow } from './security.js'
import { db, initDatabase, describeDatabase } from './db.js'
import { loadSettings } from './settings.js'

const PORT = Number(process.env.PORT ?? 3000)
const CLIENT_DIST = join(__dirname, '..', '..', 'client', 'dist')

// ── Express ────────────────────────────────────────────────────────────────
const app = express()
app.disable('x-powered-by')
// Trust X-Forwarded-* only from local/private proxies (reverse proxy, tunnel, dev server) by default.
app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal')
app.use(securityHeaders)

// Express 5 leaves req.body undefined without a JSON body; the routes expect an object.
const emptyBody: RequestHandler = (req, _res, next) => { req.body ??= {}; next() }

app.use('/api', requireSameOrigin, express.json({ limit: '3mb' }), emptyBody, api)

// AI assistants connect here with a personal access token (see src/mcp/index.ts).
app.use(mcpRouter())

// ── Serve built client ─────────────────────────────────────────────────────
if (existsSync(CLIENT_DIST)) {
  // Vite emits content-hashed filenames under /assets, so those can be cached forever.
  app.use('/assets', express.static(join(CLIENT_DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }))
  app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }))
  app.get('/{*path}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile('index.html', { root: CLIENT_DIST })
  })
}

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (res.headersSent) { res.end(); return }
  if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return }
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500
  if (status === 500) console.error('[folio] request failed:', err)
  const message = status === 413 ? 'That upload is too large' : status === 500 ? 'Something went wrong' : 'Bad request'
  res.status(status).json({ error: message })
}
app.use(onError)

// ── HTTP + WebSocket server ────────────────────────────────────────────────
const httpServer = createServer(app)

// WebSocket server for Hocuspocus (Y.js collaboration)
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 })

httpServer.on('upgrade', (request, socket, head) => {
  upgrade(request, socket, head).catch(e => {
    console.error('[folio] WebSocket upgrade failed:', e)
    socket.end('HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n')
  })
})

async function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  const reject = (status: string) => { socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`) }

  if (!request.url?.startsWith('/ws')) { reject('404 Not Found'); return }
  // Browsers do not apply the same-origin policy to WebSockets, so check Origin ourselves.
  if (!isSameOrigin(request)) { reject('403 Forbidden'); return }
  const session = await sessionFromRequest(request)
  if (!session) { reject('401 Unauthorized'); return }
  const { user } = session
  if (!allow(`ws:${user.id}`, 120, 60_000)) { reject('429 Too Many Requests'); return }

  wss.handleUpgrade(request, socket as any, head, ws => {
    // Per-document permissions are checked in hocuspocus.onConnect using this context.
    trackSocket(user.id, session.hash, ws) // cut off when the session ends or the account is disabled
    serveCollab(ws, request, user)
  })
}

/** Hand a socket to Hocuspocus, which leaves the WebSocket events to its host. */
function serveCollab(ws: WebSocket, request: IncomingMessage, user: User): void {
  const url = new URL(request.url ?? '/ws', 'http://localhost')
  const connection = hocuspocus.handleConnection(ws, new Request(url), { user })

  // Ping so that proxies keep quiet connections open and dead peers are dropped.
  let alive = true
  const heartbeat = setInterval(() => {
    if (!alive) { ws.terminate(); return }
    alive = false
    ws.ping()
  }, 30_000)

  ws.on('pong', () => { alive = true; connection.touch() })
  ws.on('message', data => connection.handleMessage(data as Buffer))
  ws.on('error', e => console.warn('[folio] WebSocket error:', e.message))
  ws.on('close', (code, reason) => {
    clearInterval(heartbeat)
    connection.handleClose({ code, reason: reason.toString() })
  })
}

async function start() {
  await initDatabase()
  await loadSettings()
  httpServer.listen(PORT, () => {
    console.log(`\n  Folio server running`)
    console.log(`  ➜  HTTP  http://localhost:${PORT}`)
    console.log(`  ➜  WS    ws://localhost:${PORT}/ws`)
    console.log(`  ➜  DB    ${describeDatabase()}\n`)
  })
}
start().catch(e => {
  console.error('[folio] could not start:', e)
  process.exit(1)
})

// Flush open documents to disk before exiting.
let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  httpServer.close()
  try { await hocuspocus.destroy() } catch {}
  try { await db.$disconnect() } catch {}
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
