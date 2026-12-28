#!/usr/bin/env node
/**
 * build.mjs: one content source, two audiences. Zero dependencies (Node 18+).
 *
 *   content/site.json + content/writings/*.md
 *     ──►  index.html                 hand-drawn site + static HTML mirror + schema.org JSON-LD
 *     ──►  writings/<slug>/index.html  lightweight human page per writing (Scholar citation tags)
 *     ──►  writings/<slug>.md          the same writing as raw markdown for agents
 *     ──►  writings/index.html         list of all writings
 *     ──►  llms.txt, llms-full.txt     agent entry point + full markdown dump
 *     ──►  content.json                structured content API
 *     ──►  robots.txt, sitemap.xml     crawler rules (AI search allowed, AI training blocked by default)
 *     ──►  CITATION.cff               citation metadata for GitHub / Zenodo
 *     ──►  mcp/content.generated.js    data bundle for the MCP server (mcp/worker.js)
 *
 * Usage:  node build.mjs            (add --drafts to include writings marked draft: true)
 */
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), "utf8");
const write = (p, s) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), s);
  console.log("  wrote", p.padEnd(34), `${Buffer.byteLength(s)} bytes`);
};
const includeDrafts = process.argv.includes("--drafts");

/* ------------------------------------------------------------------ helpers */
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const titleCase = (t) => String(t).toLowerCase().replace(/(^|[\s\-/])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const slugify = (t) => String(t).toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-");
const oneLine = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
const isProfileUrl = (u) => !!u && !/[?&](q|searchQuery)=/.test(u);   // search links aren't identity links
const yamlStr = (s) => JSON.stringify(String(s));                     // JSON strings are valid YAML strings
const safeUrl = (u) => (/^(https?:|mailto:|\/|\.\/|\.\.\/|#|[\w-]+(\/|\.|$))/i.test(u) && !/^javascript:/i.test(u) ? u : "#");

/** Tiny front-matter parser: `key: value`, `key: [a, b]`, and `key:` followed by `- item` lines. */
function parseFrontMatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: src };
  const data = {};
  let listKey = null;
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "");
    if (!line.trim()) continue;
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && listKey) { data[listKey].push(unquote(item[1])); continue; }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, k, v] = kv;
    if (v === "") { data[k] = []; listKey = k; continue; }
    listKey = null;
    if (/^\[.*\]$/.test(v)) data[k] = v.slice(1, -1).split(",").map((x) => unquote(x.trim())).filter(Boolean);
    else if (v === "true" || v === "false") data[k] = v === "true";
    else data[k] = unquote(v);
  }
  return { data, body: m[2] };
}
function unquote(v) {
  v = v.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
  return v;
}

/** Small, safe markdown renderer (escapes all HTML first). Headings, paragraphs, lists,
 *  blockquotes, fenced code, rules, **bold**, *em*, `code`, [links](url), ![images](url). */
function renderMarkdown(md) {
  const inline = (t) => {
    const codes = [];
    t = t.replace(/`([^`]+)`/g, (m, c) => `\u0000${codes.push(c) - 1}\u0000`);
    t = esc(t);
    t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => `<img src="${esc(safeUrl(url))}" alt="${alt}" loading="lazy">`);
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => `<a href="${esc(safeUrl(url))}">${txt}</a>`);
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    return t.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${esc(codes[+i])}</code>`);
  };
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const lang = line.slice(3).trim();
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code${lang ? ` class="language-${esc(lang)}"` : ""}>${esc(buf.join("\n"))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { const lvl = Math.min(6, h[1].length + 1); out.push(`<h${lvl} id="${slugify(h[2])}">${inline(h[2])}</h${lvl}>`); i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${renderMarkdown(buf.join("\n"))}</blockquote>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ""));
      out.push(`<${ordered ? "ol" : "ul"}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }
    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|[\s:|\-]+\|\s*$/.test(lines[i + 1])) {
      const splitRow = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => inline(c.trim()));
      const headers = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) rows.push(splitRow(lines[i++]));
      out.push(`<div class="tbl-wrap"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.test(line)) {
      const m = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/);
      out.push(`<figure><img src="${esc(safeUrl(m[2]))}" alt="${esc(m[1])}" loading="lazy"><figcaption>${inline(m[1])}</figcaption></figure>`);
      i++; continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*]|\d+\.)\s+|-{3,}\s*$)/.test(lines[i])) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join(" "))}</p>`);
  }
  return out.join("\n");
}

/* --------------------------------------------------------------- load content */
const site = JSON.parse(read("content/site.json"));
const meta = site.meta || {};
const base = (meta.url || "").replace(/\/+$/, "");
const abs = (p) => (base ? base + p : p);
const name = meta.name || oneLine(site.hero.headline);
const givenNames = meta.givenNames || name.split(" ").slice(0, -1).join(" ");
const familyName = meta.familyName || name.split(" ").slice(-1)[0];
const initials = givenNames.split(/\s+/).filter(Boolean).map((g) => g[0].toUpperCase() + ".").join(" ");
const orcidUrl = meta.orcid ? `https://orcid.org/${meta.orcid.replace(/^https?:\/\/orcid\.org\//, "")}` : "";
const xHandle = String(meta.xHandle || "").trim().replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");
const xUrl = xHandle ? `https://x.com/${xHandle}` : "";
const profiles = (site.profiles || []).map((p) =>
  p.id === "orcid" && orcidUrl ? { ...p, url: orcidUrl, handle: orcidUrl.replace(/^https:\/\//, "") } :
  p.id === "x" && xUrl ? { ...p, url: xUrl, handle: `x.com/${xHandle}` } : p);
const projects = (site.projects || []).map((p) => ({ ...p, slug: p.slug || slugify(p.title), titleNice: titleCase(p.title) }));

let contentMtime = statSync(join(root, "content/site.json")).mtime;
const writingsDir = join(root, "content/writings");
const writings = (existsSync(writingsDir) ? readdirSync(writingsDir) : [])
  .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
  .map((f) => {
    const st = statSync(join(writingsDir, f));
    if (st.mtime > contentMtime) contentMtime = st.mtime;
    const { data, body } = parseFrontMatter(readFileSync(join(writingsDir, f), "utf8"));
    const slug = data.slug || slugify(f.replace(/\.md$/, ""));
    const tags = Array.isArray(data.tags) ? data.tags : (data.tags ? String(data.tags).split(/\s*,\s*/) : []);
    return {
      slug, title: data.title || titleCase(slug.replace(/-/g, " ")), date: data.date || "", summary: oneLine(data.summary || ""),
      type: data.type || "note", tags, doi: data.doi || "", url: data.url || "", pdf: data.pdf || "", publisher: data.publisher || (data.doi && /zenodo/i.test(data.doi) ? "Zenodo" : ""),
      draft: data.draft === true, body: body.trim(),
      path: `writings/${slug}/`, mdPath: `writings/${slug}.md`
    };
  })
  .filter((w) => includeDrafts || !w.draft)
  .sort((a, b) => String(b.date).localeCompare(String(a.date)));
const updated = contentMtime.toISOString().slice(0, 10);

/* ----------------------------------------------------------------- citations */
const year = (d) => (String(d).match(/\d{4}/) || [""])[0];
function bibtexFor(w) {
  const key = `${familyName.toLowerCase()}${year(w.date) || "nd"}${slugify(w.title).split("-")[0]}`;
  const fields = [
    ["author", `${familyName}, ${givenNames}`],
    ["title", `{${w.title}}`],
    ["year", year(w.date)],
    ["month", (String(w.date).match(/^\d{4}-(\d{2})/) || [])[1] ? String(+w.date.slice(5, 7)) : ""],
    ["publisher", w.publisher],
    ["doi", w.doi],
    ["url", w.doi ? `https://doi.org/${w.doi}` : (w.url || (base ? `${base}/${w.path}` : ""))],
    ["note", w.type && w.type !== "article" ? titleCase(w.type) : ""]
  ].filter(([, v]) => v);
  return `@misc{${key},\n${fields.map(([k, v]) => `  ${k.padEnd(9)} = {${v}}`).join(",\n")}\n}`;
}
function apaFor(w) {
  const link = w.doi ? `https://doi.org/${w.doi}` : (w.url || (base ? `${base}/${w.path}` : ""));
  return `${familyName}, ${initials} (${year(w.date) || "n.d."}). ${w.title}.${w.publisher ? ` ${w.publisher}.` : ""}${link ? ` ${link}` : ""}`;
}
const siteCitation = {
  bibtex: `@software{${familyName.toLowerCase()}_living_paper,\n  author    = {${familyName}, ${givenNames}},\n  title     = {{${(site.software && site.software.title) || "Living Paper"}}},\n  year      = {${year((site.software && site.software.released) || updated)}},\n  version   = {${(site.software && site.software.version) || "0.1.0"}}${(site.software && site.software.repository) ? `,\n  url       = {${site.software.repository}}` : (base ? `,\n  url       = {${base}/}` : "")}\n}`,
  apa: `${familyName}, ${initials} (${year((site.software && site.software.released) || updated)}). ${(site.software && site.software.title) || "Living Paper"} (Version ${(site.software && site.software.version) || "0.1.0"}) [Computer software].${(site.software && site.software.repository) ? " " + site.software.repository : (base ? " " + base + "/" : "")}`
};
for (const w of writings) w.citation = { bibtex: bibtexFor(w), apa: apaFor(w) };

/* ------------------------------------------------------------------- JSON-LD */
const personRef = { "@id": abs("/#person") };
const writingLd = (w) => ({
  "@type": w.type === "dataset" ? "Dataset" : "ScholarlyArticle",
  headline: w.title,
  name: w.title,
  description: w.summary,
  ...(w.date ? { datePublished: w.date } : {}),
  keywords: w.tags,
  ...(w.doi ? { identifier: { "@type": "PropertyValue", propertyID: "DOI", value: w.doi }, sameAs: `https://doi.org/${w.doi}` } : {}),
  url: abs("/" + w.path),
  author: personRef
});
const jsonld = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Person", "@id": abs("/#person"), name, givenName: givenNames, familyName,
      ...(base ? { url: base + "/" } : {}),
      description: meta.description,
      sameAs: profiles.map((p) => p.url).filter(isProfileUrl),
      ...(meta.orcid ? { identifier: { "@type": "PropertyValue", propertyID: "ORCID", value: meta.orcid } } : {})
    },
    { "@type": "WebSite", "@id": abs("/#website"), name, ...(base ? { url: base + "/" } : {}), inLanguage: meta.language || "en", author: personRef },
    {
      "@type": "ItemList", name: "Projects",
      itemListElement: projects.map((p, i) => ({
        "@type": "ListItem", position: i + 1,
        item: { "@type": "CreativeWork", name: p.titleNice, description: p.blurb, keywords: oneLine(p.tags).split(/\s*·\s*/).filter(Boolean), ...(p.url ? { url: p.url } : {}), author: personRef }
      }))
    },
    ...writings.map(writingLd)
  ]
};
const ldScript = (obj) => `<script type="application/ld+json">\n${JSON.stringify(obj, null, 2).replace(/</g, "\\u003c")}\n  </script>`;

/* ------------------------------------------------- static HTML mirror (no JS) */
const a = (url, text) => (url ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text));
const plainHtml = [
  `<article>`,
  `<header><h1>${esc(name)}</h1><p>${esc(oneLine(site.hero.intro))}</p>`,
  `<p>${profiles.map((p) => a(p.url, p.name)).join(" · ")}</p></header>`,
  `<section id="projects"><h2>Projects</h2><p>${esc(site.projectsIntro)}</p><ul>`,
  ...projects.map((p) => `<li><h3>${a(p.url, p.titleNice)}</h3><p>${esc(p.blurb)}</p><p><small>${esc(p.tags)}</small></p></li>`),
  `</ul></section>`,
  ...(writings.length ? [
    `<section id="writings"><h2>Writing</h2><p>${esc(site.writingsIntro || "")}</p><ul>`,
    ...writings.map((w) => `<li><h3>${a(w.path, w.title)}</h3>${w.date ? `<p><time datetime="${esc(w.date)}">${esc(w.date)}</time> · ${esc(titleCase(w.type))}</p>` : ""}<p>${esc(w.summary)}</p></li>`),
    `</ul></section>`
  ] : []),
  `<section id="notes"><h2>Notes</h2>`,
  ...(site.accordions || []).map((n) => `<details><summary>${esc(titleCase(n.title))}</summary><p>${esc(n.bodyText)}</p></details>`),
  `</section>`,
  `<section id="links"><h2>Find my work</h2><p>${esc(site.linksIntro)}</p><ul>`,
  ...profiles.map((p) => `<li>${a(p.url, p.name)}: ${esc(p.blurb)}</li>`),
  `</ul></section>`,
  `<footer><p>${esc(site.footerTitle)}</p><p>For agents: <a href="llms.txt">llms.txt</a> · <a href="llms-full.txt">llms-full.txt</a> · <a href="content.json">content.json</a>${meta.mcpUrl ? ` · MCP: <a href="${esc(meta.mcpUrl)}">${esc(meta.mcpUrl)}</a>` : ""}</p></footer>`,
  `</article>`
].join("\n");

/* -------------------------------------------------------- patch index.html */
let html = read("index.html");
const between = (src, start, end, body) => {
  const i = src.indexOf(start), j = src.indexOf(end);
  if (i < 0 || j < 0 || j < i) throw new Error(`marker missing in index.html: ${start}`);
  return src.slice(0, i + start.length) + body + src.slice(j);
};
const runtimeContent = { ...site };
for (const k of ["_todo", "meta", "hero", "agents", "software"]) delete runtimeContent[k];
runtimeContent.profiles = profiles;
runtimeContent.writings = writings.map(({ slug, title, date, summary, type, path }) => ({ slug, title, date, summary, type, path }));
if (writings.length && !runtimeContent.navItems.some((n) => n.target === "writings" || n.href === "writings/")) {
  const at = Math.max(0, runtimeContent.navItems.findIndex((n) => n.target === "projects") + 1);
  runtimeContent.navItems = [...runtimeContent.navItems.slice(0, at), { id: "nav-writing", label: "WRITING", target: "writings" }, ...runtimeContent.navItems.slice(at)];
}
html = between(html, "/* @content:start */", "/* @content:end */", JSON.stringify(runtimeContent, null, 2).replace(/</g, "\\u003c").replace(/\n/g, "\n      "));
html = between(html, "<!-- @plain:start -->", "<!-- @plain:end -->", "\n" + plainHtml + "\n");
html = between(html, "<!-- @jsonld:start -->", "<!-- @jsonld:end -->", `\n  ${ldScript(jsonld)}\n  `);
html = html.replace(/(<textarea id="taHeadline"[^>]*>)[\s\S]*?(<\/textarea>)/, (m, o, c) => o + esc(site.hero.headline) + c);
html = html.replace(/(<textarea id="taBody"[^>]*>)[\s\S]*?(<\/textarea>)/, (m, o, c) => o + esc(oneLine(site.hero.intro)) + c);
html = html.replace(/(<meta name="description" content=")[^"]*(")/, (m, o, c) => o + esc(meta.description) + c);
html = html.replace(/(<meta property="og:description" content=")[^"]*(")/, (m, o, c) => o + esc(meta.description) + c);
html = html.replace(/(<meta property="og:title" content=")[^"]*(")/, (m, o, c) => o + esc(name) + c);
write("index.html", html);

/* --------------------------------------------- per-writing pages (humans) */
const PAGE_CSS = `
  *,*::before,*::after{box-sizing:border-box}
  html{background:radial-gradient(ellipse at 38% 22%,#d6bd96 0%,#c3a57c 50%,#a58a64 100%) fixed;color:#2a231a}
  body{margin:0;font:18px/1.65 Georgia,"Iowan Old Style","Times New Roman",serif;-webkit-font-smoothing:antialiased}
  main{max-width:700px;margin:0 auto;padding:56px 24px 80px}
  nav{font:13px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;margin-bottom:40px;display:flex;gap:18px;flex-wrap:wrap}
  nav a{color:#3a4559;text-decoration:none;border-bottom:1px solid rgba(58,69,89,.35)}
  h1{font-size:2.1em;line-height:1.15;margin:0 0 .35em;letter-spacing:-.01em}
  h2,h3,h4{line-height:1.25;margin:1.8em 0 .5em}
  .meta{font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#5b4a36;margin-bottom:1.6em}
  .summary{font-size:1.08em;font-style:italic;color:#3d3226;border-left:3px solid #9c2620;padding-left:16px;margin:0 0 2em}
  a{color:#7a1f19}
  pre{background:rgba(255,250,240,.45);border:1px solid rgba(60,40,20,.18);border-radius:6px;padding:14px 16px;overflow:auto;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
  code{font:.88em ui-monospace,SFMono-Regular,Menlo,monospace;background:rgba(255,250,240,.4);padding:1px 4px;border-radius:3px}
  pre code{background:none;padding:0}
  blockquote{margin:1.2em 0;padding-left:16px;border-left:3px solid rgba(60,40,20,.3);color:#4a3d2e}
  img{max-width:100%;height:auto;border-radius:4px}
  hr{border:none;border-top:1px solid rgba(60,40,20,.25);margin:2.4em 0}
  .cite{margin-top:3em;padding-top:1.4em;border-top:1px dashed rgba(60,40,20,.35)}
  .tbl-wrap{overflow-x:auto;margin:1.4em 0}
  table{width:100%;border-collapse:collapse;font:14px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
  th,td{padding:8px 10px;border-bottom:1px solid rgba(60,40,20,.22);text-align:left;vertical-align:top}
  th{border-bottom:2px solid rgba(60,40,20,.45);color:#3a4559}
  .cite h2{font-size:1em;margin-top:0;text-transform:uppercase;letter-spacing:.08em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  figure{margin:1.8em 0;padding:14px;background:rgba(255,252,244,.65);border:1px solid rgba(60,40,20,.22);border-radius:6px}
  figure img{display:block;width:100%;height:auto;border-radius:3px}
  figcaption{margin-top:8px;font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:#5b4a36}
  .btn-row{display:flex;gap:12px;flex-wrap:wrap;margin:0 0 1.8em}
  .btn{display:inline-block;padding:7px 14px;font:13px ui-monospace,SFMono-Regular,Menlo,monospace;text-decoration:none;border:1.5px solid #2a3a58;color:#2a3a58;border-radius:4px;background:rgba(255,252,244,.5)}
  .btn.primary{border-color:#8a1f1a;color:#8a1f1a;font-weight:600}
  .tags{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:#5b4a36}
  ul.list{list-style:none;padding:0} ul.list li{margin:0 0 1.8em}
  ul.list h2{margin:0 0 .2em;font-size:1.3em}
  footer{margin-top:4em;font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:#5b4a36}
`;
const pageHead = ({ title, description, canonicalPath, extraHead = "" }) => `<!DOCTYPE html>
<html lang="${esc(meta.language || "en")}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: https:; base-uri 'none'; form-action 'none'" />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <meta name="author" content="${esc(name)}" />
  ${base ? `<link rel="canonical" href="${esc(base + "/" + canonicalPath)}" />` : ""}
  <link rel="icon" type="image/svg+xml" href="${"../".repeat(canonicalPath.split("/").filter(Boolean).length)}assets/favicon.svg" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  ${extraHead}
  <style>${PAGE_CSS}</style>
</head>`;
const ymd = (d) => String(d).replace(/-/g, "/");

if (existsSync(join(root, "writings"))) rmSync(join(root, "writings"), { recursive: true, force: true });
for (const w of writings) {
  const link = w.doi ? `https://doi.org/${w.doi}` : w.url;
  const absPdf = w.pdf ? (/^https?:\/\//.test(w.pdf) ? w.pdf : (base ? `${base}/${w.pdf.replace(/^(\.\.\/)+/, "")}` : w.pdf)) : "";
  const scholar = [
    `<meta name="citation_title" content="${esc(w.title)}" />`,
    `<meta name="citation_author" content="${esc(`${familyName}, ${givenNames}`)}" />`,
    ...(meta.orcid ? [`<meta name="citation_author_orcid" content="${esc(orcidUrl)}" />`] : []),
    ...(w.date ? [`<meta name="citation_publication_date" content="${esc(ymd(w.date))}" />`] : []),
    ...(w.doi ? [`<meta name="citation_doi" content="${esc(w.doi)}" />`] : []),
    ...(w.publisher ? [`<meta name="citation_publisher" content="${esc(w.publisher)}" />`] : []),
    ...(absPdf ? [`<meta name="citation_pdf_url" content="${esc(absPdf)}" />`] : []),
    ...(base ? [`<meta name="citation_abstract_html_url" content="${esc(base + "/" + w.path)}" />`] : []),
    ...w.tags.map((t) => `<meta name="citation_keywords" content="${esc(t)}" />`)
  ].join("\n  ");
  const extraHead = `<link rel="alternate" type="text/markdown" href="../${esc(w.slug)}.md" />\n  ${scholar}\n  ${ldScript({ "@context": "https://schema.org", ...writingLd(w), author: { "@type": "Person", name, ...(orcidUrl ? { sameAs: orcidUrl } : {}) } })}`;
  write(`${w.path}index.html`, `${pageHead({ title: `${w.title} · ${name}`, description: w.summary, canonicalPath: w.path, extraHead })}
<body>
<main>
  <nav><a href="../../">← ${esc(name)}</a><a href="../">All writing</a><a href="../${esc(w.slug)}.md">Markdown</a></nav>
  <article>
    <h1>${esc(w.title)}</h1>
    <p class="meta">${[w.date ? `<time datetime="${esc(w.date)}">${esc(w.date)}</time>` : "", esc(titleCase(w.type)), w.doi ? `DOI <a href="https://doi.org/${esc(w.doi)}">${esc(w.doi)}</a>` : "", !w.doi && w.url ? `<a href="${esc(w.url)}">Code / Archive</a>` : ""].filter(Boolean).join(" · ")}</p>
    <div class="btn-row">${w.pdf ? `<a class="btn primary" href="${esc(w.pdf)}">Download PDF</a>` : ""}<a class="btn" href="../${esc(w.slug)}.md">Raw Markdown</a><a class="btn" href="#cite">Cite / BibTeX</a></div>
    ${w.summary ? `<p class="summary">${esc(w.summary)}</p>` : ""}
    ${renderMarkdown(w.body)}
    ${w.tags.length ? `<p class="tags">${w.tags.map(esc).join(" · ")}</p>` : ""}
  </article>
  <section class="cite" id="cite">
    <h2>Cite this</h2>
    <p>${esc(w.citation.apa)}</p>
    <pre><code>${esc(w.citation.bibtex)}</code></pre>
  </section>
  <footer>${esc(site.footerTitle)}${link ? ` · <a href="${esc(link)}">${esc(link)}</a>` : ""}</footer>
</main>
</body>
</html>
`);
  // Raw markdown twin for agents (front matter keeps the metadata machine-readable)
  write(w.mdPath, [
    "---",
    `title: ${yamlStr(w.title)}`,
    `author: ${yamlStr(name)}`,
    ...(meta.orcid ? [`orcid: ${yamlStr(orcidUrl)}`] : []),
    ...(w.date ? [`date: ${w.date}`] : []),
    `type: ${w.type}`,
    ...(w.doi ? [`doi: ${yamlStr(w.doi)}`] : []),
    ...(w.url ? [`url: ${yamlStr(w.url)}`] : []),
    ...(base ? [`canonical: ${yamlStr(base + "/" + w.path)}`] : []),
    `tags: [${w.tags.map(yamlStr).join(", ")}]`,
    `summary: ${yamlStr(w.summary)}`,
    "---",
    "",
    `# ${w.title}`,
    "",
    w.body,
    "",
    "## Cite",
    "",
    w.citation.apa,
    "",
    "```bibtex",
    w.citation.bibtex,
    "```",
    ""
  ].join("\n"));
}
if (writings.length) {
  write("writings/index.html", `${pageHead({ title: `Writing · ${name}`, description: site.writingsIntro || `Writing by ${name}`, canonicalPath: "writings/" })}
<body>
<main>
  <nav><a href="../">← ${esc(name)}</a></nav>
  <h1>Writing</h1>
  <p class="meta">${esc(site.writingsIntro || "")}</p>
  <ul class="list">
${writings.map((w) => `    <li><h2><a href="${esc(w.slug)}/">${esc(w.title)}</a></h2><p class="meta">${[w.date, titleCase(w.type), w.doi ? "DOI " + w.doi : ""].filter(Boolean).map(esc).join(" · ")}</p><p>${esc(w.summary)}</p></li>`).join("\n")}
  </ul>
</main>
</body>
</html>
`);
}

/* ------------------------------------------------------- agent text files */
const mcpLine = meta.mcpUrl ? [`- [MCP server](${meta.mcpUrl}): live tools (search, get_project, get_writing, get_citation) over the Model Context Protocol`] : [];
write("llms.txt", [
  `# ${name}`, ``,
  `> ${oneLine(meta.description)}`, ``,
  oneLine(site.hero.intro), ``,
  `The human site is a hand-drawn WebGL canvas; everything on it is also available here as plain text, markdown and JSON. Content is free to read, quote and summarize with attribution to ${name}.`, ``,
  `## Machine-readable`, ``,
  `- [Full content (markdown)](${abs("/llms-full.txt")}): every project, writing, note and link in one file`,
  `- [Structured data (JSON)](${abs("/content.json")}): same content as JSON with stable ids, updated ${updated}`,
  ...mcpLine,
  ``,
  `## Projects`, ``,
  ...projects.map((p) => `- ${p.url ? `[${p.titleNice}](${p.url})` : p.titleNice}: ${oneLine(p.blurb)}`), ``,
  ...(writings.length ? [`## Writing`, ``, ...writings.map((w) => `- [${w.title}](${abs("/" + w.mdPath)})${w.date ? ` (${w.date})` : ""}: ${w.summary}`), ``] : []),
  `## Profiles`, ``,
  ...profiles.map((p) => `- [${p.name}](${p.url}): ${oneLine(p.blurb)}`), ``,
  `## Optional`, ``,
  `- [Cite this site](${abs("/CITATION.cff")}): CITATION.cff`, ``
].join("\n"));

write("llms-full.txt", [
  `# ${name}`, ``, `> ${oneLine(meta.description)}`, ``, oneLine(site.hero.intro), ``, `Last updated: ${updated}`, ``,
  `## Projects`, ``, oneLine(site.projectsIntro), ``,
  ...projects.flatMap((p) => [`### ${p.titleNice}`, ``, oneLine(p.blurb), ``, `- Tags: ${oneLine(p.tags)}`, ...(p.url ? [`- Link: ${p.url}`] : [`- Status: not yet published`]), ``]),
  ...(writings.length ? [`## Writing`, ``, ...writings.flatMap((w) => [
    `### ${w.title}`, ``,
    ...[w.date && `- Date: ${w.date}`, `- Type: ${w.type}`, w.doi && `- DOI: https://doi.org/${w.doi}`, w.url && `- Link: ${w.url}`, `- Page: ${abs("/" + w.path)}`, w.tags.length && `- Tags: ${w.tags.join(", ")}`].filter(Boolean),
    ``, w.summary, ``, w.body.replace(/^(#{1,4}) /gm, "$1### "), ``, `Cite: ${w.citation.apa}`, ``
  ])] : []),
  `## Notes`, ``,
  ...(site.accordions || []).flatMap((n) => [`### ${titleCase(n.title)}`, ``, oneLine(n.bodyText), ``]),
  `## Find my work`, ``, oneLine(site.linksIntro), ``,
  ...profiles.map((p) => `- ${p.name}: ${p.url} (${oneLine(p.blurb)})`), ``
].join("\n"));

const contentApi = {
  schemaVersion: 2,
  updated,
  person: { name, givenNames, familyName, orcid: meta.orcid || null, url: base || null, description: meta.description, profiles: profiles.map(({ id, name: n, url, blurb }) => ({ id, name: n, url, blurb })) },
  intro: oneLine(site.hero.intro),
  mcp: meta.mcpUrl || null,
  projects: projects.map(({ num, slug, titleNice, blurb, tags, url }) => ({ id: slug, order: num, title: titleNice, summary: blurb, tags: oneLine(tags).split(/\s*·\s*/).filter(Boolean), url: url || null })),
  writings: writings.map((w) => ({ id: w.slug, title: w.title, date: w.date || null, type: w.type, tags: w.tags, doi: w.doi || null, url: w.url || null, page: abs("/" + w.path), markdown: abs("/" + w.mdPath), summary: w.summary, citation: w.citation })),
  notes: (site.accordions || []).map((n) => ({ id: n.id, title: titleCase(n.title), body: n.bodyText })),
  citation: siteCitation
};
write("content.json", JSON.stringify(contentApi, null, 2) + "\n");

/* ------------------------------------------------------- crawler rules */
const agentsCfg = site.agents || {};
const SEARCH_AGENTS = ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "DuckAssistBot", "MistralAI-User"];
const TRAINING_AGENTS = ["GPTBot", "ClaudeBot", "anthropic-ai", "Google-Extended", "Applebot-Extended", "CCBot", "Meta-ExternalAgent", "Bytespider", "cohere-training-data-crawler", "Diffbot", "Omgilibot", "Timpibot"];
write("robots.txt", [
  `# Generated by build.mjs from content/site.json "agents".`,
  `# robots.txt is a request, not an enforcement mechanism; reputable crawlers honor it.`,
  ``,
  `# AI assistants & AI search: fetch pages to answer questions and cite them.`,
  ...SEARCH_AGENTS.map((u) => `User-agent: ${u}`),
  agentsCfg.allowSearchAndAssistants === false ? `Disallow: /` : `Allow: /`,
  ``,
  `# AI model-training crawlers.${agentsCfg.allowTraining ? "" : " Blocked; set agents.allowTraining = true to allow."}`,
  `# (Google-Extended / Applebot-Extended only control AI training, not regular Google/Apple search.)`,
  ...TRAINING_AGENTS.map((u) => `User-agent: ${u}`),
  agentsCfg.allowTraining ? `Allow: /` : `Disallow: /`,
  ``,
  `# Everyone else: regular search engines, link previews, people.`,
  `User-agent: *`,
  `Allow: /`,
  ``,
  `# Agent-friendly entry points: /llms.txt  /llms-full.txt  /content.json  /writings/<slug>.md`,
  ...(base ? [`Sitemap: ${base}/sitemap.xml`] : []),
  ``
].join("\n"));
if (base) {
  const urls = ["/", "/llms.txt", "/llms-full.txt", "/content.json", ...(writings.length ? ["/writings/"] : []), ...writings.flatMap((w) => ["/" + w.path, "/" + w.mdPath])];
  write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((p) => `  <url><loc>${esc(base + p)}</loc><lastmod>${updated}</lastmod></url>`).join("\n")}\n</urlset>\n`);
} else if (existsSync(join(root, "sitemap.xml"))) {
  rmSync(join(root, "sitemap.xml"));
}

/* ------------------------------------------------------- CITATION.cff */
const sw = site.software || {};
write("CITATION.cff", [
  `# Generated by build.mjs from content/site.json ("meta" + "software"). Edit there, not here.`,
  `cff-version: 1.2.0`,
  `message: "If you use or reference this work, please cite it as below."`,
  `type: software`,
  `title: ${yamlStr(sw.title || "Living Paper")}`,
  ...(sw.version ? [`version: ${yamlStr(sw.version)}`] : []),
  ...(sw.released ? [`date-released: ${sw.released}`] : []),
  `abstract: ${yamlStr(sw.abstract || meta.description)}`,
  `authors:`,
  `  - family-names: ${yamlStr(familyName)}`,
  `    given-names: ${yamlStr(givenNames)}`,
  ...(orcidUrl ? [`    orcid: ${yamlStr(orcidUrl)}`] : []),
  ...(base ? [`    website: ${yamlStr(base + "/")}`] : []),
  ...(sw.repository ? [`repository-code: ${yamlStr(sw.repository)}`] : []),
  ...(base ? [`url: ${yamlStr(base + "/")}`] : []),
  ...(sw.license ? [`license: ${yamlStr(sw.license)}`] : []),
  ...(sw.doi ? [`doi: ${yamlStr(sw.doi)}`] : []),
  ...(sw.keywords && sw.keywords.length ? [`keywords:`, ...sw.keywords.map((k) => `  - ${yamlStr(k)}`)] : []),
  ``
].join("\n"));

/* ------------------------------------------------------- MCP data bundle */
write("mcp/content.generated.js", `// Generated by build.mjs. Do not edit; edit content/ and rebuild.\nexport default ${JSON.stringify({
  ...contentApi,
  site: { name, url: base || null, updated },
  writings: writings.map((w) => ({ ...contentApi.writings.find((x) => x.id === w.slug), body: w.body })),
  llmsFull: read("llms-full.txt")
}, null, 2)};\n`);

/* ------------------------------------------------------- reminders */
const todo = [];
if (!meta.url) todo.push("meta.url (your domain) is empty: links stay relative and no sitemap.xml is generated");
if (!meta.orcid) todo.push("meta.orcid is empty: ORCID links fall back to a name search");
if (!meta.xHandle) todo.push("meta.xHandle is empty: the X link falls back to a name search");
if (!meta.mcpUrl) todo.push("meta.mcpUrl is empty: deploy mcp/ (see mcp/README.md) and paste the endpoint");
if (!sw.repository) todo.push("software.repository is empty: add your GitHub repo URL for CITATION.cff");
if (todo.length) console.log("\n  TODO (content/site.json):\n" + todo.map((t) => "   - " + t).join("\n"));
console.log(`\ndone. ${projects.length} projects, ${writings.length} writings${includeDrafts ? " (drafts included)" : ""}.`);
