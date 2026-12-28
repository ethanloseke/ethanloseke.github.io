/**
 * MCP server for Ethan Allen Loseke's site (Model Context Protocol, Streamable HTTP).
 *
 * Zero dependencies. Runs on Cloudflare Workers (free tier) or any runtime with
 * fetch-style handlers (Deno Deploy, Bun, Node 18+ via a tiny adapter).
 * Read-only: it only serves the content bundle that build.mjs generates.
 *
 *   POST /mcp   JSON-RPC 2.0 (initialize, tools/*, resources/*, ping)
 *   GET  /      human/agent-readable description of this server
 */
import CONTENT from "./content.generated.js";

const SERVER_INFO = { name: "ethan-loseke-site", title: "Ethan Allen Loseke: projects & writing", version: "1.0.0" };
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY_BYTES = 64 * 1024;

const INSTRUCTIONS =
  `Read-only access to the projects, writing, notes and profiles of ${CONTENT.person.name}. ` +
  `Start with get_profile or search; use get_writing for full text and get_citation to cite work correctly ` +
  `(always attribute to ${CONTENT.person.name}).`;

/* ------------------------------------------------------------------ tools */
const TOOLS = [
  {
    name: "get_profile",
    title: "Profile",
    description: `Who ${CONTENT.person.name} is: short bio, intro and links to GitHub, ORCID and Zenodo.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "search",
    title: "Search everything",
    description: "Keyword search across projects, writing (full text), notes and profiles. Returns ranked results with ids you can pass to get_project / get_writing.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to look for, e.g. 'paper folding' or 'webgl'." },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 8 }
      },
      required: ["query"],
      additionalProperties: false
    }
  },
  {
    name: "list_projects",
    title: "List projects",
    description: "All projects with id, title, one-line summary, tags and link.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "get_project",
    title: "Get project",
    description: "Details for one project by id (from list_projects or search).",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false }
  },
  {
    name: "list_writings",
    title: "List writing",
    description: "Papers, preprints and notes, newest first. Optionally filter by tag.",
    inputSchema: { type: "object", properties: { tag: { type: "string", description: "Only writings with this tag (case-insensitive)." } }, additionalProperties: false }
  },
  {
    name: "get_writing",
    title: "Get writing",
    description: "One writing by id. format 'full' returns the complete markdown text; 'summary' returns metadata and abstract only.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, format: { type: "string", enum: ["full", "summary"], default: "full" } },
      required: ["id"],
      additionalProperties: false
    }
  },
  {
    name: "get_citation",
    title: "Get citation",
    description: "How to cite a writing (by id) or the site/software itself (id 'site'). Formats: bibtex, apa.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "A writing id, or 'site'." }, format: { type: "string", enum: ["bibtex", "apa"], default: "bibtex" } },
      required: ["id"],
      additionalProperties: false
    }
  }
].map((t) => ({ ...t, annotations: { readOnlyHint: true, openWorldHint: false } }));

class ToolError extends Error {}

function words(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter((w) => w.length > 1);
}

function corpus() {
  return [
    ...CONTENT.projects.map((p) => ({ type: "project", id: p.id, title: p.title, text: `${p.summary} ${p.tags.join(" ")}`, url: p.url })),
    ...CONTENT.writings.map((w) => ({ type: "writing", id: w.id, title: w.title, text: `${w.summary} ${w.tags.join(" ")} ${w.body}`, url: w.page })),
    ...CONTENT.notes.map((n) => ({ type: "note", id: n.id, title: n.title, text: n.body, url: null })),
    ...CONTENT.person.profiles.map((p) => ({ type: "profile", id: p.id, title: p.name, text: p.blurb, url: p.url }))
  ];
}

function search(query, limit = 8) {
  const q = words(query);
  if (!q.length) throw new ToolError("query must contain at least one word");
  const results = [];
  for (const doc of corpus()) {
    const title = words(doc.title), body = words(doc.text);
    let score = 0;
    for (const term of q) {
      const inTitle = title.filter((w) => w.startsWith(term)).length;
      const inBody = body.filter((w) => w.startsWith(term)).length;
      if (inTitle || inBody) score += inTitle * 4 + Math.min(inBody, 6);
    }
    if (!score) continue;
    const lower = doc.text.toLowerCase();
    const hit = Math.max(0, lower.indexOf(q[0]));
    const snippet = (hit > 60 ? "…" : "") + doc.text.slice(Math.max(0, hit - 60), hit + 160).replace(/\s+/g, " ").trim() + "…";
    results.push({ type: doc.type, id: doc.id, title: doc.title, score, snippet, url: doc.url });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(20, limit | 0 || 8)));
}

const findWriting = (id) => CONTENT.writings.find((w) => w.id === id) || (() => { throw new ToolError(`No writing with id "${id}". Use list_writings to see ids.`); })();
const findProject = (id) => CONTENT.projects.find((p) => p.id === id) || (() => { throw new ToolError(`No project with id "${id}". Use list_projects to see ids.`); })();

function callTool(name, args = {}) {
  switch (name) {
    case "get_profile":
      return json({ ...CONTENT.person, intro: CONTENT.intro, site: CONTENT.site });
    case "search":
      return json({ query: args.query, results: search(args.query, args.limit) });
    case "list_projects":
      return json({ projects: CONTENT.projects });
    case "get_project":
      return json(findProject(String(args.id || "")));
    case "list_writings": {
      const tag = args.tag ? String(args.tag).toLowerCase() : "";
      const list = CONTENT.writings
        .filter((w) => !tag || w.tags.some((t) => t.toLowerCase() === tag))
        .map(({ body, citation, ...rest }) => rest);
      return json({ writings: list });
    }
    case "get_writing": {
      const w = findWriting(String(args.id || ""));
      const { body, ...metaOnly } = w;
      if (args.format === "summary") return json(metaOnly);
      const header = [`# ${w.title}`, "", `- Author: ${CONTENT.person.name}`, w.date && `- Date: ${w.date}`, w.doi && `- DOI: https://doi.org/${w.doi}`, `- Page: ${w.page}`, "", w.summary ? `> ${w.summary}` : "", ""].filter((x) => x !== false && x !== null && x !== undefined).join("\n");
      return { content: [{ type: "text", text: `${header}\n${body}` }], structuredContent: { ...metaOnly, body } };
    }
    case "get_citation": {
      const fmt = args.format === "apa" ? "apa" : "bibtex";
      const id = String(args.id || "");
      const cite = id === "site" ? CONTENT.citation : findWriting(id).citation;
      return { content: [{ type: "text", text: cite[fmt] }], structuredContent: { id, format: fmt, citation: cite[fmt] } };
    }
    default:
      throw new RpcError(-32602, `Unknown tool: ${name}`);
  }
}

function json(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj, null, 2) }], structuredContent: obj };
}

/* -------------------------------------------------------------- resources */
function resources() {
  return [
    { uri: "site://llms-full.txt", name: "llms-full.txt", title: "Everything, as markdown", mimeType: "text/markdown" },
    { uri: "site://content.json", name: "content.json", title: "Structured content", mimeType: "application/json" },
    ...CONTENT.writings.map((w) => ({ uri: `writing://${w.id}`, name: w.id, title: w.title, description: w.summary, mimeType: "text/markdown" }))
  ];
}

function readResource(uri) {
  if (uri === "site://llms-full.txt") return { uri, mimeType: "text/markdown", text: CONTENT.llmsFull };
  if (uri === "site://content.json") {
    const { llmsFull, ...rest } = CONTENT;
    return { uri, mimeType: "application/json", text: JSON.stringify(rest, null, 2) };
  }
  const m = /^writing:\/\/(.+)$/.exec(uri);
  if (m) {
    const w = CONTENT.writings.find((x) => x.id === m[1]);
    if (w) return { uri, mimeType: "text/markdown", text: `# ${w.title}\n\n${w.body}` };
  }
  throw new RpcError(-32002, `Resource not found: ${uri}`);
}

/* --------------------------------------------------------------- JSON-RPC */
class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function handleMessage(msg) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return { jsonrpc: "2.0", id: msg && msg.id !== undefined ? msg.id : null, error: { code: -32600, message: "Invalid Request" } };
  }
  const isNotification = msg.id === undefined || msg.id === null;
  try {
    const p = msg.params || {};
    let result;
    switch (msg.method) {
      case "initialize": {
        const requested = p.protocolVersion;
        result = {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS
        };
        break;
      }
      case "ping": result = {}; break;
      case "tools/list": result = { tools: TOOLS }; break;
      case "tools/call":
        try {
          result = callTool(p.name, p.arguments || {});
        } catch (err) {
          if (err instanceof ToolError) result = { content: [{ type: "text", text: err.message }], isError: true };
          else throw err;
        }
        break;
      case "resources/list": result = { resources: resources() }; break;
      case "resources/templates/list": result = { resourceTemplates: [{ uriTemplate: "writing://{id}", name: "writing", mimeType: "text/markdown" }] }; break;
      case "resources/read": result = { contents: [readResource(String(p.uri || ""))] }; break;
      case "prompts/list": result = { prompts: [] }; break;
      default:
        if (msg.method.startsWith("notifications/")) return null;
        throw new RpcError(-32601, `Method not found: ${msg.method}`);
    }
    return isNotification ? null : { jsonrpc: "2.0", id: msg.id, result };
  } catch (err) {
    if (isNotification) return null;
    const code = err instanceof RpcError ? err.code : -32603;
    return { jsonrpc: "2.0", id: msg.id, error: { code, message: err instanceof RpcError ? err.message : "Internal error" } };
  }
}

/* ------------------------------------------------------------------- HTTP */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Authorization",
  "Access-Control-Expose-Headers": "Mcp-Session-Id"
};
const SECURITY = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" };

function respond(body, status = 200, extra = {}) {
  const isText = typeof body === "string";
  return new Response(isText ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": isText ? "text/plain; charset=utf-8" : "application/json", ...CORS, ...SECURITY, ...extra }
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === "/" && request.method === "GET") {
      return respond([
        `${SERVER_INFO.title}`,
        ``,
        `MCP endpoint: ${url.origin}/mcp  (Streamable HTTP, JSON-RPC 2.0, read-only)`,
        `Tools: ${TOOLS.map((t) => t.name).join(", ")}`,
        `Content updated: ${CONTENT.updated}`,
        CONTENT.site.url ? `Website: ${CONTENT.site.url}` : ``
      ].join("\n"));
    }

    if (url.pathname !== "/mcp") return respond({ error: "Not found. The MCP endpoint is /mcp" }, 404);
    if (request.method === "GET") return respond({ error: "This server does not open SSE streams; POST JSON-RPC to /mcp." }, 405, { Allow: "POST, OPTIONS" });
    if (request.method === "DELETE") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405, { Allow: "POST, OPTIONS" });

    const len = Number(request.headers.get("content-length") || 0);
    if (len > MAX_BODY_BYTES) return respond({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, 413);
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return respond({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, 413);

    let payload;
    try { payload = JSON.parse(raw); } catch { return respond({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }

    if (Array.isArray(payload)) {
      if (!payload.length || payload.length > 20) return respond({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid batch" } }, 400);
      const out = payload.map(handleMessage).filter(Boolean);
      return out.length ? respond(out) : new Response(null, { status: 202, headers: CORS });
    }
    const out = handleMessage(payload);
    return out ? respond(out) : new Response(null, { status: 202, headers: CORS });
  }
};
