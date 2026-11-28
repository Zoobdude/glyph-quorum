/**
 * Recovery tool for when nobody can reach the admin centre:
 *   npm -w server run make-admin -- someone@example.com
 * Safe to run while the server is up. Uses the same DATABASE_URL as the server.
 */
import { db } from './db.js'

async function main() {
  const email = process.argv[2]
  if (!email) { console.error('Usage: npm -w server run make-admin -- <email>'); process.exit(1) }
  const { count } = await db.user.updateMany({ where: { email: email.toLowerCase() }, data: { role: 'admin', disabledAt: null } })
  console.log(count ? `${email} is now an administrator.` : `No account found for ${email}.`)
  await db.$disconnect()
  process.exit(count ? 0 : 1)
}
main().catch(e => { console.error(e); process.exit(1) })
