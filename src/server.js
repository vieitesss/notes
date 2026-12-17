import http from "node:http";
import path from "node:path";
import { readFileSync, realpathSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createStore } from "./store.js";

const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));
const BUILD_FILE = fileURLToPath(new URL("../BUILD", import.meta.url));
const MAX_BODY_BYTES = 1024 * 1024;

function readBuildId() {
  if (process.env.NOTES_BUILD) return process.env.NOTES_BUILD.trim();
  try {
    return readFileSync(BUILD_FILE, "utf8").trim() || null;
  } catch {
    return null;
  }
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createServer({ dataDir, publicDir = DEFAULT_PUBLIC_DIR, build = readBuildId() } = {}) {
  if (!dataDir) {
    throw new Error("dataDir is required");
  }

  const store = createStore(dataDir);

  const server = http.createServer(async (req, res) => {
    try {
      await handleRequest(req, res, store, publicDir, build);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      if (err?.name === "StoreError") {
        sendJson(res, storeErrorStatus(err.code), { error: err.message });
        return;
      }
      console.error(err);
      sendJson(res, 500, { error: "Internal server error" });
    }
  });

  return server;
}

function storeErrorStatus(code) {
  if (code === "EXISTS") return 409;
  if (code === "NOT_FOUND") return 404;
  return 400;
}

async function handleRequest(req, res, store, publicDir, build) {
  const rawPath = (req.url ?? "/").split("?")[0];

  if (req.method === "GET" && rawPath === "/health") {
    sendJson(res, 200, build ? { ok: true, build } : { ok: true });
    return;
  }

  if (rawPath === "/api/last-opened") {
    if (req.method === "GET") {
      sendJson(res, 200, { name: await store.getLastOpened() });
      return;
    }
  }

  if (rawPath === "/api/notes") {
    if (req.method === "GET") {
      sendJson(res, 200, { notes: await store.listNotes() });
      return;
    }
    if (req.method === "POST") {
      const body = await readJsonObject(req);
      const content = body.content === undefined ? "" : body.content;
      const created = await store.createNote(body.name, content);
      await store.setLastOpened(created.name);
      sendJson(res, 201, created);
      return;
    }
  }

  if (rawPath.startsWith("/api/notes/")) {
    const name = decodeName(rawPath.slice("/api/notes/".length));
    if (req.method === "GET") {
      const note = await store.readNote(name);
      if (!note) {
        throw new HttpError(404, "Note not found");
      }
      await store.setLastOpened(note.name);
      sendJson(res, 200, note);
      return;
    }
    if (req.method === "PUT") {
      const body = await readJsonObject(req);
      const saved = await store.saveNote(name, body.content);
      sendJson(res, 200, saved);
      return;
    }
    if (req.method === "PATCH") {
      const body = await readJsonObject(req);
      const renamed = await store.renameNote(name, body.newName);
      await store.setLastOpened(renamed.name);
      sendJson(res, 200, renamed);
      return;
    }
  }

  if (rawPath.startsWith("/api/")) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  if (req.method === "GET") {
    await serveStatic(res, rawPath, publicDir);
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

async function serveStatic(res, rawPath, publicDir) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    throw new HttpError(400, "Invalid path encoding");
  }
  if (decoded.includes("\0") || decoded.includes("\\")) {
    throw new HttpError(400, "Invalid path");
  }

  const relative = decoded === "/" ? "/index.html" : decoded;
  const root = path.resolve(publicDir);
  const target = path.resolve(root, `.${relative}`);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new HttpError(400, "Invalid path");
  }

  let realRoot;
  let realTarget;
  try {
    realRoot = await realpath(root);
    realTarget = await realpath(target);
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") {
      sendText(res, 404, "Not found");
      return;
    }
    throw err;
  }
  if (!realTarget.startsWith(realRoot + path.sep)) {
    throw new HttpError(400, "Invalid path");
  }

  let info;
  try {
    info = await stat(realTarget);
  } catch (err) {
    if (err.code === "ENOENT") {
      sendText(res, 404, "Not found");
      return;
    }
    throw err;
  }
  if (!info.isFile()) {
    sendText(res, 404, "Not found");
    return;
  }

  const data = await readFile(realTarget);
  const type = CONTENT_TYPES[path.extname(realTarget).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, {
    "content-type": type,
    "content-length": data.length,
  });
  res.end(data);
}

function decodeName(rawName) {
  try {
    return decodeURIComponent(rawName);
  } catch {
    throw new HttpError(400, "Invalid note name encoding");
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonObject(req) {
  const body = await readJsonBody(req);
  if (!isPlainObject(body)) {
    throw new HttpError(400, "Request body must be a JSON object");
  }
  return body;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(new HttpError(413, "Request body too large"));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString("utf8");
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, "Invalid JSON body"));
      }
    });
    req.on("error", fail);
  });
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function resolveEntryPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolveEntryPath(process.argv[1]) === resolveEntryPath(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  const server = createServer({ dataDir });
  server.listen(port, () => {
    const address = server.address();
    console.log(`Notes backend listening on port ${address.port}`);
  });
}
