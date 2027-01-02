<img src="client/public/logo.svg" width="72" alt="Folio logo">

# Folio

Collaborative editing for [Typst](https://typst.app), self-hosted. Sign in, create documents, share them with people or by link, and write together with a live PDF preview in the browser.

Folio runs with Docker.

## Quick start

You need Docker with Compose.

```bash
git clone https://github.com/Zoobdude/glyph-quorum.git folio
cd folio
docker compose up -d --build
```

Open `http://localhost:3000`.

### First-run setup

A new server shows a setup wizard instead of the sign-in page:

1. **Administrator**: the first account, with full access to the admin centre.
2. **Server settings**: a name for the server and who can sign up: *invite only* (recommended), *anyone*, or *closed*.

> **Complete setup before exposing a new server to others.** Until the first account exists, anyone who can reach the server can create it and become its administrator.

Everything can be changed afterwards under **Admin centre** in the account menu.

## Features

**Documents**
- **File manager**: My documents, Shared with me, Recent, Starred and Trash, with first-page previews, search, sorting, and grid or list layouts
- **Folders**: sort your own documents into folders, and folders within folders, by dragging or with **Move to folder…**. They are private to you and change nothing about sharing. Deleting one keeps what is in it
- **Templates**: Blank, Article, Report, Letter or Meeting notes, or import existing `.typ` files (drag and drop works)
- **Version history**: every stretch of editing is saved as a version. See what each one changed or the pages it made, name the important ones, copy them, or restore one, which can itself be undone. For editors only. Older versions are thinned out to one an hour after two days and one a day after two months; named ones are kept. Images are not part of versions

**Collaboration**
- **Accounts**: email and password sign-in; your name and cursor colour follow you everywhere
- **Sharing**: add people by email as *Editor* or *Viewer*, or turn on link sharing for anyone signed in. Changes to access apply immediately
- **Live editing**: see every collaborator's cursor in real time
- **Comments and Track Changes**: inline comments, and suggested edits that can be accepted or rejected
- **Spell check**: tap or click an underlined word to correct it or add it to the dictionary. In UK (the default), US, Australian or Canadian English, chosen per user in Account settings, with a dictionary for each document, shared by everyone who edits it (**Tools → Dictionary**)
- **Admin centre**: manage users, create invite links, choose who can sign up, and review an activity log

**Writing**
- **Live preview**: compiles on the server as you type; click anywhere in the preview to jump to that place in the source, and the preview follows the part you are editing (**Tools → Preview follows cursor**)
- **Package updates**: opening a document that imports [Typst Universe](https://typst.app/universe) packages checks in the background for newer versions. They are tried out before the document is changed, and only when you ask. The server fetches the package list itself, so which packages you use is not shared
- **Files**: upload images and `.bib` files, drag or paste images straight into the editor, where they become numbered figures ready for a caption, and rename files with references in the source updated for you
- **Reference library**: a personal library you can cite from any document
- **Citations**: any of Typst's built-in bibliography styles (Harvard by default), chosen per document
- **Slash commands**: type `/` for headings, lists, tables, images, math, code blocks and more
- **Dark mode**, and **export** to `.typ` or PDF
- **AI assistants**: connect Claude or any MCP client to proofread and edit, with its changes arriving as suggestions to review

## Configuration

Set these in your shell, or in a `.env` file next to `docker-compose.yml`, then run `docker compose up -d` again.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port Folio is published on |
| `DATABASE_URL` | *(unset: SQLite)* | `postgresql://user:pass@host:5432/db` to use your own PostgreSQL server |
| `ALLOW_REGISTRATION` | `true` | Initial sign-up default (`false` = invite only). Afterwards use **Admin centre → Settings** |
| `TRUST_PROXY` | `loopback, linklocal, uniquelocal` | Which proxies may set `X-Forwarded-*` ([Express syntax](https://expressjs.com/en/guide/behind-proxies.html)) |
| `ALLOWED_ORIGINS` | *(none)* | Extra comma-separated origins allowed to call the API, if your proxy rewrites the host |

## Database

Folio uses **SQLite** by default, stored in the `folio-data` volume. It needs no setup and suits most servers.

It can use **PostgreSQL** (12 or later) instead. To run one alongside Folio, put a password in `.env` and add the overlay file:

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d --build
```

Use both `-f` options on every later `docker compose` command, or add `COMPOSE_FILE=docker-compose.yml:docker-compose.postgres.yml` to `.env`.

To use a PostgreSQL server you already run, set `DATABASE_URL` and skip the overlay.

- The schema is created and upgraded automatically when Folio starts.
- Switching from SQLite to PostgreSQL does not move existing data.
- Run one Folio container per database: live editing sessions are held in memory.

## Running it

```bash
docker compose logs -f          # logs
docker compose restart          # restart
docker compose down             # stop (data is kept)
git pull --ff-only && docker compose up -d --build   # update
```

The container restarts automatically after a reboot.

**HTTPS.** Run Folio behind a reverse proxy or tunnel for anything beyond local use. Point it at port 3000; live editing switches to `wss://` automatically.

**Backups.** Uploaded files, and the SQLite database, are in the `folio_folio-data` volume:

```bash
docker compose stop
docker run --rm -v folio_folio-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/folio-data.tgz -C /data .
docker compose start
```

With PostgreSQL, back up the database too:

```bash
docker compose exec postgres pg_dump -U folio folio > folio.sql
```

**Locked out?** Make an account an administrator (safe while Folio is running):

```bash
docker compose exec -u node folio node dist/cli.js someone@example.com
```

## Reference library

Each user has a private library under **Reference library** in the account menu. In any document, `@Smith2020` renders as "Smith (2020)" and `[@Smith2020]` as "(Smith, 2020)", and a bibliography is appended automatically.

- Citations are looked up in the libraries of the document's **owner and the editors it is shared with**, owner first, so every collaborator sees the same result.
- Only the entries a document cites are used; the rest of a library stays out of the document. Anyone who can edit the document can cite, and so see, an entry whose key they know; viewers cannot.
- A `.bib` file uploaded to a document takes priority over library entries with the same key.
- Each document can switch the library off.
- Add a reference from a link or a DOI: Folio reads the title, author, date and website from the page and shows them for you to check. In a document, type `/cite` (or use **Refs → Cite or add**) and paste the link to add and cite it in one go; if the cursor is on a link in the text, that link is used and replaced by the citation.
- DOI lookup contacts Crossref and DataCite from the server, and link lookup opens the page itself. Only pages on the public internet are opened, never addresses on the server's own network. Some websites turn away automated visitors; the link is still filled in and the rest can be typed. Without internet access, add references by hand or by import.

## AI assistants (MCP)

Folio includes an [MCP](https://modelcontextprotocol.io) server at `/mcp`, so Claude Code, Claude Desktop, or any MCP client can work on your documents. Folio runs no AI model itself and needs no API key: the assistant runs in your client.

1. Open **Account settings** from the account menu and create a token under **AI assistants**.
2. Follow the setup shown for your client. For Claude Code:
   ```bash
   claude mcp add --transport http folio https://folio.example.com/mcp \
     --header "Authorization: Bearer folio_…"
   ```
   Claude Desktop connects through [`mcp-remote`](https://www.npmjs.com/package/mcp-remote); the settings page gives the config to paste.
3. Ask, for example, "proofread my Quarterly report in Folio". The `proofread` and `improve_writing` prompts are ready-made versions of that request.

| Tool | What it does |
|---|---|
| `list_documents`, `read_document` | Find documents and read their source, open comments and pending suggestions |
| `suggest_changes` | Propose edits as tracked changes, one per changed word or phrase, each with an optional note. You accept or reject them in the **Changes** panel |
| `edit_document` | Change the text directly, when you ask the assistant to make the changes itself |
| `add_comment` | Leave a comment on a passage |
| `check_document` | Compile with Typst and report errors |
| `create_document` | Start a new document, e.g. a draft |

The assistant acts as you: it can open the documents you can, and change only those you can edit. Its changes, comments and versions are labelled with the token's name (e.g. "Claude (Ann)"), and appear live for anyone with the document open. Revoke a token in Account settings at any time.

## Security

- Passwords are hashed with scrypt and a per-password salt. Sessions are random tokens in `HttpOnly`, `SameSite=Lax` cookies (also `Secure` over HTTPS); only a hash is stored.
- Every API call and live connection is authorised per document on the server. Viewers are read-only at the protocol level.
- Cross-site requests and WebSocket connections are rejected; sign-in, sign-up, setup, compiling and uploads are rate limited.
- Personal access tokens (for `/mcp`) are random and stored only as a hash. Changing or resetting the account's password, disabling it, or signing it out everywhere also revokes its tokens.
- Signing out closes that session's live connections, and changing a password signs out every other device. Disabling an account or resetting its password signs it out everywhere. The last administrator cannot be removed.
- A strict Content-Security-Policy is sent with every response, and uploaded files are served sandboxed.
- Typst's file access is confined to the document's folder, with a time limit and bounded concurrency shared fairly between users. If memory runs out, the compile is stopped rather than the server.
- People who open a document through its link do not see anyone's email address, and viewers can only see references the document cites.
- The container runs as an unprivileged user.

## Development

```bash
docker compose -f docker-compose.dev.yml up -d --build
docker compose -f docker-compose.dev.yml logs -f
```

Open `http://localhost:5173`. The source is mounted into the container with hot reload, and the Vite dev server proxies the API and WebSocket to the server on port 3000.

- Data is kept in `server/data`. To develop against PostgreSQL, set `DATABASE_URL` before starting.
- The data model is in `server/prisma/schema.prisma`; see [`server/src/migrations/README.md`](server/src/migrations/README.md) before changing it.
- The product name is in `client/src/lib/brand.ts`.

## Credits

Folio is based on [Glyph Quorum](https://github.com/XWBarton/glyph-quorum) by XWBarton. If you find it useful, you can [support the original author](https://ko-fi.com/X8X21WPZ2R).
