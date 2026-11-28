import { db, now, ms } from './db.js'
import type { User } from './auth.js'

const KEEP = 5000

/** Record an administrative action (who did what, to whom). */
export async function audit(actor: Pick<User, 'id' | 'name'> | null, action: string, detail = ''): Promise<void> {
  await db.auditEntry.create({ data: { at: now(), actorId: actor?.id ?? null, actorName: actor?.name ?? 'System', action, detail: detail.slice(0, 500) } })
  const cutoff = await db.auditEntry.findFirst({ orderBy: { id: 'desc' }, skip: KEEP, select: { id: true } })
  if (cutoff) await db.auditEntry.deleteMany({ where: { id: { lte: cutoff.id } } })
}

export async function recentAudit(limit = 100) {
  const rows = await db.auditEntry.findMany({
    orderBy: { id: 'desc' }, take: Math.min(500, Math.max(1, limit)),
    select: { id: true, at: true, actorName: true, action: true, detail: true },
  })
  return rows.map(r => ({ ...r, at: ms(r.at) }))
}
