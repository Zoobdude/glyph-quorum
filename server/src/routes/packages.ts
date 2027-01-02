import { Router } from 'express'
import { h, HttpError, rateLimit } from '../security.js'
import { latestVersions } from '../packages.js'
import { byUser } from './common.js'

/** Typst Universe packages. */
export const packages = Router()
const router = packages

/** The newest versions of `names` (separated by commas). Those not known are left out. */
router.get('/packages/latest', rateLimit('packages', 60, 60_000, byUser), h(async (req, res) => {
  const names = typeof req.query.names === 'string' ? req.query.names.split(',') : []
  if (!names.length || names.length > 100 || !names.every(n => /^[\w-]{1,100}$/.test(n))) throw new HttpError(400, 'names required')
  res.json({ latest: await latestVersions(names) })
}))
