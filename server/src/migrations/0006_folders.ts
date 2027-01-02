import type { Migration } from './index.js'

/** Folders for each user's own documents. */
export const folders: Migration = {
  id: '0006_folders',
  sqlite: [
    `CREATE TABLE folders (
      id         TEXT PRIMARY KEY,
      owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id  TEXT REFERENCES folders(id) ON DELETE SET NULL,
      name       TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )`,
    `CREATE INDEX folders_owner ON folders(owner_id)`,
    `ALTER TABLE documents ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL`,
    `CREATE INDEX documents_folder ON documents(folder_id)`,
  ],
  postgres: [
    `CREATE TABLE "folders" (
      "id" TEXT NOT NULL,
      "owner_id" TEXT NOT NULL,
      "parent_id" TEXT,
      "name" TEXT NOT NULL,
      "created_at" BIGINT NOT NULL,
      CONSTRAINT "folders_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE INDEX "folders_owner" ON "folders"("owner_id")`,
    `ALTER TABLE "documents" ADD COLUMN "folder_id" TEXT`,
    `CREATE INDEX "documents_folder" ON "documents"("folder_id")`,
    `ALTER TABLE "folders" ADD CONSTRAINT "folders_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "folders" ADD CONSTRAINT "folders_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "folders"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    `ALTER TABLE "documents" ADD CONSTRAINT "documents_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
  ],
}
