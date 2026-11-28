import React, { useCallback, useRef, useState } from 'react'
import { Modal } from './ui'
import { safeAssetName } from '../hooks/useAssets'
import { splitExtension } from '../lib/assetDrag'

/**
 * Asks for a file name. The extension is fixed and shown beside the input, so the
 * file keeps its type. The dialog stays open, showing the error, if `onSubmit` throws.
 */
export function AssetNameDialog({ title, action, initial, extension, previewUrl, taken, note, onSubmit, onClose }: {
  title: string
  action: string
  initial: string
  extension: string
  previewUrl?: string
  /** Names already in use (other than the one being renamed). */
  taken: string[]
  note?: React.ReactNode
  onSubmit: (name: string) => Promise<void>
  onClose: () => void
}) {
  const [base, setBase] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Modal re-runs its focus handling whenever onClose changes; keep it stable across parent re-renders.
  const latest = useRef({ onClose, busy })
  latest.current = { onClose, busy }
  const close = useCallback(() => { if (!latest.current.busy) latest.current.onClose() }, [])
  const name = safeAssetName(`${base.trim()}${extension}`)
  const valid = splitExtension(name)[0].length > 0
  const clash = taken.some(t => t.toLowerCase() === name.toLowerCase())

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid || clash || busy) return
    setBusy(true)
    setError('')
    try { await onSubmit(name); onClose() }
    catch (err) { setError((err as Error).message); setBusy(false) }
  }

  return (
    <Modal title={title} onClose={close} width={440}>
      <form onSubmit={submit}>
        {previewUrl && <div className="asset-name-preview"><img src={previewUrl} alt="" /></div>}
        <label className="label" htmlFor="asset-name">File name</label>
        <div className="asset-name-row">
          <input id="asset-name" className="input mono" value={base} maxLength={90} autoFocus spellCheck={false} autoComplete="off"
            onFocus={e => e.currentTarget.select()} onChange={e => setBase(e.target.value)} />
          <span className="asset-name-ext">{extension}</span>
        </div>
        <p className="hint" style={{ marginTop: 8, fontSize: 12, minHeight: 18, color: error || clash ? 'var(--red)' : undefined }}>
          {error || (clash ? `A file called ${name} already exists` : valid && name !== `${base}${extension}` ? <>Will be saved as <code>{name}</code></> : note)}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
          <button type="button" className="btn" onClick={close} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!valid || clash || busy}>{busy ? 'One moment…' : action}</button>
        </div>
      </form>
    </Modal>
  )
}
