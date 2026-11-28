import { mkdirSync } from 'fs'
import { join, resolve } from 'path'
import { randomBytes } from 'crypto'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient as SqliteClient, Prisma } from './generated/sqlite/client.js'
import { PrismaClient as PostgresClient } from './generated/postgres/client.js'
import { migrate } from './migrations/index.js'

export const DATA_DIR = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : join(process.cwd(), 'data')
export const ASSETS_DIR = join(DATA_DIR, 'assets')
mkdirSync(ASSETS_DIR, { recursive: true })

// ── Which database ───────────────────────────────────────────────────────────
//
//   DATABASE_URL unset            SQLite at $DATA_DIR/folio.db (the default)
//   DATABASE_URL=file:/path.db    SQLite at that path
//   DATABASE_URL=postgres://…     PostgreSQL

export type Dialect = 'sqlite' | 'postgres'

const url = process.env.DATABASE_URL?.trim() || `file:${join(DATA_DIR, 'folio.db')}`
export const dialect: Dialect = /^postgres(ql)?:\/\//i.test(url) ? 'postgres' : 'sqlite'
if (dialect === 'sqlite' && !url.startsWith('file:')) {
  throw new Error('DATABASE_URL must start with postgres://, postgresql:// or file: (for SQLite)')
}

/**
 * The Prisma client. Both generated clients come from the same schema and expose the
 * same API; the SQLite client's types are used throughout so the code is checked once.
 */
export const db: SqliteClient = dialect === 'postgres'
  ? new PostgresClient({ adapter: new PrismaPg({ connectionString: url }) }) as unknown as SqliteClient
  : new SqliteClient({ adapter: new PrismaBetterSqlite3({ url, timeout: 5000 }) })

export type Tx = Prisma.TransactionClient
export { Prisma }

/** A description of the database for the startup log, without credentials. */
export function describeDatabase(): string {
  if (dialect === 'sqlite') return `SQLite (${url.slice('file:'.length)})`
  try { const u = new URL(url); return `PostgreSQL (${u.host}${u.pathname})` } catch { return 'PostgreSQL' }
}

/** Prepare the connection and bring the schema up to date. Call once, before serving requests. */
export async function initDatabase(): Promise<void> {
  if (dialect === 'sqlite') {
    // Per-connection settings; the SQLite adapter holds a single connection.
    await db.$queryRawUnsafe('PRAGMA journal_mode = WAL')
    await db.$executeRawUnsafe('PRAGMA synchronous = NORMAL')
    await db.$executeRawUnsafe('PRAGMA foreign_keys = ON') // deletes cascade (documents → state, versions, …)
  }
  await migrate(db, dialect)
}

// ── Timestamps ───────────────────────────────────────────────────────────────
// Stored as BigInt milliseconds; handled as plain numbers everywhere else.

export const now = (): bigint => BigInt(Date.now())
export const ms = (v: bigint | number): number => Number(v)
export const msOrNull = (v: bigint | number | null | undefined): number | null => (v == null ? null : Number(v))

/** True for a unique-constraint violation (e.g. two sign-ups racing for one email). */
export const isUniqueViolation = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'

/** 128-bit URL-safe random identifier (22 chars). Unguessable, so safe to use in share links. */
export const newId = (): string => randomBytes(16).toString('base64url')
export const ID_RE = /^[A-Za-z0-9_-]{22}$/
