// Local test + dev server for the MCP worker. No dependencies (Node 18+).
//   node mcp/test.mjs          run the protocol test suite
//   node mcp/test.mjs --serve  serve it at http://localhost:8787/mcp for MCP clients / inspectors
import http from "node:http";
import worker from "./worker.js";

const call = async (body, method = "POST", path = "/mcp") => {
  const res = await worker.fetch(new Request(`http://local${path}`, {
    method,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: method === "POST" ? JSON.stringify(body) : undefined
  }));
  const text = await res.text();
  return { status: res.status, body: text ? (res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text) : null };
};

if (process.argv.includes("--serve")) {
  http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await worker.fetch(new Request(`http://localhost:8787${req.url}`, {
      method: req.method, headers: req.headers, body: ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : Buffer.concat(chunks)
    }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  }).listen(8787, () => console.log("MCP server on http://localhost:8787/mcp"));
} else {
  let fails = 0;
  const check = (label, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  " + detail : ""}`); if (!ok) fails++; };

  const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
  check("initialize", init.body.result?.serverInfo?.name === "ethan-loseke-site", `protocol ${init.body.result?.protocolVersion}`);
  const note = await call({ jsonrpc: "2.0", method: "notifications/initialized" });
  check("initialized notification -> 202", note.status === 202);
  const tools = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  check("tools/list", tools.body.result.tools.length === 7, tools.body.result.tools.map((t) => t.name).join(", "));
  const prof = await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_profile", arguments: {} } });
  check("get_profile", prof.body.result.structuredContent.name === "Ethan Allen Loseke");
  const s = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search", arguments: { query: "handwriting webgl" } } });
  const hits = s.body.result.structuredContent.results;
  check("search", hits.length > 0, hits.slice(0, 3).map((h) => `${h.type}:${h.id}(${h.score})`).join(" "));
  const lw = await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "list_writings", arguments: {} } });
  const firstId = lw.body.result.structuredContent.writings[0]?.id;
  check("list_writings", !!firstId, firstId);
  const gw = await call({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "get_writing", arguments: { id: firstId } } });
  check("get_writing (full)", gw.body.result.content[0].text.length > 500, `${gw.body.result.content[0].text.length} chars`);
  const cite = await call({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "get_citation", arguments: { id: firstId, format: "bibtex" } } });
  check("get_citation bibtex", cite.body.result.content[0].text.startsWith("@misc{"));
  const siteCite = await call({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "get_citation", arguments: { id: "site", format: "apa" } } });
  check("get_citation site apa", /Loseke, E\. A\./.test(siteCite.body.result.content[0].text), siteCite.body.result.content[0].text);
  const bad = await call({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "get_writing", arguments: { id: "nope" } } });
  check("unknown id -> isError", bad.body.result.isError === true);
  const res = await call({ jsonrpc: "2.0", id: 10, method: "resources/list" });
  check("resources/list", res.body.result.resources.length >= 3);
  const rr = await call({ jsonrpc: "2.0", id: 11, method: "resources/read", params: { uri: "site://llms-full.txt" } });
  check("resources/read llms-full", rr.body.result.contents[0].text.startsWith("# "));
  const unk = await call({ jsonrpc: "2.0", id: 12, method: "does/not/exist" });
  check("unknown method -> -32601", unk.body.error?.code === -32601);
  const batch = await call([{ jsonrpc: "2.0", id: 13, method: "ping" }, { jsonrpc: "2.0", id: 14, method: "tools/list" }]);
  check("batch", Array.isArray(batch.body) && batch.body.length === 2);
  const garbage = await worker.fetch(new Request("http://local/mcp", { method: "POST", body: "{not json" }));
  check("parse error -> 400", garbage.status === 400);
  const info = await call(null, "GET", "/");
  check("GET / info page", typeof info.body === "string" && info.body.includes("/mcp"));
  console.log(fails ? `\n${fails} failed` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
