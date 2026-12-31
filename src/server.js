import http from "node:http";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createStore } from "./store.js";

const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));
const BUILD_FILE = fileURLToPath(new URL("../BUILD", import.meta.url));
const MAX_BODY_BYTES = 1024 * 1024;
const V1_PREFIX = "/api/v1";
const DOCS_PATH = "/llms.txt";
const MAX_V1_CONTENT_BYTES = 512 * 1024;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_MATCHES_PER_NOTE = 5;
const MAX_MATCH_TEXT_LENGTH = 200;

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

class ApiError extends Error {
  constructor(status, code, message, { headers, extra } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
    this.extra = extra;
  }
}

export function createServer({
  dataDir,
  publicDir = DEFAULT_PUBLIC_DIR,
  build = readBuildId(),
  apiToken,
} = {}) {
  if (!dataDir) {
    throw new Error("dataDir is required");
  }

  const store = createStore(dataDir);
  const rawToken = apiToken === undefined ? (process.env.NOTES_API_TOKEN ?? "") : apiToken;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";

  const server = http.createServer(async (req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0];
    if (isV1Path(rawPath)) {
      try {
        await handleV1(req, res, store, token);
      } catch (err) {
        sendV1Error(res, err);
      }
      return;
    }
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

function isV1Path(rawPath) {
  return rawPath === V1_PREFIX || rawPath.startsWith(`${V1_PREFIX}/`);
}

function storeErrorStatus(code) {
  if (code === "EXISTS") return 409;
  if (code === "NOT_FOUND") return 404;
  if (code === "REVISION_CONFLICT") return 409;
  return 400;
}

const V1_STORE_ERRORS = {
  EXISTS: [409, "note_exists"],
  NOT_FOUND: [404, "note_not_found"],
  INVALID_NAME: [400, "invalid_name"],
  INVALID_CONTENT: [400, "invalid_content"],
  INVALID_TEXT: [400, "invalid_text"],
  INVALID_OLD_TEXT: [400, "invalid_old_text"],
  REVISION_CONFLICT: [409, "revision_conflict"],
  TEXT_NOT_FOUND: [409, "text_not_found"],
  TEXT_NOT_UNIQUE: [409, "text_not_unique"],
  TOO_LARGE: [413, "note_too_large"],
};

function sendV1Error(res, err) {
  if (err instanceof ApiError) {
    sendJson(
      res,
      err.status,
      { error: err.message, code: err.code, docs: DOCS_PATH, ...(err.extra ?? {}) },
      err.headers,
    );
    return;
  }
  if (err?.name === "StoreError") {
    const [status, code] = V1_STORE_ERRORS[err.code] ?? [400, "invalid_request"];
    const extra =
      err.code === "REVISION_CONFLICT"
        ? { currentRevision: err.details?.currentRevision }
        : undefined;
    sendJson(res, status, { error: err.message, code, docs: DOCS_PATH, ...(extra ?? {}) });
    return;
  }
  console.error(err);
  sendJson(res, 500, { error: "Internal server error", code: "internal_error", docs: DOCS_PATH });
}

function tokensEqual(provided, expected) {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function hasValidToken(req, expected) {
  const header = req.headers.authorization;
  if (typeof header !== "string") return false;
  const match = /^Bearer (.+)$/i.exec(header.trim());
  if (!match) return false;
  const provided = match[1].trim();
  if (!provided) return false;
  return tokensEqual(provided, expected);
}

function methodNotAllowed(allow) {
  return new ApiError(405, "method_not_allowed", `Method not allowed. Use ${allow}.`, {
    headers: { allow },
  });
}

async function handleV1(req, res, store, apiToken) {
  if (!apiToken) {
    throw new ApiError(
      503,
      "api_disabled",
      "Agent API is disabled: set NOTES_API_TOKEN to enable it.",
    );
  }
  if (!hasValidToken(req, apiToken)) {
    throw new ApiError(401, "unauthorized", "Missing or invalid bearer token.", {
      headers: { "www-authenticate": "Bearer" },
    });
  }

  const url = new URL(req.url ?? "/", "http://localhost");
  const rawPath = url.pathname;

  if (rawPath === "/api/v1/notes") {
    if (req.method === "GET") {
      const limit = parseLimit(url.searchParams);
      const notes = await store.listNotes();
      sendJson(res, 200, { notes: notes.slice(0, limit) });
      return;
    }
    if (req.method === "POST") {
      const body = await readV1JsonObject(req);
      const content = body.content === undefined ? "" : body.content;
      const created = await store.createNote(body.name, content, { maxBytes: MAX_V1_CONTENT_BYTES });
      sendJson(res, 201, created);
      return;
    }
    throw methodNotAllowed("GET, POST");
  }

  if (rawPath === "/api/v1/search") {
    if (req.method !== "GET") throw methodNotAllowed("GET");
    const q = url.searchParams.get("q");
    if (q === null || q.trim() === "") {
      throw new ApiError(400, "invalid_query", "Query parameter q is required");
    }
    const limit = parseLimit(url.searchParams);
    const results = await searchNotes(store, q, limit);
    sendJson(res, 200, { results });
    return;
  }

  if (rawPath.startsWith("/api/v1/notes/")) {
    const rest = rawPath.slice("/api/v1/notes/".length);
    if (rest.endsWith("/append")) {
      const rawName = rest.slice(0, -"/append".length);
      if (rawName.length > 0 && !rawName.includes("/")) {
        if (req.method !== "POST") throw methodNotAllowed("POST");
        const name = decodeNameV1(rawName);
        const body = await readV1JsonObject(req);
        const appended = await store.appendNote(name, body.text, {
          create: body.create === true,
          maxBytes: MAX_V1_CONTENT_BYTES,
        });
        sendJson(res, 200, appended);
        return;
      }
    } else if (rest.length > 0 && !rest.includes("/")) {
      if (!["GET", "PUT", "PATCH"].includes(req.method)) {
        throw methodNotAllowed("GET, PUT, PATCH");
      }
      const name = decodeNameV1(rest);
      if (req.method === "GET") {
        const note = await store.readNote(name);
        if (!note) {
          throw new ApiError(404, "note_not_found", "Note not found");
        }
        sendJson(res, 200, note);
        return;
      }
      if (req.method === "PUT") {
        const body = await readV1JsonObject(req);
        if (typeof body.revision !== "string") {
          throw new ApiError(400, "revision_required", "revision is required");
        }
        const saved = await store.saveNote(name, body.content, {
          revision: body.revision,
          maxBytes: MAX_V1_CONTENT_BYTES,
        });
        sendJson(res, 200, saved);
        return;
      }
      const body = await readV1JsonObject(req);
      const patched = await store.patchNote(name, body.oldText, body.newText, {
        revision: body.revision,
        maxBytes: MAX_V1_CONTENT_BYTES,
      });
      sendJson(res, 200, patched);
      return;
    }
  }

  throw new ApiError(404, "route_not_found", "Route not found");
}

function decodeNameV1(rawName) {
  try {
    return decodeURIComponent(rawName);
  } catch {
    throw new ApiError(400, "invalid_name", "Invalid note name encoding");
  }
}

async function searchNotes(store, query, limit) {
  const needle = query.toLowerCase();
  const listed = await store.listNotes();
  const results = [];
  for (const { name, updatedAt } of listed) {
    if (results.length >= limit) break;
    const note = await store.readNote(name);
    if (!note) continue;
    const nameHit = name.toLowerCase().includes(needle);
    const matches = findMatches(note.content, needle);
    if (nameHit || matches.length > 0) {
      results.push({ name, updatedAt, matches });
    }
  }
  return results;
}

function findMatches(content, needle) {
  const matches = [];
  if (content.length === 0) return matches;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length && matches.length < MAX_MATCHES_PER_NOTE; i++) {
    const line = lines[i];
    if (line.toLowerCase().includes(needle)) {
      const text =
        line.length > MAX_MATCH_TEXT_LENGTH ? line.slice(0, MAX_MATCH_TEXT_LENGTH) : line;
      matches.push({ line: i + 1, text });
    }
  }
  return matches;
}

function parseLimit(params) {
  const raw = params.get("limit");
  if (raw === null) return DEFAULT_LIMIT;
  if (!/^\d+$/.test(raw)) {
    throw new ApiError(400, "invalid_limit", "limit must be an integer between 1 and 200");
  }
  const limit = Number(raw);
  if (limit < 1 || limit > MAX_LIMIT) {
    throw new ApiError(400, "invalid_limit", "limit must be an integer between 1 and 200");
  }
  return limit;
}

async function readV1JsonObject(req) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.status === 413) {
        throw new ApiError(413, "payload_too_large", err.message);
      }
      throw new ApiError(err.status, "invalid_json", err.message);
    }
    throw err;
  }
  if (!isPlainObject(body)) {
    throw new ApiError(400, "invalid_body", "Request body must be a JSON object");
  }
  return body;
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
      const saved = await store.saveNote(name, body.content, { revision: body.revision });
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
    if (req.method === "DELETE") {
      const deleted = await store.deleteNote(name);
      sendJson(res, 200, deleted);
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

function sendJson(res, status, body, headers = undefined) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    ...(headers ?? {}),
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
