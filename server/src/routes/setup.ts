import { Router } from 'express'
import { createUser, startSession } from '../auth.js'
import { h, str, HttpError, rateLimit } from '../security.js'
import { setupRequired, saveSettings, REGISTRATION_MODES, type RegistrationMode } from '../settings.js'
import { adoptLegacyRooms } from '../documents.js'
import { audit } from '../audit.js'
import { publicUser, email, password } from './common.js'

/** First-run setup. Only works while the server has no accounts. */
export const setup = Router()

const limit = rateLimit('setup', 10, 15 * 60_000)

/** Final step: create the administrator, store the server settings, and sign in. */
setup.post('/setup', limit, h(async (req, res) => {
  if (!await setupRequired()) throw new HttpError(409, 'This server is already set up')
  const addr = email(req.body.email)
  const name = str(req.body.name, 'Name', 1, 60)
  const pw = password(req.body.password)
  const serverName = str(req.body.serverName ?? 'Folio', 'Server name', 1, 40)
  const registration = req.body.registration as RegistrationMode
  if (!REGISTRATION_MODES.includes(registration)) throw new HttpError(400, 'Choose who can sign up')

  // Checked again inside the insert's transaction, so two simultaneous setups cannot both succeed.
  const admin = await createUser(addr, name, pw, 'admin', async tx => {
    if (await tx.user.count() > 0) throw new HttpError(409, 'This server is already set up')
  })
  await saveSettings({ serverName, registration })
  const adopted = await adoptLegacyRooms(admin.id)
  await audit(admin, 'server.setup', `Registration: ${registration}${adopted ? `; migrated ${adopted} legacy room(s)` : ''}`)

  await startSession(req, res, admin.id)
  res.status(201).json({ user: publicUser(admin), adopted })
}))
