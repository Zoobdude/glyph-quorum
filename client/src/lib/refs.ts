import type { Reference } from './api'

/** Entry types offered in the form, with the fields usually filled in for each. */
export const ENTRY_TYPES: { id: string; label: string; fields: string[] }[] = [
  { id: 'article', label: 'Journal article', fields: ['title', 'author', 'journal', 'year', 'volume', 'number', 'pages', 'doi'] },
  { id: 'book', label: 'Book', fields: ['title', 'author', 'publisher', 'year', 'edition', 'address', 'isbn'] },
  { id: 'incollection', label: 'Book chapter', fields: ['title', 'author', 'booktitle', 'editor', 'publisher', 'year', 'pages'] },
  { id: 'inproceedings', label: 'Conference paper', fields: ['title', 'author', 'booktitle', 'year', 'pages', 'publisher', 'doi'] },
  { id: 'techreport', label: 'Report', fields: ['title', 'author', 'institution', 'year', 'number', 'url'] },
  { id: 'phdthesis', label: 'Thesis', fields: ['title', 'author', 'school', 'year', 'url'] },
  { id: 'online', label: 'Web page', fields: ['title', 'author', 'url', 'date', 'urldate', 'organization'] },
  { id: 'misc', label: 'Other', fields: ['title', 'author', 'howpublished', 'year', 'url', 'note'] },
]

export const FIELD_LABELS: Record<string, string> = {
  title: 'Title', author: 'Authors', journal: 'Journal', year: 'Year', date: 'Date published', volume: 'Volume', number: 'Issue / number', pages: 'Pages',
  doi: 'DOI', publisher: 'Publisher', edition: 'Edition', address: 'Place', isbn: 'ISBN', booktitle: 'Book / proceedings title',
  editor: 'Editors', institution: 'Institution', school: 'University', url: 'URL', urldate: 'Date accessed', organization: 'Organisation',
  howpublished: 'How published', note: 'Note',
}

export const typeLabel = (type: string) => ENTRY_TYPES.find(t => t.id === type)?.label ?? type
export const fieldsFor = (type: string) => (ENTRY_TYPES.find(t => t.id === type) ?? ENTRY_TYPES[ENTRY_TYPES.length - 1]).fields

/** BibTeX value → readable text: drop protective braces and the commonest TeX escapes. */
export const plain = (v: string | undefined): string =>
  (v ?? '').replace(/\\([&%$#_])/g, '$1').replace(/--/g, '–').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()

const year = (r: Pick<Reference, 'fields'>) => /\d{4}/.exec(r.fields.year || r.fields.date || '')?.[0] ?? ''

/** Split a BibTeX name list. An organisation is written in braces, which keep its name whole. */
function surnames(value: string): string[] {
  const list: string[] = []
  let depth = 0, start = 0
  for (let i = 0; i <= value.length; i++) {
    if (value[i] === '{') depth++
    else if (value[i] === '}') depth--
    const and = depth <= 0 ? /^\s+and\s+/i.exec(value.slice(i, i + 40)) : null
    if (!and && i < value.length) continue
    const raw = value.slice(start, i).trim()
    const name = plain(raw)
    if (name) list.push(/^\{.*\}$/.test(raw) ? name : (name.includes(',') ? name.split(',')[0] : name.split(' ').slice(-1)[0]).trim())
    if (and) { start = i + and[0].length; i = start - 1 }
  }
  return list
}

/** "Smith", "Smith & Doe", "Smith et al." from a BibTeX author list. */
export function authorsShort(r: Pick<Reference, 'fields'>): string {
  const names = surnames(r.fields.author || r.fields.editor || '')
  if (names.length === 0) return ''
  return names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} & ${names[1]}` : `${names[0]} et al.`
}

export const yearOf = year

/** Suggest a key like Smith2020 from the author and year. */
export function suggestKey(fields: Record<string, string>): string {
  const words = (surnames(fields.author || fields.editor || '')[0] ?? '').normalize('NFKD').replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean)
  if (words.length > 1 && /^the$/i.test(words[0])) words.shift()
  // Organisations can have very long names: a few words are enough to recognise them.
  let base = ''
  for (const w of words) { if (base && base.length + w.length > 24) break; base += w }
  return base ? `${base.slice(0, 40)}${year({ fields })}` : ''
}

/** The key itself, or with a, b, c… added when the library already uses it. */
export function uniqueKey(key: string, library: Reference[]): string {
  const taken = new Set(library.map(r => r.key))
  if (!key || !taken.has(key)) return key
  for (let n = 0; n < 26; n++) { const k = key + String.fromCharCode(97 + n); if (!taken.has(k)) return k }
  for (let n = 2; ; n++) if (!taken.has(`${key}_${n}`)) return `${key}_${n}`
}

export const matches = (r: Reference, q: string): boolean =>
  !q || `${r.key} ${plain(r.fields.title)} ${plain(r.fields.author)} ${yearOf(r)} ${plain(r.fields.journal ?? r.fields.booktitle ?? r.fields.organization)} ${r.fields.url ?? ''} ${r.fields.doi ?? ''}`.toLowerCase().includes(q)

// ── Links and DOIs ───────────────────────────────────────────────────────────

const doiOf = (text: string): string =>
  /^10\.\d{4,9}\/\S+$/.exec(text.trim().replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, ''))?.[0].toLowerCase() ?? ''

/** Is this text a web address or a DOI, rather than words to search for? */
export const isLinkOrDoi = (text: string): boolean =>
  !!doiOf(text) || /^(https?:\/\/[^\s/]+\.[^\s]+|www\.[^\s/]+\.[^\s]+)$/i.test(text.trim())

/** Parameters that say how a visitor arrived rather than which page it is. */
const TRACKING = /^(utm_.*|srsltid|gclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|_ga|_gl|ref_src|igshid)$/i

/** A form of the address in which two links to the same page are equal. */
function pageOf(link: string): string {
  try {
    const url = new URL(/^https?:/i.test(link.trim()) ? link.trim() : `https://${link.trim()}`)
    const params = [...url.searchParams].filter(([k]) => !TRACKING.test(k)).map(([k, v]) => `${k}=${v}`).sort().join('&')
    return `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}?${params}`
  } catch { return '' }
}

/** The reference already kept for a link or DOI, if any. */
export function findByLink(library: Reference[], link: string | undefined): Reference | undefined {
  if (!link?.trim()) return undefined
  const doi = doiOf(link)
  if (doi) return library.find(r => doiOf(r.fields.doi ?? '') === doi || doiOf(r.fields.url ?? '') === doi)
  const page = pageOf(link)
  return page ? library.find(r => !!r.fields.url && pageOf(r.fields.url) === page) : undefined
}

/** Today as the user sees it, for "date accessed". */
export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ── Keeping open views of the library up to date ─────────────────────────────

const LIBRARY_EVENT = 'folio:library'
export const libraryChanged = (): void => { window.dispatchEvent(new Event(LIBRARY_EVENT)) }
export function onLibraryChanged(fn: () => void): () => void {
  window.addEventListener(LIBRARY_EVENT, fn)
  return () => window.removeEventListener(LIBRARY_EVENT, fn)
}
