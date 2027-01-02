/**
 * Lists of authors, the way people write them. BibTeX separates names with "and" only: in
 * "Jane Smith, John Doe, Ann Lee" it sees one person with an odd name. Kept the same as
 * server/src/names.ts.
 */

const SUFFIX = /^(jr|sr|ii|iii|iv|v|ph\.?d|m\.?d|esq)\.?$/i
const INITIALS = /^(\p{Lu}\p{Ll}?\.?[\s-]*){1,4}$/u
const isInitials = (s: string): boolean => INITIALS.test(s) && (s.includes('.') || s.replace(/[\s-]/g, '') === s.replace(/[\s-]/g, '').toUpperCase())

/** Split at a separator, leaving alone what is in braces: an organisation's name can have any of them in it. */
function split(text: string, separator: RegExp): string[] {
  const parts: string[] = []
  let depth = 0, start = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '{') depth++
    else if (text[i] === '}') depth--
    separator.lastIndex = i
    const m = depth <= 0 ? separator.exec(text) : null
    if (!m) continue
    parts.push(text.slice(start, i))
    start = i + m[0].length
    i = start - 1
  }
  return [...parts, text.slice(start)].map(p => p.trim()).filter(Boolean)
}

/**
 * The list with "and" between all names. `typed`: written by someone who sees how it was understood, so
 * "Jane Smith, John Doe" can be taken for two people. Otherwise it is left alone, as it could be one
 * person with two surnames and two first names, and only what cannot be a BibTeX name is changed.
 */
export function separateNames(text: string, typed: boolean): string {
  let pieces = split(text.replace(/\s+/g, ' '), / and | ?; ?/iy)
  if (typed) {
    pieces = pieces.flatMap(piece => {
      const sides = split(piece, / & /y)
      // "Jane Smith & John Doe", but not "Marks & Spencer"
      return sides.length > 1 && sides.every(s => /[\s,]/.test(s)) ? sides : [piece]
    })
  }
  const lists = pieces.map(p => split(p, / ?, ?/y))
  // Where some names are plainly "Smith, Jane", the other commas mean the same.
  const surnameFirst = lists.some(l => l.length === 2 && !/\s/.test(l[0]))
  return lists.flatMap(parts => {
    const whole = parts.join(', ')
    if (parts.length < 2 || parts.some(p => SUFFIX.test(p))) return [whole]
    // "Smith, J., Doe, K."
    if (parts.length >= 4 && parts.length % 2 === 0 && parts.every((p, i) => isInitials(p) === (i % 2 === 1))) {
      return parts.flatMap((p, i) => (i % 2 ? [] : [`${p}, ${parts[i + 1]}`]))
    }
    if (parts.some(isInitials)) return [whole]
    const fullNames = parts.every(p => /\s/.test(p) || /^\{.*\}$/.test(p))
    if (parts.length > 2) return fullNames || /\s/.test(parts[0]) ? parts : [whole]
    // "van Dyke, Mary Ann" is one person
    return typed && fullNames && !surnameFirst && !/^\p{Ll}/u.test(parts[0]) ? parts : [whole]
  }).join(' and ')
}

/** Each name as surname and first names, the way citations use them. */
export function readNames(list: string): { last: string; first: string }[] {
  const plain = (s: string) => s.replace(/\\([&%$#_])/g, '$1').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
  return split(list, /\s+and\s+/iy).map(name => {
    if (/^\{.*\}$/.test(name)) return { last: plain(name), first: '' }
    const parts = split(name, /\s*,\s*/y)
    if (parts.length > 1) return { last: plain(parts[0]), first: plain(parts.slice(1).reverse().join(' ')) }
    const words = split(name, /\s+/y)
    // "Ludwig van Beethoven": the surname starts at the first word in lower case
    const von = words.findIndex((w, i) => i > 0 && i < words.length - 1 && /^\p{Ll}/u.test(w))
    const at = von > 0 ? von : words.length - 1
    return { last: plain(words.slice(at).join(' ')), first: plain(words.slice(0, at).join(' ')) }
  })
}
