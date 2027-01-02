import type { Migration } from './index.js'

/** Versions get names, all of their authors, the settings they were made with, and where a restored one came from. */
export const versionHistory: Migration = {
  id: '0004_version_history',
  sqlite: [
    `ALTER TABLE doc_versions ADD COLUMN started_at INTEGER`,
    `ALTER TABLE doc_versions ADD COLUMN authors TEXT`,
    `ALTER TABLE doc_versions ADD COLUMN name TEXT`,
    `ALTER TABLE doc_versions ADD COLUMN citation_style TEXT`,
    `ALTER TABLE doc_versions ADD COLUMN use_library INTEGER`,
    `ALTER TABLE doc_versions ADD COLUMN restored_from INTEGER`,
    `ALTER TABLE doc_versions ADD COLUMN size INTEGER NOT NULL DEFAULT 0`,
    `UPDATE doc_versions SET size = LENGTH(content)`,
  ],
  postgres: [
    `ALTER TABLE "doc_versions" ADD COLUMN "started_at" BIGINT,
      ADD COLUMN "authors" TEXT,
      ADD COLUMN "name" TEXT,
      ADD COLUMN "citation_style" TEXT,
      ADD COLUMN "use_library" BOOLEAN,
      ADD COLUMN "restored_from" BIGINT,
      ADD COLUMN "size" INTEGER NOT NULL DEFAULT 0`,
    `UPDATE "doc_versions" SET "size" = LENGTH("content")`,
  ],
}
