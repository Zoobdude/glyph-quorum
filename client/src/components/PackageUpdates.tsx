import React, { useState } from 'react'
import type { editor as MonacoEditor } from 'monaco-editor'
import * as monaco from 'monaco-editor'
import { usePackageUpdates } from '../hooks/usePackageUpdates'
import { packageImports, type PackageUpdate } from '../lib/packages'
import { Icon, Modal, toast, toastError } from './ui'

interface Props {
  docId: string
  content: string
  editorRef: React.RefObject<MonacoEditor.IStandaloneCodeEditor | null>
  citationStyle: string
  useLibrary: boolean
}

/** One line for each package, however often it is imported. */
const distinct = (updates: PackageUpdate[]) => [...new Map(updates.map(u => [`${u.name}:${u.version}`, u])).values()]
const namesOf = (updates: PackageUpdate[]) => [...new Set(updates.map(u => `${u.name} ${u.latest}`))].join(', ')

const PackageLink = ({ name }: { name: string }) => (
  <a href={`https://typst.app/universe/package/${encodeURIComponent(name)}`} target="_blank" rel="noopener noreferrer" title={`About ${name}`}>{name}</a>
)

/** Offers newer versions of the packages the document imports, in a bar that is only there when there are any. */
export function PackageUpdates({ docId, content, editorRef, citationStyle, useLibrary }: Props) {
  const { updates, dismiss, tryOut } = usePackageUpdates(docId, content, true)
  const [trying, setTrying] = useState(false)
  const [broken, setBroken] = useState<{ updates: PackageUpdate[]; error: string }[]>([])

  /** As one edit, so one undo takes it back. The text may have changed since the updates were found. */
  const apply = (list: PackageUpdate[]) => {
    const ed = editorRef.current
    const model = ed?.getModel()
    if (!ed || !model || !list.length) return
    const edits = packageImports(model.getValue()).flatMap(i => {
      const update = list.find(u => u.name === i.name && u.version === i.version)
      if (!update) return []
      const from = model.getPositionAt(i.offset), to = model.getPositionAt(i.offset + i.version.length)
      return [{ range: monaco.Range.fromPositions(from, to), text: update.latest }]
    })
    if (!edits.length) return
    ed.pushUndoStop()
    ed.executeEdits('package-updates', edits)
    ed.pushUndoStop()
    toast(`Updated to ${namesOf(list)} — undo to go back`)
  }

  const update = async () => {
    setTrying(true)
    try {
      const result = await tryOut(editorRef.current?.getValue() ?? content, updates, { citationStyle, useLibrary })
      apply(result.works)
      setBroken(result.broken)
    } catch (e) { toastError(e) } finally { setTrying(false) }
  }

  const left = broken.flatMap(b => b.updates)
  const shown = distinct(updates)
  return (
    <>
      {shown.length > 0 && (
        <div className="updates-bar" role="status">
          <span className="truncate">
            {shown.length === 1 ? 'Newer package: ' : 'Newer packages: '}
            {shown.map((u, i) => <React.Fragment key={`${u.name}:${u.version}`}>{i > 0 && ', '}<PackageLink name={u.name} /> {u.version} → {u.latest}</React.Fragment>)}
          </span>
          <button className="btn" disabled={trying} onClick={update}>{trying ? 'Trying it out…' : 'Update'}</button>
          <button className="icon-btn" disabled={trying} onClick={() => dismiss(updates)} title="Not now" aria-label="Not now"><Icon name="x" size={15} /></button>
        </div>
      )}
      {broken.length > 0 && (
        <Modal title={broken.length === 1 ? `${left[0].name} was not updated` : 'Some packages were not updated'} width={560} onClose={() => setBroken([])} footer={<>
          <button className="btn" onClick={() => { apply(left); setBroken([]) }}>Update anyway</button>
          <button className="btn btn-primary" autoFocus onClick={() => { dismiss(left); setBroken([]) }}>Keep as it is</button>
        </>}>
          <p style={{ color: 'var(--subtext)', fontSize: 14 }}>The document does not compile with {broken.length === 1 ? 'the new version' : 'these new versions'}, so it may need changes first.</p>
          {broken.map(({ updates: [u], error }) => (
            <div key={u.name} style={{ marginTop: 14 }}>
              <strong><PackageLink name={u.name} /> {u.version} → {u.latest}</strong>
              <pre className="updates-error">{error.slice(0, 2000)}</pre>
            </div>
          ))}
        </Modal>
      )}
    </>
  )
}
