import type * as Monaco from 'monaco-editor'
import { INITIAL_STATE, sameState, tokenizeLine, type State } from './typstTokenizer'

export const TYPST_LANGUAGE_ID = 'typst'

/** Monaco's view of the tokenizer's state at the start of a line. */
class LineState implements Monaco.languages.IState {
  constructor(readonly state: State) {}
  clone() { return this } // never changed in place
  equals(other: Monaco.languages.IState) { return other instanceof LineState && sameState(this.state, other.state) }
}

export function registerTypstLanguage(monaco: typeof Monaco): void {
  if (monaco.languages.getLanguages().some(l => l.id === TYPST_LANGUAGE_ID)) return

  monaco.languages.register({
    id: TYPST_LANGUAGE_ID,
    extensions: ['.typ'],
    aliases: ['Typst', 'typst']
  })

  monaco.languages.setTokensProvider(TYPST_LANGUAGE_ID, {
    getInitialState: () => new LineState(INITIAL_STATE),
    tokenize(line, start) {
      const { tokens, state } = tokenizeLine(line, (start as LineState).state)
      // The colours of each type are in tokenColors.ts.
      return { tokens: tokens.map(t => ({ startIndex: t.offset, scopes: t.type && `${t.type}.typst` })), endState: new LineState(state) }
    },
  })
}
