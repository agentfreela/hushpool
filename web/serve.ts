import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../dist", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".json": "application/json", ".woff": "font/woff", ".png": "image/png",
  ".jpg": "image/jpeg", ".vtt": "text/vtt; charset=utf-8",
};
const port = Number(process.argv[2] ?? 5173);

createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url!, "http://localhost").pathname));
  const file = [path, `${path}.html`, join(path, "index.html")].map((name) => join(root, name)).find((name) => existsSync(name) && statSync(name).isFile());
  if (!file?.startsWith(root)) {
    response.writeHead(404).end("Not found");
    return;
  }
  response.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-embedder-policy": "require-corp",
    "cache-control": "no-store",
  });
  createReadStream(file).pipe(response);
}).listen(port, "127.0.0.1", () => console.log(`Hushpool at http://localhost:${port}`));
