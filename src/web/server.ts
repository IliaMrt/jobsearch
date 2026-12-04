#!/usr/bin/env node
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { withClient } from "../db/index.js";
import {
  fetchJobDetail,
  fetchKanbanBoard,
  upsertJobActionStatus,
} from "../db/crm.js";

loadDotenv();

const ROOT = join(fileURLToPath(import.meta.url), "..");
const STATIC = join(ROOT, "static");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function serveStatic(path: string, res: ServerResponse): Promise<void> {
  const file = join(STATIC, path === "/" ? "index.html" : path);
  try {
    const buf = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "text/plain" });
    res.end(buf);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
}

const STATUS_BY_COLUMN: Record<string, string | null> = {
  new: null,
  applied: "applied",
  maybe: "maybe",
  skipped: "skipped",
};

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;

  if (path === "/api/board") {
    if (!process.env.DATABASE_URL) {
      json(res, 200, { columns: [] });
      return;
    }
    const board = await withClient((client) => fetchKanbanBoard(client));
    json(res, 200, board);
    return;
  }

  const jobMatch = /^\/api\/job\/([^/]+)$/.exec(path);
  if (jobMatch && req.method === "GET") {
    if (!process.env.DATABASE_URL) {
      json(res, 404, { error: "no db" });
      return;
    }
    const detail = await withClient((client) =>
      fetchJobDetail(client, jobMatch[1]!),
    );
    if (!detail) json(res, 404, { error: "not found" });
    else json(res, 200, detail);
    return;
  }

  const moveMatch = /^\/api\/job\/([^/]+)\/move$/.exec(path);
  if (moveMatch && req.method === "POST") {
    if (!process.env.DATABASE_URL) {
      json(res, 503, { error: "no db" });
      return;
    }
    const raw = await readBody(req);
    let column = "";
    try {
      column = String(JSON.parse(raw || "{}").status ?? "");
    } catch {
      json(res, 400, { error: "invalid json" });
      return;
    }
  const status = STATUS_BY_COLUMN[column];
    if (status === undefined) {
      json(res, 400, { error: "invalid column" });
      return;
    }
    const result = await withClient((client) =>
      upsertJobActionStatus(client, moveMatch[1]!, status),
    );
    json(res, 200, { ok: true, ...result });
    return;
  }

  if (path === "/" || path === "/index.html") {
    await serveStatic("index.html", res);
    return;
  }
  if (path === "/app.js" || path === "/styles.css") {
    await serveStatic(path.slice(1), res);
    return;
  }

  res.writeHead(404);
  res.end("not found");
}

const port = Number(process.env.JOBSEARCH_WEB_PORT ?? 8787);
const host = process.env.JOBSEARCH_WEB_HOST ?? "127.0.0.1";
createServer((req, res) => {
  handle(req, res).catch((err) => {
    json(res, 500, { error: err instanceof Error ? err.message : String(err) });
  });
}).listen(port, host, () => {
  console.log(`[web] http://${host}:${port}`);
});