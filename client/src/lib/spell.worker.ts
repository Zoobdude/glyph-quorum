import nspell from 'nspell'

/**
 * Hunspell lookups, off the main thread. Suggestions in particular can take a good fraction of a
 * second per word, which would otherwise hold up typing.
 */

export type SpellRequest =
  { id: number; language: string }
  & ({ type: 'check'; words: string[] } | { type: 'suggest'; word: string })
/** `check` answers with the words that are misspelled, `suggest` with the corrections; `error` if either failed. */
export type SpellReply = { id: number; words: string[]; error?: string }

/** Product/technical names that would otherwise false-positive against the general dictionaries. */
const BUILT_IN_ALLOWLIST = ['typst', 'folio', 'hocuspocus']

const load = async (path: string) => {
  const r = await fetch(path)
  if (!r.ok) throw new Error(`Could not load ${path}`)
  return r.text()
}

const open = async (language: string) => {
  const [aff, dic] = await Promise.all([load(`/dict/${language}.aff`), load(`/dict/${language}.dic`)])
  const spell = nspell(aff, dic)
  for (const word of BUILT_IN_ALLOWLIST) spell.add(word)
  return spell
}

/** The dictionary in use. They take up a lot of memory, so only one is kept. */
let current: { language: string; spell: ReturnType<typeof open> } | null = null

self.onmessage = async (e: MessageEvent<SpellRequest>) => {
  const req = e.data
  let reply: SpellReply
  try {
    if (current?.language !== req.language) current = { language: req.language, spell: open(req.language) }
    const spell = await current.spell
    reply = { id: req.id, words: req.type === 'check' ? req.words.filter(w => !spell.correct(w)) : spell.suggest(req.word) }
  } catch (err) {
    reply = { id: req.id, words: [], error: String(err) }
  }
  self.postMessage(reply)
}
