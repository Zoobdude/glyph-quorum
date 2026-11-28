// Generates both Prisma clients from prisma/schema.prisma:
//   src/generated/sqlite    (the schema as written)
//   src/generated/postgres  (provider and output swapped)
// Extra arguments are passed to every `prisma` invocation, e.g. `node scripts/prisma.mjs validate`.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'prisma', 'schema.prisma')
const postgres = join(root, 'prisma', '.generated', 'postgres.prisma')

const schema = readFileSync(source, 'utf8')
const swapped = schema
  .replace('provider = "sqlite"', 'provider = "postgresql"')
  .replace('output       = "../src/generated/sqlite"', 'output       = "../../src/generated/postgres"')
if (swapped === schema || !swapped.includes('provider = "postgresql"') || !swapped.includes('generated/postgres')) {
  throw new Error('prisma/schema.prisma no longer matches what scripts/prisma.mjs expects to rewrite')
}
mkdirSync(dirname(postgres), { recursive: true })
writeFileSync(postgres, `// Generated from ../schema.prisma by scripts/prisma.mjs. Do not edit.\n${swapped}`)
// Lets `prisma migrate diff` run against a scratch database (see src/migrations/README.md).
writeFileSync(join(dirname(postgres), 'diff.config.ts'),
  "import { defineConfig } from 'prisma/config'\n" +
  "// DIFF_URL: a scratch database. The schema is the PostgreSQL one unless DIFF_URL is a file: URL.\n" +
  "const sqlite = process.env.DIFF_URL?.startsWith('file:')\n" +
  "export default defineConfig({ schema: sqlite ? '../schema.prisma' : 'postgres.prisma', datasource: { url: process.env.DIFF_URL! } })\n")

const cli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const command = process.argv.slice(2).length ? process.argv.slice(2) : ['generate']
for (const file of [source, postgres]) {
  execFileSync(process.execPath, [cli, ...command, '--schema', file], { stdio: 'inherit', cwd: root, env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' } })
}
