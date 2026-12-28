# MCP server

Lets AI agents (Claude, ChatGPT, Cursor, custom agents…) query this site through the
[Model Context Protocol](https://modelcontextprotocol.io) instead of scraping it.

- **Read-only.** It only serves the bundle `build.mjs` generates (`content.generated.js`), with no secrets, database or writes.
- **Zero dependencies.** A single Cloudflare Worker (free tier is plenty).
- **Transport:** Streamable HTTP, JSON-RPC 2.0 at `POST /mcp`.

| Tool | What it does |
|---|---|
| `get_profile` | Bio, intro, GitHub / ORCID / Zenodo links |
| `search` | Ranked keyword search across projects, full writing text, notes, profiles |
| `list_projects` / `get_project` | Projects with summaries, tags, links |
| `list_writings` / `get_writing` | Papers and notes; full markdown or summary |
| `get_citation` | BibTeX or APA for any writing, or `site` for the software itself |

Resources: `site://llms-full.txt`, `site://content.json`, `writing://<id>`.

## Test locally

```sh
node build.mjs            # from the repo root: regenerates mcp/content.generated.js
node mcp/test.mjs         # protocol test suite
node mcp/test.mjs --serve # http://localhost:8787/mcp for an MCP client or inspector
```

## Deploy (when you're ready)

```sh
cd mcp
npx wrangler login        # one-time, opens the browser
npx wrangler deploy       # prints https://ethan-loseke-mcp.<subdomain>.workers.dev
```

Then put the endpoint (with `/mcp`) in `content/site.json` → `meta.mcpUrl` and run
`node build.mjs`. It's advertised in `llms.txt`, `content.json` and the page footer.
Re-run `npx wrangler deploy` whenever you publish new content.

To use your own domain (e.g. `mcp.yourdomain.com`), uncomment `routes` in `wrangler.toml`.

## Connecting a client

Most MCP clients accept a remote server URL directly, for example in Claude: Settings → Connectors →
Add custom connector → paste `https://…/mcp`.
