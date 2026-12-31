import { spawn, execSync } from 'child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import { cpus } from 'os'
import { ASSETS_DIR, ID_RE } from './db.js'
import { formatBibtex } from './bibtex.js'
import { resolveCitations, libraryVersion, onLibraryChange } from './references.js'
import { DEFAULT_CITATION_STYLE, normaliseStyle, type CitationStyle } from './citationStyles.js'
export type { CitationStyle }

function findTypstBin(): string {
  try {
    const cmd = process.platform === 'win32' ? 'where typst' : 'which typst'
    const found = execSync(cmd, { encoding: 'utf8' }).trim().split('\n')[0]
    if (found && existsSync(found)) return found
  } catch {}

  const candidates: string[] =
    process.platform === 'win32'
      ? [
          `${process.env.LOCALAPPDATA}\\Programs\\typst\\typst.exe`,
          `${process.env.USERPROFILE}\\.cargo\\bin\\typst.exe`,
        ]
      : process.platform === 'darwin'
        ? [
            '/opt/homebrew/bin/typst',
            '/usr/local/bin/typst',
            `${process.env.HOME}/.cargo/bin/typst`,
          ]
        : [
            '/usr/bin/typst',
            '/usr/local/bin/typst',
            `${process.env.HOME}/.cargo/bin/typst`,
          ]

  return candidates.find(existsSync) ?? 'typst'
}

const TYPST_BIN = findTypstBin()

/** Returns the assets directory for a document (created on demand). */
export function getAssetsDir(docId: string): string {
  if (!ID_RE.test(docId)) throw new Error('invalid document id')
  const dir = join(ASSETS_DIR, docId)
  mkdirSync(dir, { recursive: true })
  return dir
}

// Assets only change through our API, so a per-document counter is enough to
// invalidate cached compile results when files are added or removed.
const assetVersions = new Map<string, number>()
export function touchAssets(docId: string): void {
  assetVersions.set(docId, (assetVersions.get(docId) ?? 0) + 1)
  cache.delete(docId)
}

function listBibFilenames(docId: string): string[] {
  try {
    return readdirSync(getAssetsDir(docId)).filter(f => f.toLowerCase().endsWith('.bib'))
  } catch {
    return []
  }
}

/** Citation keys defined in the document's .bib files (e.g. `@article{Smith2020, ...}` defines `Smith2020`). */
function bibKeys(docId: string, bibFiles: string[]): Set<string> {
  const keys = new Set<string>()
  const dir = getAssetsDir(docId)
  for (const f of bibFiles) {
    try {
      const text = readFileSync(join(dir, f), 'utf8')
      for (const m of text.matchAll(/^\s*@\w+\s*[{(]\s*([^\s,]+)\s*,/gm)) keys.add(m[1])
    } catch {}
  }
  return keys
}

// String literals, inline raw text and line comments are never rewritten.
const PROTECTED = /("(?:\\.|[^"\\])*"|`[^`]*`|(?<!:)\/\/.*$)/
const CITATION = /\[(@[\w:-]+(?:\s*;\s*@[\w:-]+)*)\]|(?<![\w@])@([\w:-]+)/g
const BARE_CITATION = /(?<![\w@])@([\w:-]+)/g
const BIBLIOGRAPHY_LINE = /^[ \t]*(?:\/\/[ \t]*#bibliography[ \t]*|#bibliography\([^)]*\)[ \t]*)$/

/** Replace `content.slice(start, end)` with `text`. */
interface Edit { start: number; end: number; text: string }

/**
 * Typst source built from the editor's text, with a way back: `toContent` turns an
 * offset in `source` into the matching offset in the editor's text. `isAdded`: is it in
 * something added to the text, rather than put in place of a part of it?
 */
export interface BuiltSource { source: string; toContent: (offset: number) => number; isAdded: (offset: number) => boolean }

function applyEdits(content: string, edits: Edit[]): BuiltSource {
  let source = ''
  let at = 0
  const spans: { from: number; to: number; start: number }[] = [] // where each edit landed in `source`
  for (const e of edits) {
    source += content.slice(at, e.start)
    spans.push({ from: source.length, to: source.length + e.text.length, start: e.start })
    source += e.text
    at = e.end
  }
  source += content.slice(at)
  const toContent = (offset: number): number => {
    let delta = 0
    for (let i = 0; i < spans.length; i++) {
      const span = spans[i]
      if (offset < span.from) break
      // Anywhere inside generated text maps to the start of what it replaced.
      if (offset < span.to) return span.start
      delta = span.to - edits[i].end
    }
    return Math.max(0, Math.min(content.length, offset - delta))
  }
  const isAdded = (offset: number) => spans.some((s, i) => edits[i].start === edits[i].end && offset >= s.from && offset < s.to)
  return { source, toContent, isAdded }
}

/**
 * Rewrite citation shorthand into explicit Typst #cite() calls:
 *   [@key]  (bracketed, possibly multiple "; "-separated) -> parenthetical, e.g. "(Masson et al., 2021)"
 *   @key    (bare)                                        -> narrative, e.g. "Masson et al. (2021)"
 * Only keys that exist in the document's .bib files are rewritten, so everything else —
 * `#import "@preview/..."`, e-mail addresses, Typst's own `@label` references — is left alone.
 * Bibliography lines are removed (the edit's text is left empty for the caller to fill in).
 */
function citationEdits(body: string, keys: Set<string>): Edit[] {
  const edits: Edit[] = []
  const bare = (text: string, base: number) => {
    for (const m of text.matchAll(BARE_CITATION)) {
      if (keys.has(m[1])) edits.push({ start: base + m.index, end: base + m.index + m[0].length, text: `#cite(<${m[1]}>, form: "prose")` })
    }
  }
  const rewrite = (text: string, base: number) => {
    for (const m of text.matchAll(CITATION)) {
      const start = base + m.index
      if (m[1] !== undefined) {
        const parts = m[1].split(/\s*;\s*/).map(part => part.slice(1))
        if (parts.every(k => keys.has(k))) edits.push({ start, end: start + m[0].length, text: parts.map(k => `#cite(<${k}>)`).join(' ') })
        else bare(m[1], start + 1) // keep the brackets; cite the keys that are known one by one
      } else if (keys.has(m[2])) {
        edits.push({ start, end: start + m[0].length, text: `#cite(<${m[2]}>, form: "prose")` })
      }
    }
  }

  let inFence = false
  let lineStart = 0
  for (const line of body.split('\n')) {
    if (BIBLIOGRAPHY_LINE.test(line)) {
      edits.push({ start: lineStart, end: lineStart + line.length, text: '' })
    } else if (/^\s*```/.test(line)) {
      inFence = !inFence
    } else if (!inFence) {
      let at = lineStart
      line.split(PROTECTED).forEach((part, i) => {
        if (i % 2 === 0) rewrite(part, at)
        at += part.length
      })
    }
    lineStart += line.length + 1
  }
  return edits
}

/** Every citation key the source might be referring to: `@key`, `[@key]` and `<key>` (as in `#cite(<key>)`). */
function citedKeys(content: string): Set<string> {
  const keys = new Set<string>()
  for (const m of content.matchAll(/(?<![\w@])@([\w:-]+)|<([\w:-]+)>/g)) keys.add((m[1] ?? m[2]).replace(/[:-]+$/, ''))
  return keys
}

/** Quote arbitrary text as a Typst string literal. */
const typstString = (text: string): string =>
  `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`

async function buildSource(content: string, docId: string, citationStyle: CitationStyle, useLibrary: boolean): Promise<BuiltSource> {
  const bibFiles = listBibFilenames(docId)
  const keys = bibKeys(docId, bibFiles)

  // Reference library: pull in just the entries this document cites that its own .bib files do not define.
  // They are passed to Typst inline, so nothing is written into the document's files.
  let libraryBib = ''
  if (useLibrary) {
    const wanted = [...citedKeys(content)].filter(k => !keys.has(k))
    const entries = wanted.length ? await resolveCitations(docId, wanted) : []
    for (const e of entries) keys.add(e.key)
    libraryBib = formatBibtex(entries)
  }
  if (bibFiles.length === 0 && !libraryBib) return { source: content, toContent: offset => Math.min(offset, content.length), isAdded: () => false }

  // A bibliography is generated below, governed by the document's citation style setting,
  // so hand-written #bibliography(...) calls are dropped (Typst rejects duplicates). The
  // first such call, or a `// #bibliography` marker line as the templates use, says where
  // the generated one goes — so references can come before appendices. Otherwise it goes
  // at the end. Each line is replaced in place, keeping error line numbers right.
  const edits = citationEdits(content, keys)
  const slot = edits.find(e => e.text === '')

  let bibliography = ''
  if (edits.some(e => e.text.startsWith('#cite(')) || /#cite\(/.test(content)) {
    const styleName = normaliseStyle(citationStyle)
    // Asset filenames are restricted to a safe character set on upload, so they can be quoted verbatim.
    const sources = bibFiles.map(f => `"${f}"`)
    if (libraryBib) sources.push(`bytes(${typstString(libraryBib)})`)
    bibliography = `#bibliography(${sources.length === 1 ? sources[0] : `(${sources.join(', ')})`}, style: "${styleName}")`
  }
  if (slot) slot.text = bibliography
  else if (bibliography) edits.push({ start: content.length, end: content.length, text: `\n${bibliography}\n` })
  return applyEdits(content, edits)
}

export type CompileResult =
  | { ok: true; data: Buffer }
  | { ok: false; error: string }

export interface CompileRequest {
  docId: string
  content: string
  citationStyle?: CitationStyle
  /** 'pdf' for the full document, 'png' for a low-resolution render of the first page. */
  format?: 'pdf' | 'png'
  /** Resolve citations against the collaborators' reference libraries (default on). */
  useLibrary?: boolean
}

// ── Scheduling: bounded concurrency, in-flight de-duplication, last-result cache ──

const MAX_CONCURRENT = Math.max(1, Math.min(4, cpus().length - 1))
const MAX_QUEUE = 64
const TIMEOUT_MS = 30_000
const MAX_OUTPUT = 64 * 1024 * 1024

export const BUSY = 'The server is busy compiling other documents — try again shortly.'

let running = 0
const waiting: (() => void)[] = []

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) {
    if (waiting.length >= MAX_QUEUE) throw new Error('busy')
    await new Promise<void>(resolve => waiting.push(resolve))
  }
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

/** Collaborators typing in the same document all request the same compile — run it once. */
const inFlight = new Map<string, Promise<CompileResult>>()
/** Most recent successful PDF per document (small LRU). */
const cache = new Map<string, { key: string; result: CompileResult }>()
const CACHE_DOCS = 48
onLibraryChange(() => cache.clear())

/** Identifies everything a result depends on. */
const cacheKey = (docId: string, output: string, content: string, citationStyle: CitationStyle, useLibrary: boolean): string =>
  createHash('sha1')
    .update(`${docId}\0${output}\0${citationStyle}\0${assetVersions.get(docId) ?? 0}\0${useLibrary ? libraryVersion() : 'off'}\0`)
    .update(content)
    .digest('base64')

export function compileTypst({ docId, content, citationStyle = DEFAULT_CITATION_STYLE, format = 'pdf', useLibrary = true }: CompileRequest): Promise<CompileResult> {
  const key = cacheKey(docId, format, content, citationStyle, useLibrary)

  if (format === 'pdf') {
    const hit = cache.get(docId)
    if (hit?.key === key) return Promise.resolve(hit.result)
  }
  const pending = inFlight.get(key)
  if (pending) return pending

  const job = withSlot(async () => runTypst(docId, (await buildSource(content, docId, citationStyle, useLibrary)).source, format))
    .catch((e): CompileResult => ({
      ok: false,
      error: (e as Error).message === 'busy' ? BUSY : String(e),
    }))
    .then(result => {
      if (format === 'pdf' && result.ok && result.data.length < 16 * 1024 * 1024) {
        cache.delete(docId)
        cache.set(docId, { key, result })
        if (cache.size > CACHE_DOCS) cache.delete(cache.keys().next().value as string)
      }
      return result
    })
    .finally(() => inFlight.delete(key))
  inFlight.set(key, job)
  return job
}

function runTypst(docId: string, source: string, format: 'pdf' | 'png'): Promise<CompileResult> {
  // The source is piped over stdin and the result read from stdout, so nothing is
  // written to disk and concurrent compiles of one document cannot collide.
  // --root confines every file read to the document's own asset directory.
  const root = getAssetsDir(docId)
  const args = ['compile', '-', '-', '--format', format, '--root', root, '--diagnostic-format', 'short']
  if (format === 'png') args.push('--pages', '1', '--ppi', '56')

  return new Promise(resolve => {
    const child = spawn(TYPST_BIN, args, {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Do not hand server environment (secrets, config) to the compiler.
      env: { PATH: process.env.PATH, HOME: process.env.HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME, LANG: 'C.UTF-8' } as NodeJS.ProcessEnv,
    })

    const out: Buffer[] = []
    let outSize = 0
    let stderr = ''
    let failure: string | null = null

    const timer = setTimeout(() => {
      failure = `Compilation timed out after ${TIMEOUT_MS / 1000} seconds`
      child.kill('SIGKILL')
    }, TIMEOUT_MS)

    child.stdout.on('data', (chunk: Buffer) => {
      outSize += chunk.length
      if (outSize > MAX_OUTPUT) { failure = 'Compiled output is too large'; child.kill('SIGKILL'); return }
      out.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => { if (stderr.length < 20_000) stderr += chunk.toString() })
    child.stdin.on('error', () => {}) // EPIPE if typst exits before reading everything

    child.on('error', err => {
      clearTimeout(timer)
      resolve({ ok: false, error: `Failed to run typst: ${err.message}` })
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (failure) resolve({ ok: false, error: failure })
      else if (code === 0 && outSize > 0) resolve({ ok: true, data: Buffer.concat(out) })
      else resolve({ ok: false, error: cleanDiagnostics(stderr, root) || `typst exited with code ${code}` })
    })

    child.stdin.end(source, 'utf8')
  })
}

function cleanDiagnostics(stderr: string, root: string): string {
  return stderr
    .split(root).join('')            // never reveal server paths
    .replace(/^<stdin>:/gm, 'line ')
    .replace(/^\\\\\?\\/gm, '')
    .trim()
}

// ── Click-to-source: map a point on a compiled page back to the editor's text ──

/** Where a click in the preview leads. Offsets count UTF-16 code units of the editor's text. */
export type JumpTarget =
  | { offset: number }
  | { url: string }
  | { page: number; x: number; y: number }
  | Record<string, never>

export interface JumpRequest extends Omit<CompileRequest, 'format'> {
  /** 1-based page number. */
  page: number
  /** Point on the page, in PostScript points from its top-left corner. */
  x: number
  y: number
}

/**
 * The folio-jump helper (server/jump) lays the source out exactly as the typst CLI
 * does and asks Typst what is under the point. Null when it is not installed.
 */
const JUMP_BIN: string | null = (() => {
  const candidates = [
    process.env.FOLIO_JUMP_BIN,
    join(__dirname, '..', 'jump', 'target', 'release', 'folio-jump'), // a local cargo build, from src/ or dist/
    '/usr/local/bin/folio-jump',
  ]
  return candidates.find((p): p is string => !!p && existsSync(p)) ?? null
})()

export const jumpAvailable = (): boolean => JUMP_BIN !== null

export async function jumpTypst({ docId, content, citationStyle = DEFAULT_CITATION_STYLE, useLibrary = true, page, x, y }: JumpRequest): Promise<JumpTarget> {
  if (!JUMP_BIN) throw new Error('Click-to-source is not installed on this server')
  const built = await buildSource(content, docId, citationStyle, useLibrary)
  const target = await withSlot(() => runJump<JumpTarget>(docId, built.source, [getAssetsDir(docId), String(page), String(x), String(y)]))
  return 'offset' in target ? { offset: built.toContent(target.offset) } : target
}

/** Where a line on the pages starts in the editor's text: [offset, page (1-based), y of its baseline in pt]. */
export type Placement = [offset: number, page: number, y: number]

/** Collaborators working on the same text share one run, as they do its PDF. */
const placements = new Map<string, { key: string; result: Promise<Placement[]> }>()

/** Where everything in the document ended up on its pages, in the order of the text. */
export function placementsTypst({ docId, content, citationStyle = DEFAULT_CITATION_STYLE, useLibrary = true }: Omit<CompileRequest, 'format'>): Promise<Placement[]> {
  if (!JUMP_BIN) return Promise.reject(new Error('Click-to-source is not installed on this server'))
  const key = cacheKey(docId, 'map', content, citationStyle, useLibrary)
  const hit = placements.get(docId)
  if (hit?.key === key) return hit.result
  const result = (async () => {
    const built = await buildSource(content, docId, citationStyle, useLibrary)
    const { map } = await withSlot(() => runJump<{ map: Placement[] }>(docId, built.source, ['map', getAssetsDir(docId)]))
    return map.filter(([offset]) => !built.isAdded(offset)).map(([offset, page, y]): Placement => [built.toContent(offset), page, y])
  })()
  placements.delete(docId)
  placements.set(docId, { key, result })
  if (placements.size > CACHE_DOCS) placements.delete(placements.keys().next().value as string)
  result.catch(() => { if (placements.get(docId)?.key === key) placements.delete(docId) })
  return result
}

function runJump<T>(docId: string, source: string, args: string[]): Promise<T> {
  const root = getAssetsDir(docId)
  return new Promise((resolve, reject) => {
    const child = spawn(JUMP_BIN!, args, {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
      // The same environment as the compiler, so it finds the same fonts and package cache.
      env: { PATH: process.env.PATH, HOME: process.env.HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME, LANG: 'C.UTF-8' } as NodeJS.ProcessEnv,
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => { if (stdout.length < 8_000_000) stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { if (stderr.length < 4_000) stderr += chunk.toString() })
    child.stdin.on('error', () => {})
    child.on('error', err => { clearTimeout(timer); reject(err) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0) { reject(new Error(cleanDiagnostics(stderr, root) || `folio-jump exited with code ${code}`)); return }
      try { resolve(JSON.parse(stdout) as T) } catch { reject(new Error('folio-jump returned invalid output')) }
    })
    child.stdin.end(source, 'utf8')
  })
}
