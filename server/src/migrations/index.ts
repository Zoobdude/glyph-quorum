import type { PrismaClient } from '../generated/sqlite/client.js'
import type { Dialect, Tx } from '../db.js'
import { init } from './0001_init.js'
import { accessTokens } from './0002_access_tokens.js'
import { draftsTemplates } from './0003_drafts_templates.js'
import { versionHistory } from './0004_version_history.js'
import { spellLanguage } from './0005_spell_language.js'
import { folders } from './0006_folders.js'

/**
 * One schema change. Each database gets its own steps, because their DDL differs.
 * A step is either SQL (one statement per string) or a function for changes that
 * depend on what the database already contains.
 */
export interface Migration {
  id: string
  sqlite: Step[]
  postgres: Step[]
}
export type Step = string | ((tx: Tx) => Promise<void>)

/** In order. Never edit a migration that has shipped; add a new one. */
const MIGRATIONS: Migration[] = [init, accessTokens, draftsTemplates, versionHistory, spellLanguage, folders]

/**
 * Apply every migration this database has not seen, each in its own transaction.
 * On PostgreSQL an advisory lock stops two starting servers from migrating at once.
 */
export async function migrate(db: PrismaClient, dialect: Dialect): Promise<void> {
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)`)
  for (const m of MIGRATIONS) {
    await db.$transaction(async tx => {
      if (dialect === 'postgres') await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(727452)')
      const done = await tx.$queryRaw<unknown[]>`SELECT 1 FROM schema_migrations WHERE id = ${m.id}`
      if (done.length) return
      for (const step of m[dialect]) {
        if (typeof step === 'string') await tx.$executeRawUnsafe(step)
        else await step(tx)
      }
      await tx.$executeRaw`INSERT INTO schema_migrations (id, applied_at) VALUES (${m.id}, ${BigInt(Date.now())})`
      console.log(`  ➜  Database migration applied: ${m.id}`)
    }, { timeout: 120_000, maxWait: 60_000 })
  }
}
