import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer } from "../src/server.js";

async function startServer(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "notes-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataDir = options.dataDir ?? path.join(root, "data");
  const publicDir = options.publicDir ?? path.join(root, "public");
  const server = createServer({ dataDir, publicDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, dataDir, publicDir, root };
}

function request(port, rawPath, { method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    let payload;
    if (body !== undefined) {
      payload = typeof body === "string" ? body : JSON.stringify(body);
      headers["content-type"] = "application/json";
      headers["content-length"] = Buffer.byteLength(payload);
    }
    const req = http.request(
      { host: "127.0.0.1", port, path: rawPath, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

test("GET /health returns ok", async (t) => {
  const { port } = await startServer(t);
  const res = await request(port, "/health");
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { ok: true });
});

test("POST /api/notes creates a note and GET /api/notes/:name reads it", async (t) => {
  const { port, dataDir } = await startServer(t);
  const created = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "shopping", content: "milk" },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.name, "shopping");
  assert.equal(created.json.content, "milk");
  assert.match(created.json.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(await readFile(path.join(dataDir, "shopping.txt"), "utf8"), "milk");

  const read = await request(port, "/api/notes/shopping");
  assert.equal(read.status, 200);
  assert.deepEqual(read.json, {
    name: "shopping",
    content: "milk",
    updatedAt: created.json.updatedAt,
  });
});

test("PUT /api/notes/:name updates a note's content", async (t) => {
  const { port, dataDir } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "todo", content: "old" },
  });

  const updated = await request(port, "/api/notes/todo", {
    method: "PUT",
    body: { content: "new" },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.name, "todo");
  assert.equal(updated.json.content, "new");
  assert.match(updated.json.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(await readFile(path.join(dataDir, "todo.txt"), "utf8"), "new");

  const read = await request(port, "/api/notes/todo");
  assert.deepEqual(read.json, {
    name: "todo",
    content: "new",
    updatedAt: updated.json.updatedAt,
  });
});

test("PATCH /api/notes/:name renames a note", async (t) => {
  const { port, dataDir } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "draft", content: "body" },
  });

  const renamed = await request(port, "/api/notes/draft", {
    method: "PATCH",
    body: { newName: "final" },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.json.name, "final");
  assert.match(renamed.json.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(Object.keys(renamed.json).sort(), ["name", "updatedAt"]);
  assert.equal(await readFile(path.join(dataDir, "final.txt"), "utf8"), "body");
  await assert.rejects(readFile(path.join(dataDir, "draft.txt"), "utf8"), { code: "ENOENT" });

  assert.equal((await request(port, "/api/notes/draft")).status, 404);
  const read = await request(port, "/api/notes/final");
  assert.equal(read.status, 200);
  assert.equal(read.json.content, "body");
});

test("GET /api/notes lists .txt notes sorted by updatedAt descending", async (t) => {
  const { port, dataDir } = await startServer(t);
  await request(port, "/api/notes", { method: "POST", body: { name: "older", content: "a" } });
  await request(port, "/api/notes", { method: "POST", body: { name: "newer", content: "b" } });
  await utimes(path.join(dataDir, "older.txt"), new Date("2024-01-01T00:00:00Z"), new Date("2024-01-01T00:00:00Z"));
  await utimes(path.join(dataDir, "newer.txt"), new Date("2025-01-01T00:00:00Z"), new Date("2025-01-01T00:00:00Z"));
  await writeFile(path.join(dataDir, "ignored.md"), "not a note");
  await writeFile(path.join(dataDir, ".tmp-stray"), "temp");

  const res = await request(port, "/api/notes");
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, {
    notes: [
      { name: "newer", updatedAt: "2025-01-01T00:00:00.000Z" },
      { name: "older", updatedAt: "2024-01-01T00:00:00.000Z" },
    ],
  });
});
