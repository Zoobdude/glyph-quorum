import { db } from './db.js'

export type RegistrationMode = 'open' | 'invite' | 'closed'
export const REGISTRATION_MODES: RegistrationMode[] = ['open', 'invite', 'closed']

export interface ServerSettings {
  serverName: string
  registration: RegistrationMode
}

const DEFAULTS: ServerSettings = {
  serverName: 'Folio',
  // ALLOW_REGISTRATION=false (the previous on/off switch) still works as the initial default.
  registration: process.env.ALLOW_REGISTRATION === 'false' ? 'invite' : 'open',
}

const selectAll = db.prepare('SELECT key, value FROM settings')
const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')

let cache: ServerSettings | null = null

export function getSettings(): ServerSettings {
  if (cache) return cache
  const stored = Object.fromEntries((selectAll.all() as { key: string; value: string }[]).map(r => [r.key, r.value]))
  cache = {
    serverName: stored.serverName ?? DEFAULTS.serverName,
    registration: REGISTRATION_MODES.includes(stored.registration as RegistrationMode) ? stored.registration as RegistrationMode : DEFAULTS.registration,
  }
  return cache
}

export function saveSettings(patch: Partial<ServerSettings>): ServerSettings {
  db.transaction(() => {
    for (const [key, value] of Object.entries(patch)) if (value !== undefined) upsert.run(key, String(value))
  })()
  cache = null
  return getSettings()
}

// ── First-run setup ──────────────────────────────────────────────────────────

const countUsers = db.prepare('SELECT COUNT(*) AS n FROM users')
export const setupRequired = (): boolean => (countUsers.get() as { n: number }).n === 0
