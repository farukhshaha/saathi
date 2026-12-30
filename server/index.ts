import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createApiMiddleware } from "./middleware";

// Load .env locally without extra dependencies (never overwrites existing env vars)
const envPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key && !(key in process.env)) process.env[key] = val;
  }
}

const PORT = Number(process.env.PORT ?? 8787);
const DIST_DIR = path.resolve(process.cwd(), "dist");
const api = createApiMiddleware();

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  api(req, res, () => {
    const reqPath = (req.url ?? "/").split("?")[0] ?? "/";
    let filePath = path.join(DIST_DIR, reqPath === "/" ? "index.html" : reqPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, "index.html");
    }
    const ext = path.extname(filePath);
    res.setHeader("Content-Type", MIME[ext] ?? "application/octet-stream");
    if (reqPath === "/sw.js") {
      res.setHeader("Cache-Control", "no-cache");
    }
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Saathi server listening on http://localhost:${PORT}`);
});
