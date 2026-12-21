import type { Migration } from './index.js'

/** Drafts (new documents nobody has changed yet) and users' own templates. */
export const draftsTemplates: Migration = {
  id: '0003_drafts_templates',
  sqlite: [
    `ALTER TABLE documents ADD COLUMN draft INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE documents ADD COLUMN template INTEGER NOT NULL DEFAULT 0`,
  ],
  postgres: [
    `ALTER TABLE "documents" ADD COLUMN "draft" BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE "documents" ADD COLUMN "template" BOOLEAN NOT NULL DEFAULT false`,
  ],
}
