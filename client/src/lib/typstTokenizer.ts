/**
 * A line-by-line tokenizer for Typst that knows which mode it is in.
 *
 * Typst switches between markup, code and math, nested to any depth: `#table(` starts code, a `[…]`
 * inside it is markup again, `#` inside that is code once more. What a word is depends on the mode,
 * for colouring and for spelling alike (`luma` is a function in one and a typo in the other), so the
 * modes are kept on a stack that carries over from line to line.
 */

export interface Token { offset: number; type: string }

/** One open construct. Never changed in place: Monaco keeps the state at the start of every line. */
type Frame = { up: Frame | null } & (
  // Text. `close`: a […] block, ended by its bracket; `nest` counts plain brackets inside it.
  | { k: 'markup'; close: boolean; nest: number; bold: boolean; italic: boolean; heading: boolean }
  | { k: 'paren' }
  | { k: 'brace' }
  // Code after a `#` in text or math, and how to tell where it ends:
  //   atom    one value with whatever is attached to it, `#f(x).y[z]`; `want`: the value is still to come
  //   line    a statement running to the end of the line, `#set …`
  //   cond    #if, #for or #while, up to its body
  //   after   behind a body, where only `else` can follow
  | { k: 'embed'; mode: 'atom' | 'line' | 'cond' | 'after'; want: boolean }
  | { k: 'math' }
  | { k: 'string' }
  | { k: 'raw'; ticks: number }
  | { k: 'comment'; depth: number }
)
export type State = Frame

export const INITIAL_STATE: State = { k: 'markup', close: false, nest: 0, bold: false, italic: false, heading: false, up: null }

/** Is nothing left open that would change how the following paragraph is read? */
export const isAtTopLevel = (s: State): boolean => s.up === null

export function sameState(a: State, b: State): boolean {
  for (let x: Frame | null = a, y: Frame | null = b; ; x = x.up, y = y.up) {
    if (x === y) return true
    if (!x || !y || x.k !== y.k) return false
    for (const key in x) if (key !== 'up' && (x as never)[key] !== (y as never)[key]) return false
  }
}

/** Token types holding text written for the reader, as opposed to anything Typst interprets. */
export const PROSE_TYPES = new Set(['', 'heading', 'bold', 'italic', 'bolditalic'])

const words = (s: string) => new Set(s.split(' '))
/** Statements that run to the end of the line, and those that end with a body. */
const LINE_KEYWORDS = words('let set show import include return')
const BODY_KEYWORDS = words('if for while')
const OTHER_KEYWORDS = words('else break continue and or not in as context')
const CONSTANTS = words('none auto true false left center right start end top horizon bottom ltr rtl ttb btt '
  + 'black gray silver white navy blue aqua teal eastern purple fuchsia maroon red orange yellow olive green lime')
/** Built-in elements and modules, coloured as functions even where they are only named, as in `show heading: …`. */
const BUILTINS = words('align bibliography block box calc circle cite colbreak columns counter curve document ellipse emoji emph enum figure '
  + 'footnote gradient grid heading highlight image layout line link list locate math measure metadata move outline overline pad page pagebreak par parbreak '
  + 'place polygon quote raw rect ref repeat rotate scale skew smallcaps smartquote square stack state strike strong sub super sym sys table terms '
  + 'text tiling title underline')

// All sticky: matched exactly at the position being read.
const SPACE = /\s+/y
const HEADING = /=+(?=\s|$)/y
const LIST = /(?:[-+/]|\d+\.)(?=\s|$)/y
const RULE = /---+\s*$/y
const PLAIN = /(?:[^\\/*_`$<@#[\]h]|h(?!ttps?:\/\/))+/y
const LINK = /https?:\/\/[\w#$%&*+,\-./:;=?@~'()[\]!]*/y
const ESCAPE = /\\(?:u\{[\da-fA-F]*\}|\S)?/y
const LABEL = /<[\p{L}\p{N}_][\p{L}\p{N}_.:-]*>/uy
const REFERENCE = /@[\p{L}\p{N}_](?:[\p{L}\p{N}_-]|[.:]+(?=[\p{L}\p{N}_-]))*/uy
const IDENT = /[\p{L}_][\p{L}\p{N}_-]*/uy
const NUMBER = /(?:0x[\da-fA-F]+|0o[0-7]+|0b[01]+|(?:\d+(?:\.(?![.\p{L}_])\d*)?|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?)/uy
const OPERATOR = /=>|\.\.|[=!<>+\-*/]=|[=<>+\-*/]/y
const TICKS = /`+/y
const RAW_TAG = /[\p{L}\p{N}_-]*/uy
const STRING_BODY = /(?:[^"\\]|\\.|\\$)+/y
const COMMENT_BODY = /(?:[^/*]|\/(?!\*)|\*(?!\/))+/y
const MATH_BODY = /(?:[^$"#\\/]|\/(?![/*]))+/y
const ELSE = /\s*else(?![\p{L}\p{N}_-])/uy
const NAMED = /\s*:/y
/** The start of a line that cannot continue code: whatever is still open above was never closed. */
const NOT_CODE = /^(?:={1,6}\s+\S|#(?:let|set|show|import|include)\s)/
const NOT_MATH = /^#(?:let|set|show|import|include)\s/

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)
const isCode = (f: Frame) => f.k === 'paren' || f.k === 'brace' || f.k === 'embed'

export function tokenizeLine(s: string, state: State): { tokens: Token[]; state: State } {
  const tokens: Token[] = []
  let top: Frame = state
  let i = 0

  const match = (re: RegExp): number => { re.lastIndex = i; return re.test(s) ? re.lastIndex - i : 0 }
  const emit = (length: number, type: string) => {
    if (tokens[tokens.length - 1]?.type !== type) tokens.push({ offset: i, type })
    i += length
  }
  const pop = () => { top = top.up ?? INITIAL_STATE }
  const openContent = () => {
    top = { k: 'markup', close: true, nest: 0, bold: false, italic: false, heading: false, up: top }
    lineStart = true
  }

  // Something left unclosed while typing should not turn the rest of the document into code.
  if (top.up) {
    let f: Frame = top
    while (f.k === 'string' && f.up) f = f.up
    if ((isCode(f) && NOT_CODE.test(s)) || (f.k === 'math' && NOT_MATH.test(s))) top = INITIAL_STATE
  }
  let lineStart = true

  /** Comments, which look the same in every mode. */
  const comment = (): boolean => {
    if (s[i] !== '/') return false
    if (s[i + 1] === '/') { emit(s.length - i, 'comment'); return true }
    if (s[i + 1] !== '*') return false
    top = { k: 'comment', depth: 1, up: top }
    emit(2, 'comment')
    return true
  }

  const raw = () => {
    const ticks = match(TICKS)
    if (ticks === 2) emit(2, 'raw')
    else if (ticks === 1) {
      const end = s.indexOf('`', i + 1)
      emit((end < 0 ? s.length : end + 1) - i, 'raw')
    } else {
      emit(ticks, 'raw')
      emit(match(RAW_TAG), 'raw')
      top = { k: 'raw', ticks, up: top }
    }
  }

  /** `#` in text or math: code, if anything that can start an expression follows. */
  const hash = (otherwise: string) => {
    if (!/[\p{L}_\d("[{$`<]/u.test(s[i + 1] ?? '')) { emit(1, otherwise); return }
    top = { k: 'embed', mode: 'atom', want: true, up: top }
    // The # takes the colour of the name it belongs to.
    const at = i++
    const name = match(IDENT) ? identType(match(IDENT)) : 'delimiter'
    i = at
    emit(1, name)
  }

  const identType = (length: number): string => {
    const name = s.slice(i, i + length)
    const before = s.slice(0, i).trimEnd()
    const next = s[i + length]
    if (before.endsWith('.') && !before.endsWith('..')) return next === '(' || next === '[' ? 'function' : 'property'
    // `(fill: red)`: the name of an argument, even one spelled like a keyword or function.
    if (top.k === 'paren' && (!before || /[(,]$/.test(before))) {
      NAMED.lastIndex = i + length
      if (NAMED.test(s)) return 'parameter'
    }
    if (LINE_KEYWORDS.has(name) || BODY_KEYWORDS.has(name) || OTHER_KEYWORDS.has(name)) return 'keyword'
    if (next === '(' || next === '[' || BUILTINS.has(name)) return 'function'
    if (CONSTANTS.has(name)) return 'constant'
    return top.k === 'embed' && top.mode === 'atom' ? 'function' : 'variable'
  }

  /** One token of code. */
  const code = () => {
    const c = s[i]
    let n: number
    if ((n = match(SPACE))) { emit(n, 'code'); return }
    if (comment()) return
    if (c === '"') { top = { k: 'string', up: top }; emit(1, 'string'); return }
    if (c === '`') { raw(); return }
    if (c === '$') { top = { k: 'math', up: top }; emit(1, 'math'); return }
    if (c === '(') { top = { k: 'paren', up: top }; emit(1, 'delimiter'); return }
    if (c === '{') { top = { k: 'brace', up: top }; emit(1, 'delimiter'); return }
    if (c === '[') { openContent(); emit(1, 'delimiter'); return }
    if (c === ')' || c === '}' || c === ']') {
      // Close the nearest bracket of this kind, along with anything inside it that never was.
      const kind = c === ')' ? 'paren' : 'brace'
      let f: Frame | null = top
      while (f && isCode(f) && (c === ']' || f.k !== kind)) f = f.up
      if (f && c !== ']' && f.k === kind && f.up) top = f.up
      else if (f && c === ']' && f.k === 'markup' && f.close) { top = f; return } // consumed as text, by the block it ends
      emit(1, 'delimiter')
      return
    }
    if (c === '<' && (n = match(LABEL))) { emit(n, 'label'); return }
    if ((n = match(NUMBER))) { emit(n, 'number'); return }
    if ((n = match(IDENT))) { emit(n, identType(n)); return }
    if ((n = match(OPERATOR))) { emit(n, 'operator'); return }
    emit(1, 'delimiter')
  }

  const embedded = (f: Frame & { k: 'embed' }) => {
    const c = s[i]
    if (f.mode === 'after') {
      const n = match(ELSE)
      if (!n) { pop(); return }
      emit(n - 4, 'code')
      emit(4, 'keyword')
      top = { ...f, mode: 'cond' }
      return
    }
    if (f.mode === 'atom') {
      if (!f.want) {
        const attached = c === '(' || c === '[' || (c === '.' && /[\p{L}_]/u.test(s[i + 1] ?? ''))
        if (c === ';') emit(1, 'delimiter')
        if (!attached) { pop(); return }
        if (c === '.') { emit(1, 'delimiter'); const n = match(IDENT); emit(n, identType(n)); return }
        code()
        return
      }
      const n = match(IDENT)
      const name = s.slice(i, i + n)
      if (LINE_KEYWORDS.has(name)) top = { ...f, mode: 'line' }
      else if (BODY_KEYWORDS.has(name)) top = { ...f, mode: 'cond' }
      else if (name === 'context') { emit(n, 'keyword'); emit(match(SPACE), 'code'); return }
      else {
        const type = n ? identType(n) : ''
        top = { ...f, want: false }
        if (n) { emit(n, type); return }
      }
      code()
      return
    }
    // A statement: ends at a semicolon, or with the block or formula it is in.
    if (c === ';') { emit(1, 'delimiter'); pop(); return }
    if ((c === ']' && f.up?.k === 'markup' && f.up.close) || (c === '$' && f.up?.k === 'math')) { pop(); return }
    // A […] with a space before it is the body; without, it is an argument of what precedes it.
    if (f.mode === 'cond' && (c === '{' || (c === '[' && /\s/.test(s[i - 1] ?? ' ')))) top = { ...f, mode: 'after' }
    code()
  }

  const markup = (f: Frame & { k: 'markup' }) => {
    let n: number
    const type = f.heading ? 'heading' : f.bold ? (f.italic ? 'bolditalic' : 'bold') : f.italic ? 'italic' : ''
    if (lineStart) {
      if ((n = match(SPACE))) { emit(n, ''); return }
      if ((n = match(HEADING))) { lineStart = false; top = { ...f, heading: true }; emit(n, 'heading'); return }
      if ((n = match(LIST))) { emit(n, 'list'); return } // an item can itself start with a marker
      lineStart = false
      if ((n = match(RULE))) { emit(n, 'rule'); return }
    }
    const c = s[i]
    if ((n = match(PLAIN))) { emit(n, type); return }
    if (comment()) return
    switch (c) {
      case '\\': emit(match(ESCAPE), 'escape'); return
      case '`': raw(); return
      case '$': top = { k: 'math', up: f }; emit(1, 'math'); return
      case '#': hash(type); return
      case '*': case '_':
        // Inside a word (snake_case, 2*3) these are ordinary characters.
        if (!(isWordChar(s[i - 1]) && isWordChar(s[i + 1]))) {
          const on = c === '*' ? !f.bold : !f.italic
          top = c === '*' ? { ...f, bold: on } : { ...f, italic: on }
          const either = c === '*' ? (f.italic ? 'bolditalic' : 'bold') : f.bold ? 'bolditalic' : 'italic'
          emit(1, f.heading ? 'heading' : either)
          return
        }
        break
      case '<': if ((n = match(LABEL))) { emit(n, 'label'); return } break
      case '@':
        if ((n = match(REFERENCE))) {
          emit(n, 'reference')
          if (s[i] === '[') { openContent(); emit(1, 'delimiter') }
          return
        }
        break
      case 'h': {
        // A link takes brackets only as pairs, and leaves the punctuation of the sentence around it.
        const link = s.slice(i, i + match(LINK))
        const open: string[] = []
        let end = 0
        for (; end < link.length; end++) {
          if (link[end] === '(' || link[end] === '[') open.push(link[end] === '(' ? ')' : ']')
          else if ((link[end] === ')' || link[end] === ']') && open.pop() !== link[end]) break
        }
        while (/[.,;:!?']/.test(link[end - 1])) end--
        emit(end, 'link')
        return
      }
      case '[': if (f.close) top = { ...f, nest: f.nest + 1 }; break
      case ']':
        if (!f.close) break
        if (f.nest === 0) { pop(); emit(1, 'delimiter'); return }
        top = { ...f, nest: f.nest - 1 }
        break
    }
    emit(1, type)
  }

  // A blank line ends a paragraph, and any emphasis left open in it.
  if (top.k === 'markup' && (top.bold || top.italic) && !s.trim()) top = { ...top, bold: false, italic: false }

  while (i < s.length) {
    const f: Frame = top
    switch (f.k) {
      case 'markup': markup(f); break
      case 'embed': embedded(f); break
      case 'paren': case 'brace': code(); break
      case 'string':
        emit(match(STRING_BODY), 'string')
        if (s[i] === '"') { emit(1, 'string'); pop() }
        break
      case 'raw': {
        const end = s.indexOf('`'.repeat(f.ticks), i)
        emit((end < 0 ? s.length : end + f.ticks) - i, 'raw')
        if (end >= 0) pop()
        break
      }
      case 'comment':
        emit(match(COMMENT_BODY), 'comment')
        if (i >= s.length) break
        if (s[i] === '/') top = { ...f, depth: f.depth + 1 }
        else if (f.depth === 1) pop()
        else top = { ...f, depth: f.depth - 1 }
        emit(2, 'comment')
        break
      case 'math':
        emit(match(MATH_BODY), 'math')
        if (i >= s.length || comment()) break
        if (s[i] === '$') { emit(1, 'math'); pop() }
        else if (s[i] === '"') { top = { k: 'string', up: f }; emit(1, 'string') }
        else if (s[i] === '\\') emit(match(ESCAPE), 'escape')
        else hash('math')
        break
    }
  }

  // The end of the line ends a `#` statement (unless a bracket is open in it) and a heading.
  while (top.k === 'embed') pop()
  if (top.k === 'markup' && top.heading) top = { ...top, heading: false }
  return { tokens, state: top }
}
