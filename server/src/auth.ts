import { scrypt, randomBytes, timingSafeEqual, createHash } from 'crypto'
import type { IncomingMessage } from 'http'
import type { Request, Response, NextFunction } from 'express'
import { db, newId, now, ms, isUniqueViolation, type Tx } from './db.js'
import { HttpError } from './security.js'

export interface User {
  id: string
  email: string
  name: string
  color: string
  role: 'admin' | 'user'
  spellLanguage: string
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: User
    sessionHash?: string
  }
}

export const USER_COLORS = ['#2563eb', '#16a34a', '#dc2626', '#ea580c', '#7c3aed', '#0891b2', '#be185d', '#4d7c0f']
/** Each has a dictionary in the client's public/dict. */
export const SPELL_LANGUAGES = ['en-GB', 'en-US', 'en-AU', 'en-CA']

// ── Password hashing (scrypt, per-password random salt) ──────────────────────

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }
const KEY_LEN = 32

function scryptAsync(password: string, salt: Buffer, opts = SCRYPT): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, KEY_LEN, opts, (err, key) => (err ? reject(err) : resolve(key))))
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scryptAsync(password, salt)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt') return false
  const expected = Buffer.from(hash, 'base64')
  const key = await scryptAsync(password, Buffer.from(salt, 'base64'), { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem })
  return key.length === expected.length && timingSafeEqual(key, expected)
}

/** Burn the same CPU as a real check so unknown emails are not distinguishable by timing. */
let dummyHash: Promise<string> | null = null
export async function fakeVerify(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomBytes(8).toString('hex'))
  await verifyPassword(password, await dummyHash)
}

// ── Sessions (opaque random token in an HttpOnly cookie; only its hash is stored) ──

export const SESSION_COOKIE = 'folio_session'
const SESSION_TTL = 30 * 24 * 3600 * 1000

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

async function purgeSessions() {
  try { await db.session.deleteMany({ where: { expiresAt: { lt: now() } } }) }
  catch (e) { console.warn('[folio] could not purge expired sessions:', e) }
}
setInterval(purgeSessions, 3600_000).unref()

function setCookie(req: Request, res: Response, token: string, maxAgeMs: number) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    path: '/',
    maxAge: maxAgeMs,
  })
}

export async function startSession(req: Request, res: Response, userId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  const at = Date.now()
  await db.$transaction([
    db.session.create({ data: { tokenHash: sha256(token), userId, createdAt: BigInt(at), expiresAt: BigInt(at + SESSION_TTL) } }),
    db.user.update({ where: { id: userId }, data: { lastLoginAt: BigInt(at) } }),
  ])
  setCookie(req, res, token, SESSION_TTL)
}

export async function endSession(req: Request, res: Response): Promise<void> {
  if (req.user && req.sessionHash) {
    await db.session.deleteMany({ where: { tokenHash: req.sessionHash } })
    closeSockets(req.user.id, hash => hash === req.sessionHash)
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' })
}

/** After a password change: only the session that made it stays signed in. Whoever knew the old password may have made access tokens too. */
export async function endOtherSessions(userId: string, keepHash: string): Promise<void> {
  await db.session.deleteMany({ where: { userId, tokenHash: { not: keepHash } } })
  await db.accessToken.deleteMany({ where: { userId } })
  closeSockets(userId, hash => hash !== keepHash)
}

// ── Live connections per user ────────────────────────────────────────────────

/** By user, each socket with the hash of the session that opened it. */
const sockets = new Map<string, Map<{ close(code?: number, reason?: string): void }, string>>()

/** Remember a user's open WebSocket so it can be cut off when they sign out or their account changes. */
export function trackSocket(userId: string, sessionHash: string, ws: { close(code?: number, reason?: string): void; once(event: 'close', cb: () => void): unknown }): void {
  let open = sockets.get(userId)
  if (!open) sockets.set(userId, (open = new Map()))
  open.set(ws, sessionHash)
  ws.once('close', () => { open!.delete(ws); if (open!.size === 0 && sockets.get(userId) === open) sockets.delete(userId) })
}

function closeSockets(userId: string, which: (sessionHash: string) => boolean = () => true): void {
  for (const [ws, hash] of sockets.get(userId) ?? []) if (which(hash)) ws.close(4401, 'Signed out')
}

/** Sign a user out everywhere: delete every session and access token, and close every live editing connection. */
export async function signOutEverywhere(userId: string): Promise<void> {
  await db.session.deleteMany({ where: { userId } })
  await db.accessToken.deleteMany({ where: { userId } })
  closeSockets(userId)
}

export const liveUserCount = (): number => sockets.size

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}

interface SessionLookup { user: User; hash: string; expiresAt: number; token: string }

const USER_FIELDS = { id: true, email: true, name: true, color: true, role: true, spellLanguage: true } as const
const toUser = (u: { id: string; email: string; name: string; color: string; role: string; spellLanguage: string }): User =>
  ({ id: u.id, email: u.email, name: u.name, color: u.color, role: u.role as User['role'], spellLanguage: u.spellLanguage })

async function lookupSession(cookieHeader: string | undefined): Promise<SessionLookup | null> {
  const token = readCookie(cookieHeader, SESSION_COOKIE)
  if (!token || token.length > 100) return null
  const hash = sha256(token)
  const row = await db.session.findUnique({ where: { tokenHash: hash }, select: { expiresAt: true, user: { select: { ...USER_FIELDS, disabledAt: true } } } })
  if (!row || row.user.disabledAt !== null || ms(row.expiresAt) < Date.now()) return null
  return { user: toUser(row.user), hash, expiresAt: ms(row.expiresAt), token }
}

/** Resolve the signed-in user and session for a raw HTTP request (used for WebSocket upgrades). */
export const sessionFromRequest = (req: IncomingMessage): Promise<{ user: User; hash: string } | null> => lookupSession(req.headers.cookie)

/** Express middleware: attaches req.user when a valid session cookie is present. */
export function authenticate(req: Request, res: Response, next: NextFunction): void {
  lookupSession(req.headers.cookie).then(async session => {
    if (session) {
      req.user = session.user
      req.sessionHash = session.hash
      // Sliding expiry: renew once less than half the lifetime remains.
      if (session.expiresAt - Date.now() < SESSION_TTL / 2) {
        await db.session.updateMany({ where: { tokenHash: session.hash }, data: { expiresAt: BigInt(Date.now() + SESSION_TTL) } })
        setCookie(req, res, session.token, SESSION_TTL)
      }
    }
    next()
  }, next)
}

export function requireUser(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) { res.status(401).json({ error: 'Sign in required' }); return }
  next()
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) { res.status(401).json({ error: 'Sign in required' }); return }
  if (req.user.role !== 'admin') { res.status(403).json({ error: 'Administrators only' }); return }
  next()
}

// ── Users ────────────────────────────────────────────────────────────────────

export const userCount = (): Promise<number> => db.user.count()

export type UserWithSecret = User & { passwordHash: string; disabledAt: number | null }

/** Emails are stored in lower case; look them up the same way. */
export async function findUserByEmail(email: string): Promise<UserWithSecret | undefined> {
  const u = await db.user.findUnique({ where: { email: email.toLowerCase() }, select: { ...USER_FIELDS, passwordHash: true, disabledAt: true } })
  return u ? { ...toUser(u), passwordHash: u.passwordHash, disabledAt: u.disabledAt === null ? null : ms(u.disabledAt) } : undefined
}

/**
 * Create an account. `guard` runs inside the same transaction as the insert, so a
 * precondition (e.g. "no accounts exist yet") cannot be raced by a concurrent request.
 */
export async function createUser(email: string, name: string, password: string, role: User['role'] = 'user', guard?: (tx: Tx) => Promise<void>): Promise<User> {
  const user: User = { id: newId(), email: email.toLowerCase(), name, role, color: USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)], spellLanguage: SPELL_LANGUAGES[0] }
  const passwordHash = await hashPassword(password)
  try {
    await db.$transaction(async tx => {
      await guard?.(tx)
      await tx.user.create({ data: { ...user, passwordHash, createdAt: now() } })
    }, { isolationLevel: 'Serializable' })
  } catch (e) {
    if (isUniqueViolation(e)) throw new HttpError(409, 'An account with that email already exists')
    throw e
  }
  return user
}

export async function saveProfile(user: User): Promise<void> {
  await db.user.update({ where: { id: user.id }, data: { name: user.name, color: user.color, spellLanguage: user.spellLanguage } })
}

export async function checkUserPassword(userId: string, password: string): Promise<boolean> {
  const row = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } })
  return !!row && verifyPassword(password, row.passwordHash)
}

export async function changePassword(userId: string, password: string): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(password) } })
}

// ── Personal access tokens (for the MCP server; only the hash is stored) ──────

export const TOKEN_PREFIX = 'folio_'
export const MAX_TOKENS = 20

export interface AccessTokenInfo { id: string; name: string; createdAt: number; lastUsedAt: number | null }
const TOKEN_FIELDS = { id: true, name: true, createdAt: true, lastUsedAt: true } as const
const toTokenInfo = (t: { id: string; name: string; createdAt: bigint; lastUsedAt: bigint | null }): AccessTokenInfo =>
  ({ id: t.id, name: t.name, createdAt: ms(t.createdAt), lastUsedAt: t.lastUsedAt === null ? null : ms(t.lastUsedAt) })

export async function listTokens(userId: string): Promise<AccessTokenInfo[]> {
  const rows = await db.accessToken.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: TOKEN_FIELDS })
  return rows.map(toTokenInfo)
}

/** Create a token. The secret is returned once and cannot be recovered later. */
export async function createToken(userId: string, name: string): Promise<{ token: string; info: AccessTokenInfo }> {
  if (await db.accessToken.count({ where: { userId } }) >= MAX_TOKENS) throw new HttpError(400, `You can have at most ${MAX_TOKENS} access tokens`)
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url')
  const row = await db.accessToken.create({ data: { id: newId(), tokenHash: sha256(token), userId, name, createdAt: now() }, select: TOKEN_FIELDS })
  return { token, info: toTokenInfo(row) }
}

export async function revokeToken(userId: string, id: string): Promise<boolean> {
  return (await db.accessToken.deleteMany({ where: { id, userId } })).count > 0
}

/** Resolve the user behind a bearer token; null if it is unknown or the account is disabled. */
export async function userFromToken(token: string): Promise<{ user: User; tokenName: string } | null> {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 100) return null
  const hash = sha256(token)
  const row = await db.accessToken.findUnique({ where: { tokenHash: hash }, select: { name: true, lastUsedAt: true, user: { select: { ...USER_FIELDS, disabledAt: true } } } })
  if (!row || row.user.disabledAt !== null) return null
  // Record use at most once a minute, so busy clients do not write on every request.
  if (row.lastUsedAt === null || Date.now() - ms(row.lastUsedAt) > 60_000) {
    await db.accessToken.updateMany({ where: { tokenHash: hash }, data: { lastUsedAt: now() } })
  }
  return { user: toUser(row.user), tokenName: row.name }
}
