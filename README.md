<img src="assets/icon.svg" width="64" height="64" alt="">

# ethanloseke.github.io

Personal site of Ethan Allen Loseke: hand-written ink on crinkled construction paper for humans (raw WebGL2 + GLSL 300, zero dependencies), plus plain-text, JSON, and MCP views for AI agents.

## Run

```sh
python3 -m http.server 8080   # then open http://localhost:8080
```

## Editing content (one source, two audiences)

1. Edit **`content/site.json`** (profile, projects, notes, crawler rules, software info). The `_todo` field lists what to fill in once you have it: domain, ORCID iD, MCP endpoint, repo URL.
2. Add writings as markdown in **`content/writings/`**. Copy `_template.md`; files starting with `_` are ignored, and `draft: true` skips a file unless you run `node build.mjs --drafts`.
3. Run **`node build.mjs`** (Node 18+, no dependencies). It prints a TODO list for empty config fields.

| Output | Audience | What it is |
|---|---|---|
| `index.html` | humans + crawlers | Hand-drawn site + static HTML copy of all content + schema.org JSON-LD |
| `writings/<slug>/` | humans + Google Scholar | Lightweight page per writing with citation meta tags and a "Cite this" box |
| `writings/<slug>.md` | agents | The same writing as markdown with front matter |
| `llms.txt` / `llms-full.txt` | agents | Site map / everything as markdown ([llmstxt.org](https://llmstxt.org)) |
| `content.json` | agents / scripts | Structured content with stable ids and ready-made citations |
| `robots.txt` | crawlers | AI search/assistants allowed, AI training crawlers blocked (`agents` in site.json) |
| `sitemap.xml` | crawlers | Generated once `meta.url` is set |
| `CITATION.cff` | GitHub / Zenodo | "Cite this repository" metadata |
| `mcp/` | agents | MCP server (Cloudflare Worker) with search / get_writing / get_citation tools; see [mcp/README.md](mcp/README.md) |

Generated files are committed so the site works as plain static hosting; always edit `content/`, never the outputs.

The page layout lives in `compileBlockStrokes()` inside `index.html`. Phones (< 760px wide) get a narrower "compact" sheet with larger text.

## Visual settings & notes

- **Paper Lab & dog-ear corner:** Disabled for visitors via `ENABLE_PAPER_LAB = false` in `index.html` (the code and alternate paper stocks remain intact; flip to `true` to bring it back).
- **Lighting & contrast (Option B, active):** Shading runs in linear light (`ambientCol = 0.80`, `lightCol * 0.85`, `lightElev = 0.38`, `atten k = 0.22`, `vig = 0.08`, filmic `0.08`), keeping kraft `#c9ab81` and inks unchanged while holding lamp-to-corner falloff under 1.5:1 (IES ≤ 3:1) and body blue-pen contrast ≥ 4.7:1 (WCAG AA) even in crease shadows.
- **Future higher-contrast option (Option D):** If you ever want AA contrast even for red accent and muted labels (pen ~6–7:1, marker ~10–13.6:1), lighten kraft to `#d9c39f`, darken inks to pen `#12203f` / accent `#801d18` / muted `#2c3545`, and set shader `ambientCol = vec3(0.82, 0.825, 0.84)` and `lightCol = vec3(1.06, 0.99, 0.90) * 0.78`.
