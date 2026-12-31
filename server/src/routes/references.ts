import { Router, type Request } from 'express'
import { h, HttpError, rateLimit } from '../security.js'
import { ID_RE } from '../db.js'
import { parseBibtex, KEY_RE, FIELD_RE, TYPE_RE, type BibEntry } from '../bibtex.js'
import {
  listReferences, createReference, updateReference, deleteReference, importReferences, exportBibtex,
  referenceCount, keyTaken, MAX_REFS,
} from '../references.js'
import { fetchPage, parseLink } from '../fetchPage.js'
import { parseDate, readPage } from '../pageReference.js'
import { me, byUser } from './common.js'

/** Each user's personal reference library, cited from any document without uploading a .bib file. */
export const references = Router()

/** Typst rejects the whole bibliography over one date it cannot read, so dates are put in its format here. */
function isoDate(v: string): string {
  if (/^\d{4}(-\d{2}(-\d{2})?)?[~?%]?(\/|$)/.test(v)) return v
  const date = parseDate(v)
  // A bare year out of something longer means the rest was ambiguous (03/04/2021) or not understood.
  if (!date || date.length === 4) throw new HttpError(400, 'Write dates like 2021-03-15, 2021-03 or 2021')
  return date
}

/** Validate a reference submitted from the editing form. */
function entry(body: unknown): BibEntry {
  const { key, type, fields } = (body ?? {}) as { key?: unknown; type?: unknown; fields?: unknown }
  if (typeof key !== 'string' || !KEY_RE.test(key)) throw new HttpError(400, 'Citation key may only contain letters, numbers, _ - and :')
  if (typeof type !== 'string' || !TYPE_RE.test(type)) throw new HttpError(400, 'Choose an entry type')
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new HttpError(400, 'fields required')
  const clean: Record<string, string> = {}
  for (const [name, value] of Object.entries(fields as Record<string, unknown>).slice(0, 60)) {
    if (!FIELD_RE.test(name) || typeof value !== 'string') continue
    const v = value.replace(/\s+/g, ' ').trim().slice(0, 20_000)
    if (v) clean[name] = name === 'date' || name === 'urldate' ? isoDate(v) : v
  }
  if (Object.keys(clean).length === 0) throw new HttpError(400, 'Fill in at least one field')
  return { key, type, fields: clean }
}

const refId = (req: Request): string => {
  if (!ID_RE.test(String(req.params.refId))) throw new HttpError(404, 'Reference not found')
  return String(req.params.refId)
}

references.get('/refs', h(async (req, res) => {
  res.json({ refs: await listReferences(me(req).id) })
}))

references.post('/refs', h(async (req, res) => {
  const e = entry(req.body)
  if (await referenceCount(me(req).id) >= MAX_REFS) throw new HttpError(400, `A library can hold at most ${MAX_REFS} references`)
  if (await keyTaken(me(req).id, e.key)) throw new HttpError(409, `You already have a reference with the key “${e.key}”`)
  res.status(201).json({ ref: await createReference(me(req).id, e) })
}))

references.put('/refs/:refId', h(async (req, res) => {
  const e = entry(req.body)
  if (await keyTaken(me(req).id, e.key, refId(req))) throw new HttpError(409, `You already have a reference with the key “${e.key}”`)
  const ref = await updateReference(me(req).id, refId(req), e)
  if (!ref) throw new HttpError(404, 'Reference not found')
  res.json({ ref })
}))

references.delete('/refs/:refId', h(async (req, res) => {
  if (!await deleteReference(me(req).id, refId(req))) throw new HttpError(404, 'Reference not found')
  res.json({ ok: true })
}))

/** Import BibTeX (pasted or from a .bib file). */
references.post('/refs/import', rateLimit('refs-import', 30, 3600_000, byUser), h(async (req, res) => {
  const { bibtex, replace } = req.body as { bibtex?: unknown; replace?: unknown }
  if (typeof bibtex !== 'string' || !bibtex.trim()) throw new HttpError(400, 'Nothing to import')
  const { entries, skipped } = parseBibtex(bibtex)
  if (entries.length === 0) throw new HttpError(400, 'No BibTeX entries were found in that text')
  const result = await importReferences(me(req).id, entries, replace === true)
  res.json({ ...result, unreadable: skipped })
}))

references.get('/refs/export', h(async (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="references.bib"')
  res.type('text/plain; charset=utf-8').send(await exportBibtex(me(req).id))
}))

// ── Lookup by link or DOI ─────────────────────────────────────────────────────

const DOI_RE = /^10\.\d{4,9}\/[^\s"<>]{1,200}$/
const DOI_SOURCES = [
  (doi: string) => `https://api.crossref.org/works/${encodeURIComponent(doi)}/transform/application/x-bibtex`,
  (doi: string) => `https://api.datacite.org/dois/application/x-bibtex/${encodeURIComponent(doi)}`,
]

/** The registries' record for a DOI. */
async function lookupDoi(doi: string): Promise<{ entry: BibEntry | null; reachable: boolean }> {
  let reachable = false
  for (const url of DOI_SOURCES) {
    try {
      const r = await fetch(url(doi), { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/x-bibtex' } })
      reachable = true
      if (!r.ok) continue
      const text = (await r.text()).slice(0, 200_000)
      const found = parseBibtex(text).entries[0]
      if (found) return { entry: { ...found, fields: { ...found.fields, doi: found.fields.doi ?? doi } }, reachable }
    } catch { /* try the next registry */ }
  }
  return { entry: null, reachable }
}

/** The DOI in a publisher's link, e.g. https://www.tandfonline.com/doi/full/10.1080/12345 */
function doiInLink(link: URL): string | null {
  let path: string
  try { path = decodeURIComponent(link.pathname) } catch { return null }
  const doi = /\/(10\.\d{4,9}\/.+)$/.exec(path)?.[1].replace(/\/(full|abstract|pdf|epdf|html|meta|references|summary)?\/?$/i, '').replace(/\.pdf$/i, '')
  return doi && DOI_RE.test(doi) ? doi : null
}

/**
 * Bibliographic data for a DOI or a web page. Nothing is saved — the client shows it in the form for
 * review, along with `notes` on anything the page did not say.
 */
references.post('/refs/lookup', rateLimit('refs-lookup', 40, 60_000, byUser), h(async (req, res) => {
  const query = String(req.body.query ?? '').trim()
  const doi = query.replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '')
  if (DOI_RE.test(doi)) {
    const { entry, reachable } = await lookupDoi(doi)
    if (!entry) throw new HttpError(reachable ? 404 : 502, reachable ? 'No record was found for that DOI' : 'Could not reach the DOI lookup services from this server')
    res.json({ entry, notes: [] })
    return
  }
  const link = parseLink(query)
  if (!link) throw new HttpError(400, 'Enter a web address or a DOI (for example 10.1000/xyz123)')

  // Publishers often turn away automated visitors, and the registries have better data anyway.
  const linked = doiInLink(link)
  const known = linked ? (await lookupDoi(linked)).entry : null
  if (known) { res.json({ entry: known, notes: [] }); return }

  const page = await fetchPage(link)
  const found = readPage(page.html, page.url)
  const registered = found.doi && found.doi !== linked && DOI_RE.test(found.doi) ? (await lookupDoi(found.doi)).entry : null
  res.json(registered ? { entry: registered, notes: [] } : { entry: { key: '', type: found.type, fields: found.fields }, notes: found.notes })
}))
