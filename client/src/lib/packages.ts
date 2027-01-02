import { INITIAL_STATE, tokenizeLine } from './typstTokenizer'

/** A package from Typst Universe that a document imports. `offset` is where its version number starts. */
export interface PackageImport { name: string; version: string; offset: number }

/** One import with a newer version to go to. */
export interface PackageUpdate extends PackageImport { latest: string }

const IMPORT = /"@preview\/([\w-]+):(\d+\.\d+\.\d+)"/g

/** Every import of a package, leaving out those in comments, raw blocks and plain text. */
export function packageImports(text: string): PackageImport[] {
  if (!text.includes('"@preview/')) return []
  const found: PackageImport[] = []
  let state = INITIAL_STATE
  let start = 0
  for (const line of text.split('\n')) {
    const { tokens, state: next } = tokenizeLine(line, state)
    for (const m of line.matchAll(IMPORT)) {
      if (tokens.filter(t => t.offset <= m.index + 1).pop()?.type !== 'string') continue
      found.push({ name: m[1], version: m[2], offset: start + m.index + m[0].length - 1 - m[2].length })
    }
    state = next
    start += line.length + 1
  }
  return found
}

export function isNewer(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}

/** The text with these imports moved to their latest versions. */
export function withUpdates(text: string, updates: PackageUpdate[]): string {
  let out = '', from = 0
  for (const u of [...updates].sort((a, b) => a.offset - b.offset)) {
    out += text.slice(from, u.offset) + u.latest
    from = u.offset + u.version.length
  }
  return out + text.slice(from)
}
