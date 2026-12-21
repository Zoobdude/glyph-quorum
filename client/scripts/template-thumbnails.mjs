// Renders the first page of each template in src/templates to public/templates/<id>.png,
// for the "Start a new document" strip. Needs the typst CLI on PATH (or TYPST=/path/to/typst).
// Fonts are limited to Typst's bundled ones, as in the Docker image.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'src', 'templates')
const out = join(root, 'public', 'templates')
const typst = process.env.TYPST ?? 'typst'
mkdirSync(out, { recursive: true })

for (const file of readdirSync(src).filter(f => f.endsWith('.typ'))) {
  const id = file.slice(0, -4)
  execFileSync(typst, ['compile', '--ignore-system-fonts', '--pages', '1', '--ppi', '36',
    join(src, file), join(out, `${id}.png`)], { stdio: 'inherit' })
  console.log(`templates/${id}.png`)
}
