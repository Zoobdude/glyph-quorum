import React, { useEffect, useState } from 'react'
import { api, timeAgo } from '../lib/api'
import { Icon, toast, toastError } from './ui'

interface TokenInfo { id: string; name: string; createdAt: number; lastUsedAt: number | null }
type Client = 'claude-code' | 'claude-desktop' | 'other'

const MCP_URL = `${window.location.origin}/mcp`

/** Instructions for connecting an MCP client. Shows the real token only right after it is created. */
function setup(client: Client, token: string): string {
  switch (client) {
    case 'claude-code':
      return `claude mcp add --transport http folio ${MCP_URL} \\\n  --header "Authorization: Bearer ${token}"`
    case 'claude-desktop':
      // Claude Desktop reaches servers that use a bearer token through the mcp-remote bridge.
      return JSON.stringify({ mcpServers: { folio: {
        command: 'npx',
        args: ['-y', 'mcp-remote', MCP_URL, '--header', 'Authorization:${FOLIO_AUTH}'],
        env: { FOLIO_AUTH: `Bearer ${token}` },
      } } }, null, 2)
    case 'other':
      return `URL:     ${MCP_URL}\nType:    Streamable HTTP\nHeader:  Authorization: Bearer ${token}`
  }
}

const CLIENTS: { id: Client; label: string; where: string }[] = [
  { id: 'claude-code', label: 'Claude Code', where: 'Run this in a terminal:' },
  { id: 'claude-desktop', label: 'Claude Desktop', where: 'Add this to claude_desktop_config.json (Settings → Developer → Edit Config), then restart Claude:' },
  { id: 'other', label: 'Other', where: 'Use these settings in any MCP client:' },
]

/** Account settings section: personal access tokens for AI assistants connecting over MCP. */
export function AiAccess() {
  const [tokens, setTokens] = useState<TokenInfo[] | null>(null)
  const [name, setName] = useState('Claude')
  const [created, setCreated] = useState<{ token: string; name: string } | null>(null)
  const [client, setClient] = useState<Client>('claude-code')

  useEffect(() => { api<{ tokens: TokenInfo[] }>('/auth/tokens').then(r => setTokens(r.tokens)).catch(toastError) }, [])

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const r = await api<{ token: string; info: TokenInfo }>('/auth/tokens', { body: { name: name.trim() } })
      setTokens(t => [r.info, ...(t ?? [])])
      setCreated({ token: r.token, name: r.info.name })
    } catch (err) { toastError(err) }
  }

  const revoke = async (t: TokenInfo) => {
    try {
      await api(`/auth/tokens/${t.id}`, { method: 'DELETE' })
      setTokens(list => list?.filter(x => x.id !== t.id) ?? null)
      if (created?.name === t.name) setCreated(null)
      toast(`Revoked "${t.name}"`)
    } catch (err) { toastError(err) }
  }

  const snippet = setup(client, created?.token ?? '<your token>')
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Could not copy', true))

  return (
    <div>
      <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>AI assistants</h3>
      <p className="hint" style={{ marginBottom: 12 }}>
        Connect Claude or another MCP client to proofread and edit your documents. It can open everything you can,
        and its edits arrive as suggestions for you to review unless you ask it to make them directly.
      </p>

      {created ? (
        <div style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', padding: 12, marginBottom: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
            Token "{created.name}" created. Copy it now: it will not be shown again.
          </div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
            <input className="input mono" readOnly value={created.token} onFocus={e => e.currentTarget.select()} aria-label="Access token" />
            <button type="button" className="btn" onClick={() => copy(created.token)}><Icon name="copy" size={14} /> Copy</button>
          </div>
          <div role="tablist" style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
            {CLIENTS.map(c => (
              <button key={c.id} type="button" role="tab" aria-selected={client === c.id} className={client === c.id ? 'btn btn-primary' : 'btn'}
                style={{ padding: '3px 10px', fontSize: 12 }} onClick={() => setClient(c.id)}>{c.label}</button>
            ))}
          </div>
          <p className="hint" style={{ fontSize: 12, marginBottom: 6 }}>{CLIENTS.find(c => c.id === client)!.where}</p>
          <div style={{ position: 'relative' }}>
            <pre className="mono" style={{ background: 'var(--track)', borderRadius: 'var(--radius-sm)', padding: '10px 12px', fontSize: 11.5, overflowX: 'auto', whiteSpace: 'pre', margin: 0 }}>{snippet}</pre>
            <button type="button" className="icon-btn" style={{ position: 'absolute', top: 4, right: 4 }} aria-label="Copy setup" onClick={() => copy(snippet)}>
              <Icon name="copy" size={14} />
            </button>
          </div>
          <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => setCreated(null)}>Done</button>
        </div>
      ) : (
        <form onSubmit={create} style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
          <input className="input" aria-label="Token name" placeholder="Name, e.g. Claude Desktop" value={name} maxLength={40} onChange={e => setName(e.target.value)} />
          <button className="btn" disabled={!name.trim()} style={{ whiteSpace: 'nowrap' }}><Icon name="key" size={14} /> Create token</button>
        </form>
      )}

      {tokens?.map(t => (
        <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--line)' }}>
          <Icon name="key" size={14} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="truncate" style={{ fontSize: 13, fontWeight: 500 }}>{t.name}</div>
            <div style={{ fontSize: 11, color: 'var(--subtext)' }}>
              Created {timeAgo(t.createdAt)} · {t.lastUsedAt ? `last used ${timeAgo(t.lastUsedAt)}` : 'never used'}
            </div>
          </div>
          <button type="button" className="btn" style={{ padding: '3px 10px', fontSize: 12 }} onClick={() => revoke(t)}>Revoke</button>
        </div>
      ))}
    </div>
  )
}
