import express, { Router, type Request, type Response } from 'express'
import * as Y from 'yjs'
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { userFromToken, type User } from '../auth.js'
import { ID_RE, newId } from '../db.js'
import { allow, HttpError } from '../security.js'
import { getAccess, listDocuments, createDocument, cleanTitle, RANK, type Role, type DocRow } from '../documents.js'
import { readDocument, editDocument } from '../hocuspocus.js'
import { compileTypst, BUSY } from '../compiler.js'
import { MAX_CONTENT } from '../routes/common.js'
import { ToolError, planEdits, resultLength, locate, position, offsetOf, numberLines, summarise, type PlannedEdit } from './text.js'

/**
 * The MCP server, at /mcp. It lets an AI assistant (Claude Desktop, Claude Code, or
 * any other MCP client) read the documents its user can open, leave comments and
 * suggestions for review, and edit directly when asked. Clients sign in with a
 * personal access token from Account settings, sent as "Authorization: Bearer …".
 *
 * Stateless Streamable HTTP: every POST gets a fresh server bound to the token's
 * user, so nothing is kept between requests.
 */

/** Marks everything an assistant does, so people can tell it apart from their collaborators. */
const AI_COLOR = '#9333ea'

/** Shapes stored in the shared document; must match client/src/hooks/useCollab.ts. */
interface Change {
  id: string; author: string; authorColor: string; summary: string; timestamp: number; origin: string
  kind?: 'insert' | 'delete'; status?: 'pending' | 'accepted' | 'rejected'; text?: string
  relStart?: unknown; relEnd?: unknown; note?: string
}
interface Comment {
  id: string; text: string; author: string; authorColor: string; createdAt: number; resolved: boolean
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
}

const INSTRUCTIONS = `Folio is a collaborative editor for documents written in Typst markup.
Documents are shared with other people, who may be editing at the same time.

- Call read_document before changing a document, and quote text exactly as it shows it (without the line numbers).
- Use suggest_changes for proofreading, copy-editing and any change the author should review. Each suggestion appears as a tracked change they can accept or reject; give a short note explaining non-obvious ones.
- Use edit_document only when the user asks you to make the changes yourself, or for a rewrite they requested. It changes the text immediately (it can still be undone from version history).
- Use add_comment for questions and for feedback that is not a concrete edit.
- Keep Typst markup working: do not change code (#…), math ($…$), labels (<…>), references (@…) or raw blocks unless asked. After larger edits, call check_document.`

const role = (r: Role) => (r === 'owner' ? 'owner' : r === 'editor' ? 'editor' : 'viewer (read only)')

export function mcpRouter(): Router {
  const router = Router()
  router.all('/mcp', express.json({ limit: '4mb' }), (req, res) => {
    handle(req, res).catch(e => {
      console.error('[folio] MCP request failed:', e)
      if (!res.headersSent) res.status(500).json(rpcError(-32603, 'Internal error'))
    })
  })
  return router
}

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null })

function tooMany(res: Response): void {
  res.setHeader('Retry-After', 60)
  res.status(429).json(rpcError(-32000, 'Too many requests — wait a minute and try again.'))
}

async function handle(req: Request, res: Response): Promise<void> {
  // Per address, before the token is looked up, like the rest of the API.
  if (!allow(`mcp-ip:${req.ip}`, 900, 60_000)) { tooMany(res); return }
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1]
  const auth = bearer ? await userFromToken(bearer) : null
  if (!auth) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="Folio"')
    res.status(401).json(rpcError(-32001, 'Send a Folio access token as "Authorization: Bearer <token>". Create one in Account settings.'))
    return
  }
  if (req.method !== 'POST') {
    // Stateless: there are no server-initiated streams to open (GET) or sessions to end (DELETE).
    res.setHeader('Allow', 'POST')
    res.status(405).json(rpcError(-32000, 'Method not allowed'))
    return
  }
  if (!allow(`mcp:${auth.user.id}`, 240, 60_000)) {
    tooMany(res)
    return
  }
  const server = buildServer(auth.user, auth.tokenName)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { void transport.close(); void server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}

// ── Tools ────────────────────────────────────────────────────────────────────

const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] })

/** Run a tool, turning expected failures into messages the assistant can act on. */
async function run(fn: () => Promise<string>): Promise<CallToolResult> {
  try {
    return text(await fn())
  } catch (e) {
    if (e instanceof ToolError || e instanceof HttpError) return { ...text(e.message), isError: true }
    console.error('[folio] MCP tool failed:', e)
    return { ...text('Something went wrong on the server.'), isError: true }
  }
}

const docId = z.string().describe('The document id, from list_documents.')

function buildServer(user: User, tokenName: string): McpServer {
  const server = new McpServer({ name: 'folio', version: '1.0.0' }, { instructions: INSTRUCTIONS })
  /** Shown as the author of every change, comment and version the assistant makes. */
  const agent = `${tokenName} (${user.name})`

  /** The document, if this user holds at least `min` on it. Unknown and forbidden look the same. */
  async function open(id: string, min: Role = 'viewer'): Promise<{ doc: DocRow; role: Role }> {
    const found = ID_RE.test(id) ? await getAccess(user.id, id) : null
    if (!found) throw new ToolError('Document not found. Use list_documents to find its id.')
    if (RANK[found.role] < RANK[min]) throw new ToolError(`You only have ${role(found.role)} access to this document, so you cannot change it.`)
    if (min !== 'viewer' && found.doc.trashedAt) throw new ToolError('This document is in the trash. Restore it in Folio first.')
    return found
  }

  /** Apply edits to the live document, so everyone with it open sees them at once. */
  const change = (id: string, fn: (doc: Y.Doc) => void) => editDocument(id, { ...user, name: agent, color: AI_COLOR }, fn, { agent: true })

  server.registerTool('list_documents', {
    title: 'List documents',
    description: 'List the documents you can open: your own and those shared with you, most recently changed first.',
    inputSchema: { view: z.enum(['all', 'mine', 'shared', 'starred', 'recent']).default('all').describe('Which documents to list.') },
    annotations: { readOnlyHint: true },
  }, ({ view }) => run(async () => {
    const docs = view === 'all'
      ? [...await listDocuments(user.id, 'mine'), ...await listDocuments(user.id, 'shared')].sort((a, b) => b.updatedAt - a.updatedAt)
      : await listDocuments(user.id, view)
    if (!docs.length) return 'No documents.'
    return docs.map(d => `${d.id}  ${JSON.stringify(d.title)}  ${role(d.role)}${d.role === 'owner' ? '' : `, owned by ${d.ownerName}`}, changed ${new Date(d.updatedAt).toISOString()}`).join('\n')
  }))

  server.registerTool('read_document', {
    title: 'Read a document',
    description: 'Read a document\'s Typst source, with its open comments and the suggestions still waiting for review.',
    inputSchema: {
      document_id: docId,
      line_numbers: z.boolean().default(true).describe('Prefix each line with its number. The numbers are not part of the text: never include them when quoting.'),
    },
    annotations: { readOnlyHint: true },
  }, ({ document_id, line_numbers }) => run(async () => {
    const { doc, role: r } = await open(document_id)
    const { content, state } = await readDocument(doc.id)
    const ydoc = new Y.Doc()
    if (state) Y.applyUpdate(ydoc, state)
    const comments = ydoc.getArray<Comment>('comments').toArray().filter(c => !c.resolved)
    const pending = ydoc.getArray<Change>('changes').toArray().filter(c => c.status === 'pending')
    ydoc.destroy()

    const out = [`Title: ${doc.title}`, `Your access: ${role(r)}`, `Format: Typst markup`, '', '--- content ---', line_numbers ? numberLines(content) : content, '--- end of content ---']
    if (comments.length) {
      out.push('', `Open comments (${comments.length}):`)
      for (const c of comments) {
        const quoted = content.slice(offsetOf(content, c.range.startLineNumber, c.range.startColumn), offsetOf(content, c.range.endLineNumber, c.range.endColumn))
        out.push(`- ${c.author}, line ${c.range.startLineNumber}${quoted ? ` on ${JSON.stringify(quoted.slice(0, 120))}` : ''}: ${c.text}`)
      }
    }
    if (pending.length) out.push('', `${pending.length} suggested change(s) are waiting for review in the Changes panel.`)
    return out.join('\n')
  }))

  const editSchema = z.object({
    find: z.string().min(1).describe('Exact text to replace, copied from the document. Quote enough to be unique.'),
    replace: z.string().describe('The new text. Empty to delete.'),
    occurrence: z.number().int().min(1).optional().describe('Which occurrence of find to change (1 = first), when it is not unique.'),
  })

  server.registerTool('suggest_changes', {
    title: 'Suggest changes',
    description: 'Propose edits as tracked changes, for the author to accept or reject in the Changes panel. '
      + 'Use this for proofreading, copy-editing and any change the author should review. Every find is matched '
      + 'against the document as it is now (not after the other edits), and only the words that differ are marked.',
    inputSchema: {
      document_id: docId,
      changes: z.array(editSchema.extend({
        note: z.string().max(300).optional().describe('Why, in a few words, e.g. "subject-verb agreement". Shown to the author.'),
      })).min(1).max(200),
    },
    annotations: { destructiveHint: false, idempotentHint: false },
  }, ({ document_id, changes }) => run(async () => {
    const { doc } = await open(document_id, 'editor')
    let made = 0
    await change(doc.id, ydoc => {
      const yText = ydoc.getText('content')
      const current = yText.toString()
      const plan = planEdits(current, changes).map(p => ({ ...p, note: changes[p.source].note?.trim() || undefined }))
      if (resultLength(current, plan) > MAX_CONTENT) throw new ToolError('The document would be too large.')
      const relPos = (i: number) => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(yText, i))
      const entries: Change[][] = []
      // Back to front, so earlier offsets stay valid.
      for (const p of [...plan].reverse()) {
        if (p.remove) yText.delete(p.index, p.remove.length)
        if (p.insert) yText.insert(p.index, p.insert)
        const base = { author: agent, authorColor: AI_COLOR, timestamp: Date.now(), origin: 'mcp', status: 'pending' as const, ...(p.note && { note: p.note }) }
        const pair: Change[] = []
        if (p.remove) pair.push({ ...base, id: newId(), kind: 'delete', summary: summarise('-', p.remove), text: p.remove, relStart: relPos(p.index), relEnd: relPos(p.index) })
        if (p.insert) pair.push({ ...base, id: newId(), kind: 'insert', summary: summarise('+', p.insert), relStart: relPos(p.index), relEnd: relPos(p.index + p.insert.length) })
        entries.unshift(pair)
      }
      ydoc.getArray<Change>('changes').push(entries.flat())
      made = plan.length
    })
    return made
      ? `Suggested ${made} change(s). They are waiting for the author's review in the Changes panel.`
      : 'Nothing to suggest: every replacement matched the existing text.'
  }))

  server.registerTool('edit_document', {
    title: 'Edit a document',
    description: 'Change the text directly, without review. Only use this when the user asked you to make the changes '
      + 'yourself; otherwise use suggest_changes. Give either edits (find and replace) or the complete new content.',
    inputSchema: {
      document_id: docId,
      edits: z.array(editSchema).min(1).max(200).optional().describe('Replacements, each matched against the document as it is now.'),
      content: z.string().optional().describe('The complete new document, for a full rewrite. Only the parts that differ are changed.'),
      summary: z.string().max(200).describe('What you changed, in a few words, for the document history.'),
    },
    annotations: { destructiveHint: true, idempotentHint: false },
  }, ({ document_id, edits, content, summary }) => run(async () => {
    if ((edits === undefined) === (content === undefined)) throw new ToolError('Give either edits or content, not both.')
    const { doc } = await open(document_id, 'editor')
    let plan: PlannedEdit[] = []
    await change(doc.id, ydoc => {
      const yText = ydoc.getText('content')
      const current = yText.toString()
      plan = edits ? planEdits(current, edits)
        : current ? planEdits(current, [{ find: current, replace: content! }])
        : content ? [{ index: 0, remove: '', insert: content, source: 0 }] : []
      if (resultLength(current, plan) > MAX_CONTENT) throw new ToolError('The document would be too large.')
      for (const p of [...plan].reverse()) {
        if (p.remove) yText.delete(p.index, p.remove.length)
        if (p.insert) yText.insert(p.index, p.insert)
      }
      if (!plan.length) return
      const inserted = plan.map(p => p.insert).join(' ')
      const removed = plan.reduce((n, p) => n + p.remove.length, 0)
      ydoc.getArray<Change>('changes').push([{
        id: newId(), author: agent, authorColor: AI_COLOR, timestamp: Date.now(), origin: 'mcp', note: summary,
        summary: [inserted && summarise('+', inserted), removed && `-${removed} chars`].filter(Boolean).join('  '),
      }])
    })
    return plan.length ? `Made ${plan.length} edit(s).` : 'Nothing changed: the new text matched the existing text.'
  }))

  server.registerTool('add_comment', {
    title: 'Add a comment',
    description: 'Leave a comment on a passage, for questions or feedback that is not a concrete edit.',
    inputSchema: {
      document_id: docId,
      quote: z.string().min(1).describe('The exact passage the comment is about.'),
      occurrence: z.number().int().min(1).optional().describe('Which occurrence of quote, when it is not unique.'),
      comment: z.string().min(1).max(2000),
    },
    annotations: { destructiveHint: false },
  }, ({ document_id, quote, occurrence, comment }) => run(async () => {
    const { doc } = await open(document_id, 'editor')
    await change(doc.id, ydoc => {
      const content = ydoc.getText('content').toString()
      const at = locate(content, quote, occurrence)
      const start = position(content, at), end = position(content, at + quote.length)
      ydoc.getArray<Comment>('comments').push([{
        id: newId(), text: comment, author: agent, authorColor: AI_COLOR, createdAt: Date.now(), resolved: false,
        range: { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column },
      }])
    })
    return 'Comment added.'
  }))

  server.registerTool('check_document', {
    title: 'Check a document compiles',
    description: 'Compile the document with Typst and report any errors, e.g. after editing it.',
    inputSchema: { document_id: docId },
    annotations: { readOnlyHint: true },
  }, ({ document_id }) => run(async () => {
    const { doc } = await open(document_id)
    // The same allowances as in the app.
    if (!allow(`compile:${user.id}`, 90, 60_000)) throw new ToolError(BUSY)
    const { content, citationStyle, useLibrary } = await readDocument(doc.id)
    const result = await compileTypst({ docId: doc.id, content, citationStyle, useLibrary, userId: user.id })
    if (result.ok) return 'The document compiles without errors.'
    if (result.error === BUSY) throw new ToolError(BUSY)
    return `Typst reported errors:\n${result.error}`
  }))

  server.registerTool('create_document', {
    title: 'Create a document',
    description: 'Create a new document of your own, e.g. for a draft. Content is Typst markup.',
    inputSchema: { title: z.string().min(1).max(120), content: z.string().max(MAX_CONTENT) },
    annotations: { destructiveHint: false },
  }, ({ title, content }) => run(async () => {
    if (!allow(`create:${user.id}`, 120, 3600_000)) throw new ToolError('Too many new documents in the last hour. Try again later.')
    const id = await createDocument(user.id, cleanTitle(title), content.replace(/\r\n/g, '\n'))
    return `Created document ${id}.`
  }))

  // ── Prompts: ready-made requests the user can pick in their client ─────────

  const promptArgs = { document_id: z.string().describe('The document id, from list_documents.') }

  server.registerPrompt('proofread', {
    title: 'Proofread a document',
    description: 'Fix spelling, grammar and punctuation as suggestions for review.',
    argsSchema: promptArgs,
  }, ({ document_id }) => prompt(`Proofread Folio document ${document_id}. Read it with read_document, then use suggest_changes to propose fixes for spelling, grammar, punctuation and typos. Keep each change as small as possible, keep the author's voice and spelling conventions (e.g. British or American English), and leave Typst markup alone. Add a short note to any change that is not obvious. Finish with a one-paragraph summary of what you found.`))

  server.registerPrompt('improve_writing', {
    title: 'Improve the writing',
    description: 'Suggest clearer, tighter wording, optionally towards a goal.',
    argsSchema: { ...promptArgs, goal: z.string().optional().describe('e.g. "more concise", "friendlier tone", "for a general audience"') },
  }, ({ document_id, goal }) => prompt(`Improve the writing in Folio document ${document_id}${goal ? `, with this goal: ${goal}` : ''}. Read it with read_document. Use suggest_changes for wording changes, each with a short note saying why, and add_comment for structural feedback that is not a concrete edit. Keep the meaning and the Typst markup intact.`))

  return server
}

const prompt = (body: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: body } }] })

