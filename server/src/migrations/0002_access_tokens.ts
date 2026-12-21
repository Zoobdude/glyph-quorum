import type { Migration } from './index.js'

/** Personal access tokens for the MCP server. */
export const accessTokens: Migration = {
  id: '0002_access_tokens',
  sqlite: [
    `CREATE TABLE access_tokens (
      id           TEXT PRIMARY KEY,
      token_hash   TEXT NOT NULL UNIQUE,
      user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      last_used_at INTEGER
    )`,
    `CREATE INDEX access_tokens_user ON access_tokens(user_id)`,
  ],
  postgres: [
    `CREATE TABLE "access_tokens" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" BIGINT NOT NULL,
    "last_used_at" BIGINT,

    CONSTRAINT "access_tokens_pkey" PRIMARY KEY ("id")
)`,
    `CREATE UNIQUE INDEX "access_tokens_token_hash_key" ON "access_tokens"("token_hash")`,
    `CREATE INDEX "access_tokens_user" ON "access_tokens"("user_id")`,
    `ALTER TABLE "access_tokens" ADD CONSTRAINT "access_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
  ],
}
