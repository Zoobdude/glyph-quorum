import type { Migration } from './index.js'

/** Which language's spelling each user wants their documents checked against. */
export const spellLanguage: Migration = {
  id: '0005_spell_language',
  sqlite: [`ALTER TABLE users ADD COLUMN spell_language TEXT NOT NULL DEFAULT 'en-GB'`],
  postgres: [`ALTER TABLE "users" ADD COLUMN "spell_language" TEXT NOT NULL DEFAULT 'en-GB'`],
}
