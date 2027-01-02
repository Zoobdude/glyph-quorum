import { parse, type HTMLElement } from 'node-html-parser'

/** Reads who wrote a web page, when, and what it is called, from the many places pages say so. */

export interface PageReference {
  type: string
  fields: Record<string, string>
  /** A DOI the page gives for itself: the registries know more than the page does. */
  doi?: string
  /** What the page did not say, for the user to check. */
  notes: string[]
}

type Json = Record<string, unknown>

/** Structured data often carries HTML inside its text ("Cards &amp; readers"). */
const unHtml = (v: string): string => (/&(#\d+|#x[\da-f]+|[a-z]\w*);|<\/?[a-z][^<>]*>/i.test(v) ? parse(v).textContent : v)

const clean = (v: unknown, max = 500): string =>
  typeof v === 'string' || typeof v === 'number' ? unHtml(String(v).slice(0, 5000)).replace(/[\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** Text → BibTeX value: these characters would otherwise be read as markup. */
const tex = (v: string): string => v.replace(/[\\{}]/g, '').replace(/\$/g, '\\$')

// ── Dates ────────────────────────────────────────────────────────────────────

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const DAY_FIRST = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH},?\\s+(\\d{4})\\b`, 'i')
const MONTH_FIRST = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'i')
const MONTH_ONLY = new RegExp(`\\b${MONTH},?\\s+(\\d{4})\\b`, 'i')

/** Any usual way of writing a date → YYYY, YYYY-MM or YYYY-MM-DD, whichever is certain; '' if none. */
export function parseDate(text: string): string {
  const monthNo = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1
  const build = (y: number, m?: number, d?: number): string => {
    if (y < 1500 || y > new Date().getFullYear() + 1) return ''
    if (!m || m > 12) return String(y)
    const month = `${y}-${String(m).padStart(2, '0')}`
    return d && d <= new Date(Date.UTC(y, m, 0)).getUTCDate() ? `${month}-${String(d).padStart(2, '0')}` : month
  }
  let m
  if ((m = /\b(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?!\d)/.exec(text))) return build(+m[1], +m[2], m[3] ? +m[3] : undefined)
  if ((m = /^(\d{4})(\d{2})(\d{2})(?:\D|$)/.exec(text))) return build(+m[1], +m[2], +m[3])
  if ((m = DAY_FIRST.exec(text))) return build(+m[3], monthNo(m[2]), +m[1])
  if ((m = MONTH_FIRST.exec(text))) return build(+m[3], monthNo(m[1]), +m[2])
  if ((m = MONTH_ONLY.exec(text))) return build(+m[2], monthNo(m[1]))
  // 03/04/2021 is March or April depending on the country; the day and month are only used when there is no doubt.
  if ((m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(text))) {
    const [a, b, y] = [+m[1], +m[2], +m[3]]
    return a > 12 ? build(y, b, a) : b > 12 ? build(y, a, b) : a === b ? build(y, a, b) : build(y)
  }
  if ((m = /^\D*(\d{4})\D*$/.exec(text))) return build(+m[1])
  return ''
}

// ── Authors ──────────────────────────────────────────────────────────────────

interface Author { name: string; organisation?: boolean }

const NOT_A_NAME = /^(admin(istrator)?|author|authors|anonymous|editor|guest( author)?|null|root|staff|undefined|unknown|user|webmaster|website|written by|by)$/i
const ORGANISATION = /\b(agency|association|bbc|centre|center|college|company|corp(oration)?|council|department|editorial|foundation|government|group|inc|institute|limited|llc|ltd|magazine|ministry|news|office|organi[sz]ation|plc|press|society|solutions|staff|team|trust|university)\b/i

/** Split "By Jane Doe, John Smith and Ann Lee" into names, leaving "Doe, Jane" whole. */
function names(text: string): Author[] {
  const line = text.replace(/^\s*(written |posted |published )?by[:\s]+/i, '').replace(/^\s*authors?:\s*/i, '').trim()
  if (!line || line.length > 300) return []
  if (ORGANISATION.test(line) && !/[,;]/.test(line)) return [{ name: line, organisation: true }]
  const parts = line.split(/\s*(?:;|\s&\s|\sand\s)\s*/i).flatMap(part => {
    const byComma = part.split(/\s*,\s*/).filter(Boolean)
    return byComma.length > 1 && byComma.every(p => /\s/.test(p)) ? byComma : [part.replace(/^,|,$/g, '').trim()]
  })
  return parts.map(name => ({ name, organisation: ORGANISATION.test(name) }))
}

const usable = ({ name }: Author): boolean =>
  name.length > 1 && name.length <= 100 && /\p{L}/u.test(name) && !/https?:|www\.|@|\.(com|org|net|co)\b/i.test(name) && !/\d{3}/.test(name) && !NOT_A_NAME.test(name)

/** Braces keep an organisation's name whole instead of splitting it into first and last names. */
function formatAuthors(list: Author[], site: string): string {
  const seen = new Set<string>()
  return list.filter(usable).filter(a => !seen.has(a.name.toLowerCase()) && seen.add(a.name.toLowerCase())).slice(0, 50)
    .map(a => (a.organisation || a.name.toLowerCase() === site.toLowerCase() ? `{${tex(a.name)}}` : tex(a.name))).join(' and ')
}

// ── JSON-LD ──────────────────────────────────────────────────────────────────

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v])
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)
const types = (o: Json): string[] => list(o['@type']).map(t => String(t).replace(/^.*[/#:]/, ''))

function jsonLd(root: HTMLElement): Json[] {
  const found: Json[] = []
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || found.length > 2000) return
    if (Array.isArray(v)) v.forEach(x => walk(x, depth + 1))
    else if (isObject(v)) { found.push(v); Object.values(v).forEach(x => { if (typeof x === 'object') walk(x, depth + 1) }) }
  }
  for (const script of root.querySelectorAll('script')) {
    if (!/^application\/ld\+json/i.test(script.getAttribute('type') ?? '')) continue
    const text = script.rawText.replace(/^\s*(<!--|\/\/\s*<!\[CDATA\[)|(-->|\/\/\s*\]\]>)\s*$/g, '')
    // Raw line breaks inside strings are a common mistake; JSON treats them as errors, spaces mean the same here.
    try { walk(JSON.parse(text), 0) } catch { try { walk(JSON.parse(text.replace(/[\u0000-\u001f]+/g, ' ')), 0) } catch { /* unreadable: other sources remain */ } }
  }
  return found
}

const ARTICLE = /^(.*Article|BlogPosting|Report|TechArticle|LiveBlogPosting|Review|Book|Course|HowTo|CreativeWork)$/
const PAGE = /^(.*Page|WebContent)$/

// ── Putting it together ──────────────────────────────────────────────────────

/** Parameters that say how a visitor arrived rather than which page it is. */
const TRACKING = /^(utm_.*|srsltid|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|yclid|twclid|ttclid|igshid|igsh|mc_cid|mc_eid|_ga|_gl|ref_src|ref_url|vero_id|_hsenc|_hsmi|mkt_tok|cmpid)$/i

export function tidyUrl(link: URL): string {
  const url = new URL(link)
  const drop = [...url.searchParams.keys()].filter(k => TRACKING.test(k))
  // Untouched unless needed: rewriting the query can change how the rest of it is encoded.
  drop.forEach(k => url.searchParams.delete(k))
  if (/^#?(:~:.*)?$/.test(url.hash)) url.hash = ''
  return url.href
}

export function readPage(html: string, address: URL): PageReference {
  const root = parse(html, { blockTextElements: { script: true, style: false, noscript: false } })

  const meta = new Map<string, string[]>()
  for (const el of root.querySelectorAll('meta')) {
    const name = (el.getAttribute('name') ?? el.getAttribute('property') ?? el.getAttribute('itemprop') ?? '').toLowerCase()
    const content = clean(el.getAttribute('content'))
    if (!name || !content) continue
    const same = meta.get(name)
    if (same) same.push(content)
    else meta.set(name, [content])
  }
  const first = (...names: string[]) => names.map(n => meta.get(n)?.[0]).find(Boolean) ?? ''
  const text = (el: HTMLElement | null | undefined) => clean(el?.textContent)

  const data = jsonLd(root)
  const byId = new Map(data.filter(o => typeof o['@id'] === 'string' && Object.keys(o).length > 1).map(o => [o['@id'] as string, o]))
  const deref = (v: unknown): unknown => (isObject(v) && typeof v['@id'] === 'string' && !v.name ? byId.get(v['@id']) ?? v : v)
  const nameOf = (v: unknown): string => { const o = deref(v); return clean(isObject(o) ? o.name : o) }
  // The article this page is about, not the related ones it lists: prefer one that names this address or matches the heading.
  const heading = text(root.querySelector('h1'))
  const samePage = (v: unknown): boolean => {
    const id = isObject(v) ? v['@id'] ?? v.url : v
    try { return typeof id === 'string' && new URL(id, address).pathname.replace(/\/$/, '') === address.pathname.replace(/\/$/, '') } catch { return false }
  }
  const score = (o: Json) => (ARTICLE.test(types(o)[0] ?? '') ? 4 : 0) + (samePage(o.url) || samePage(o.mainEntityOfPage) || samePage(o['@id']) ? 3 : 0)
    + (heading && clean(o.headline ?? o.name).toLowerCase() === heading.toLowerCase() ? 3 : 0) + (o.author ? 1 : 0) + (o.datePublished ? 1 : 0)
  const candidates = data.filter(o => types(o).some(t => ARTICLE.test(t) || PAGE.test(t)))
  const article = candidates.reduce<Json | null>((best, o) => (!best || score(o) > score(best) ? o : best), null) ?? {}

  // Site
  const host = address.hostname.replace(/^www\./, '')
  const website = data.find(o => types(o).includes('WebSite'))
  const site = first('og:site_name') || nameOf(article.publisher) || clean(website?.name) || first('application-name', 'dc.publisher', 'dcterms.publisher') || host

  // Title, without the site name many pages add to it
  let title = first('citation_title') || clean(article.headline) || first('og:title', 'dc.title', 'dcterms.title', 'twitter:title') || heading || text(root.querySelector('title')) || clean(article.name)
  const suffix = /^(.{4,}?)\s+[|–—·•:-]\s+([^|–—·•]+)$/.exec(title)
  const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  if (suffix && [bare(site), bare(host.split('.')[0])].some(s => s && (bare(suffix[2]) === s))) title = suffix[1]

  // Authors: the page's own metadata first, then its visible byline
  const fromJson = list(article.author).concat(article.author ? [] : list(article.creator)).flatMap((v): Author[] => {
    const o = deref(v)
    if (!isObject(o)) return names(clean(o))
    const name = clean(o.name) || [clean(o.givenName), clean(o.familyName)].filter(Boolean).join(' ')
    const kinds = types(o)
    if (kinds.some(t => /Organi[sz]ation|Corporation|Business/.test(t))) return [{ name, organisation: true }]
    return name.includes(',') || !kinds.includes('Person') ? names(name) : [{ name, organisation: ORGANISATION.test(name) }]
  })
  const byline = () => {
    // Marked up as RDFa, e.g. on the AWS blogs. Comments below an article name their authors the same way, in places of their own.
    const people = root.querySelectorAll('[property="author"]')
    const together = people.filter(el => el.parentNode === people[0].parentNode).slice(0, 50)
      .flatMap(el => names(text(el.querySelector('[property="name"]') ?? el))).filter(usable)
    if (together.length) return together
    for (const selector of ['[itemprop="author"] [itemprop="name"]', '[itemprop="author"]', '[rel="author"]', '.byline .author', '.author-name', '.author_name', '.entry-author', '.post-author', '.article-author', '.byline', '.author']) {
      const found = root.querySelectorAll(selector).slice(0, 3).map(text).filter(t => t && t.length < 80).flatMap(names).filter(usable)
      if (found.length) return selector === '.author' || selector === '.byline' ? found.slice(0, 1) : found
    }
    return []
  }
  const sources: (() => Author[])[] = [
    () => (meta.get('citation_author') ?? []).map(name => ({ name })),
    () => fromJson,
    () => (meta.get('author') ?? meta.get('article:author') ?? meta.get('parsely-author') ?? meta.get('sailthru.author') ?? []).flatMap(names),
    () => (meta.get('dc.creator') ?? meta.get('dcterms.creator') ?? []).flatMap(names),
    byline,
    () => names(first('twitter:creator').startsWith('@') ? '' : first('twitter:creator')),
  ]
  let author = ''
  for (const source of sources) if ((author = formatAuthors(source(), site))) break

  // Date published: never the "last updated" date unless there is nothing else
  const visibleDate = () => {
    const scope = root.querySelector('article') ?? root.querySelector('main') ?? root
    for (const el of [...scope.querySelectorAll('[itemprop="datePublished"]'), ...scope.querySelectorAll('time').slice(0, 1)]) {
      const d = parseDate(clean(el.getAttribute('datetime') ?? el.getAttribute('content'))) || parseDate(text(el))
      if (d) return d
    }
    for (const el of scope.querySelectorAll('[class*="date" i], [class*="publish" i], [class*="posted" i], [class*="meta" i], [class*="byline" i]').slice(0, 20)) {
      const t = text(el)
      const d = t.length < 200 ? parseDate(t) : ''
      if (d) return d
    }
    return ''
  }
  const dates = [
    first('citation_publication_date', 'citation_date', 'citation_online_date'), clean(article.datePublished),
    first('article:published_time', 'og:published_time', 'datepublished', 'parsely-pub-date', 'sailthru.date', 'dc.date.issued', 'dcterms.issued', 'dcterms.created', 'dc.date', 'dcterms.date', 'pubdate', 'publish-date', 'publish_date', 'publication_date', 'date'),
  ]
  let date = ''
  for (const d of dates) if ((date = parseDate(d))) break
  date ||= visibleDate() || parseDate(clean(article.dateCreated))
  const updated = date ? '' : parseDate(clean(article.dateModified) || first('article:modified_time', 'og:updated_time', 'last-modified', 'dcterms.modified'))

  // The page's own idea of its address, as long as it is a page on the same site
  let link = address
  const canonical = root.querySelectorAll('link').find(l => (l.getAttribute('rel') ?? '').toLowerCase() === 'canonical')?.getAttribute('href')
  try {
    const c = canonical ? new URL(canonical, address) : null
    if (c && c.hostname.replace(/^www\./, '') === host && /^https?:$/.test(c.protocol) && (c.pathname !== '/' || address.pathname === '/')) link = c
  } catch { /* keep the address it was fetched from */ }

  const notes: string[] = []
  const named = !!author
  if (!author) {
    notes.push('The page does not name an author, so the website is used instead.')
    author = `{${tex(site)}}`
  }
  if (!date) notes.push(updated ? 'The page only says when it was last updated, so that date is used.' : 'The page does not say when it was published.')

  const journal = first('citation_journal_title')
  const pages = [first('citation_firstpage'), first('citation_lastpage')].filter(Boolean).join('--')
  const doi = /10\.\d{4,9}\/[^\s"<>]+/.exec(first('citation_doi', 'dc.identifier.doi', 'prism.doi') || (/^(doi:|https?:\/\/(dx\.)?doi\.org\/)/i.test(first('dc.identifier')) ? first('dc.identifier') : ''))?.[0]
  const published = date || updated
  const fields: Record<string, string> = journal
    ? { title: tex(title), author, journal: tex(journal), year: published.slice(0, 4), volume: tex(first('citation_volume')), number: tex(first('citation_issue')), pages: tex(pages), doi: doi ?? '', url: tidyUrl(link) }
    : { title: tex(title), author, url: tidyUrl(link), date: published, organization: named && author !== `{${tex(site)}}` ? tex(site) : '' }
  return {
    type: journal ? 'article' : 'online',
    fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v)),
    doi, notes,
  }
}
