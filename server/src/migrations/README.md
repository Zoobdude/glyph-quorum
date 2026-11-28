# Database migrations

Folio runs on SQLite (the default) or PostgreSQL. The data model lives in
`prisma/schema.prisma`; the migrations in this folder create and change the
actual tables, and run automatically when the server starts (each one once,
recorded in the `schema_migrations` table).

## Changing the schema

1. Edit `prisma/schema.prisma`, then run `npm -w server run prisma:generate`.
2. Generate the SQL for each database. From `server/`, point `DIFF_URL` at a
   scratch database that the *current* server version has already migrated
   (start the server against it once):
   ```bash
   DIFF_URL=file:/tmp/scratch.db npx prisma migrate diff --config prisma/.generated/diff.config.ts \
     --from-config-datasource --to-schema prisma/schema.prisma --script
   DIFF_URL=postgresql://user:pass@localhost/scratch npx prisma migrate diff --config prisma/.generated/diff.config.ts \
     --from-config-datasource --to-schema prisma/.generated/postgres.prisma --script
   ```
3. Add `NNNN_name.ts` here with a `sqlite` and a `postgres` list of statements,
   and append it to `MIGRATIONS` in `index.ts`.
4. Check there is no drift: the PostgreSQL command above, run against a database
   migrated by the new version, should print an empty script.

Never edit a migration that has been released. Servers that already applied it
will not run it again.
