import React, { useState } from 'react'
import { wordsIn } from '../lib/spellcheck'
import { Icon, Modal } from './ui'

interface Props {
  words: string[]
  onAdd: (word: string) => void
  onRemove: (word: string) => void
  onClose: () => void
}

/** The words spell check accepts in this document on top of its own, added here or from a word's underline. */
export function DictionaryDialog({ words, onAdd, onRemove, onClose }: Props) {
  const [draft, setDraft] = useState('')
  const sorted = [...new Set(words)].sort((a, b) => a.localeCompare(b))
  // Spell check goes word by word, so a phrase is added as the words in it.
  const entered = wordsIn(draft)

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    if (!entered.length) return
    entered.forEach(onAdd)
    setDraft('')
  }

  return (
    <Modal title="Dictionary" width={460} onClose={onClose}>
      <p style={{ marginBottom: 14, fontSize: 14, color: 'var(--subtext)' }}>Spell check accepts these words in this document, for everyone who edits it.</p>
      <form onSubmit={add} style={{ display: 'flex', gap: 8 }}>
        <input className="input" autoFocus aria-label="Word to add" placeholder="Add a word" value={draft} maxLength={200} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={e => setDraft(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={!entered.length}>Add</button>
      </form>
      {sorted.length ? (
        <ul className="dictionary">
          {sorted.map(word => (
            <li key={word}>
              <span className="truncate" title={word}>{word}</span>
              <button className="icon-btn" onClick={() => onRemove(word)} title="Remove" aria-label={`Remove ${word}`}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ padding: '22px 0 8px', fontSize: 13, textAlign: 'center', color: 'var(--overlay)' }}>No words yet. You can also add one from the editor: click an underlined word, then the light bulb.</p>
      )}
    </Modal>
  )
}
