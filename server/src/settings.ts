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

let cache: ServerSettings = { ...DEFAULTS }

/** Read the stored settings into memory. Called once at startup; saveSettings keeps it current. */
export async function loadSettings(): Promise<void> {
  const stored = Object.fromEntries((await db.setting.findMany()).map(r => [r.key, r.value]))
  cache = {
    serverName: stored.serverName ?? DEFAULTS.serverName,
    registration: REGISTRATION_MODES.includes(stored.registration as RegistrationMode) ? stored.registration as RegistrationMode : DEFAULTS.registration,
  }
}

export const getSettings = (): ServerSettings => cache

export async function saveSettings(patch: Partial<ServerSettings>): Promise<ServerSettings> {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined).map(([key, v]) => [key, String(v)] as const)
  await db.$transaction(entries.map(([key, value]) => db.setting.upsert({ where: { key }, create: { key, value }, update: { value } })))
  await loadSettings()
  return cache
}

// ── First-run setup ──────────────────────────────────────────────────────────

export const setupRequired = async (): Promise<boolean> => (await db.user.count()) === 0
