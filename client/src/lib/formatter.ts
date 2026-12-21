import * as monaco from 'monaco-editor'
// The bundler build of typstyle expects the bundler to wire up its .wasm import; Vite does not,
// so the module is instantiated by hand, the first time formatting is needed.
// @ts-ignore: the glue module ships no types of its own
import * as glue from '@typstyle/typstyle-wasm-bundler/typstyle_wasm_bg.js'
import wasmUrl from '@typstyle/typstyle-wasm-bundler/typstyle_wasm_bg.wasm?url'
import type * as Typstyle from '@typstyle/typstyle-wasm-bundler'
import { TYPST_LANGUAGE_ID } from './typstLanguage'
import { toast } from '../components/ui'

type Api = Pick<typeof Typstyle, 'format' | 'format_range'>

/**
 * Prose is never re-wrapped and spacing in text is left alone: formatting tidies code
 * (function calls, set/show rules, blocks), not what people wrote.
 */
const CONFIG: Partial<Typstyle.Config> = {
  tab_spaces: 2,
  max_width: 100,
  wrap_mode: 'none',
  collapse_markup_spaces: false,
  blank_lines_upper_bound: 2,
}

let loading: Promise<Api> | null = null
let ready: Api | null = null

export function loadFormatter(): Promise<Api> {
  loading ??= (async () => {
    const imports = { './typstyle_wasm_bg.js': glue }
    const res = fetch(wasmUrl)
    const { instance } = await WebAssembly.instantiateStreaming(res, imports)
      .catch(async () => WebAssembly.instantiate(await (await fetch(wasmUrl)).arrayBuffer(), imports))
    glue.__wbg_set_wasm(instance.exports)
    ;(instance.exports.__wbindgen_start as (() => void) | undefined)?.()
    ready = glue as Api
    return ready
  })()
  loading.catch(() => { loading = null })
  return loading
}

/** The formatter, if it has finished loading; null otherwise (call loadFormatter first). */
export const formatterIfLoaded = () => ready

/**
 * The smallest single edit that turns `range` of the model into its formatted form, or null when it
 * is already tidy. Throws when the document cannot be formatted (typstyle refuses syntax errors).
 * `range` is widened to whole syntax nodes by the formatter.
 */
export function formatEdit(api: Api, model: monaco.editor.ITextModel, range?: monaco.IRange): monaco.languages.TextEdit | null {
  const text = model.getValue()
  let start = 0, end = text.length, out: string
  if (range) {
    const r = api.format_range(text, model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }),
      model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn }), CONFIG)
    ;({ start, end } = r)
    out = r.text
    r.free()
  } else {
    out = api.format(text, CONFIG)
  }
  // Trim the unchanged ends so collaborators' cursors and other text are left where they are.
  let a = 0
  const max = Math.min(end - start, out.length)
  while (a < max && text.charCodeAt(start + a) === out.charCodeAt(a)) a++
  let b = 0
  while (b < max - a && text.charCodeAt(end - 1 - b) === out.charCodeAt(out.length - 1 - b)) b++
  if (a === end - start - b && a === out.length - b) return null
  return {
    range: monaco.Range.fromPositions(model.getPositionAt(start + a), model.getPositionAt(end - b)),
    text: out.slice(a, out.length - b),
  }
}

async function edits(model: monaco.editor.ITextModel, range?: monaco.IRange) {
  try {
    const edit = formatEdit(await loadFormatter(), model, range)
    return edit ? [edit] : []
  } catch (e) {
    toast(/syntax/i.test(String(e)) ? 'Fix the errors in the document before formatting it' : `Could not format: ${String(e)}`)
    return []
  }
}

/** Format document (Shift+Alt+F, context menu) and Format selection for Typst. */
export function registerTypstFormatter() {
  monaco.languages.registerDocumentFormattingEditProvider(TYPST_LANGUAGE_ID, {
    displayName: 'typstyle',
    provideDocumentFormattingEdits: model => edits(model),
  })
  monaco.languages.registerDocumentRangeFormattingEditProvider(TYPST_LANGUAGE_ID, {
    displayName: 'typstyle',
    provideDocumentRangeFormattingEdits: (model, range) => edits(model, range),
  })
}
