import http from "node:http";
import { fileURLToPath } from "node:url";
import { createStore } from "./store.js";

const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));
const MAX_BODY_BYTES = 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createServer({ dataDir, publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  if (!dataDir) {
    throw new Error("dataDir is required");
  }

  const store = createStore(dataDir);

  const server = http.createServer(async (req, res) => {
    try {
      await handleRequest(req, res, store, publicDir);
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

async function handleRequest(req, res, store, publicDir) {
  const rawPath = (req.url ?? "/").split("?")[0];

  if (req.method === "GET" && rawPath === "/health") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (rawPath === "/api/notes") {
    if (req.method === "GET") {
      sendJson(res, 200, { notes: await store.listNotes() });
      return;
    }
    if (req.method === "POST") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) {
        throw new HttpError(400, "Request body must be a JSON object");
      }
      const created = await store.createNote(body.name, body.content ?? "");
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
      sendJson(res, 200, note);
      return;
    }
    if (req.method === "PUT") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) {
        throw new HttpError(400, "Request body must be a JSON object");
      }
      const saved = await store.saveNote(name, body.content);
      sendJson(res, 200, saved);
      return;
    }
    if (req.method === "PATCH") {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) {
        throw new HttpError(400, "Request body must be a JSON object");
      }
      const renamed = await store.renameNote(name, body.newName);
      sendJson(res, 200, renamed);
      return;
    }
  }

  if (rawPath.startsWith("/api/")) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  sendJson(res, 404, { error: "Not found" });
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
