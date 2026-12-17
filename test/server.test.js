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

test("API returns 404, 409, and 400 for missing, duplicate, and malformed requests", async (t) => {
  const { port } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "exists", content: "original" },
  });
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "source", content: "keep" },
  });

  assert.equal((await request(port, "/api/notes/missing")).status, 404);

  const duplicate = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "exists", content: "other" },
  });
  assert.equal(duplicate.status, 409);
  assert.equal((await request(port, "/api/notes/exists")).json.content, "original");

  const missingName = await request(port, "/api/notes", { method: "POST", body: { content: "x" } });
  assert.equal(missingName.status, 400);

  const badContent = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "badcontent", content: 42 },
  });
  assert.equal(badContent.status, 400);

  const malformed = await request(port, "/api/notes", { method: "POST", body: "{" });
  assert.equal(malformed.status, 400);

  const notObject = await request(port, "/api/notes", { method: "POST", body: "[]" });
  assert.equal(notObject.status, 400);

  const putNoContent = await request(port, "/api/notes/exists", { method: "PUT", body: {} });
  assert.equal(putNoContent.status, 400);

  const renameMissing = await request(port, "/api/notes/missing", {
    method: "PATCH",
    body: { newName: "whatever" },
  });
  assert.equal(renameMissing.status, 404);

  const renameConflict = await request(port, "/api/notes/source", {
    method: "PATCH",
    body: { newName: "exists" },
  });
  assert.equal(renameConflict.status, 409);
  assert.equal((await request(port, "/api/notes/source")).json.content, "keep");
  assert.equal((await request(port, "/api/notes/exists")).json.content, "original");
});

test("note names are validated and trailing .txt is stripped", async (t) => {
  const { port, dataDir } = await startServer(t);

  const created = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "plan.txt", content: "one" },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.name, "plan");
  assert.equal(await readFile(path.join(dataDir, "plan.txt"), "utf8"), "one");
  const read = await request(port, "/api/notes/plan.txt");
  assert.equal(read.status, 200);
  assert.equal(read.json.name, "plan");
  assert.equal(read.json.content, "one");

  const invalidNames = [
    "",
    "   ",
    ".hidden",
    "..",
    "a/b",
    "a\\b",
    "bad\u0000name",
    "x".repeat(201),
  ];
  for (const name of invalidNames) {
    const res = await request(port, "/api/notes", {
      method: "POST",
      body: { name, content: "nope" },
    });
    assert.equal(res.status, 400, `expected 400 for name ${JSON.stringify(name)}`);
  }

  const maxLength = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "y".repeat(200), content: "ok" },
  });
  assert.equal(maxLength.status, 201);

  const invalidPathNames = ["a%2Fb", "a%5Cb", ".hidden", "..", "bad%00name"];
  for (const encoded of invalidPathNames) {
    const res = await request(port, `/api/notes/${encoded}`);
    assert.equal(res.status, 400, `expected 400 for path name ${encoded}`);
  }

  const invalidRename = await request(port, "/api/notes/plan", {
    method: "PATCH",
    body: { newName: "../evil" },
  });
  assert.equal(invalidRename.status, 400);
  assert.equal((await request(port, "/api/notes/plan")).status, 200);
});

test("path traversal is rejected for note names", async (t) => {
  const { port, root } = await startServer(t);

  for (const encoded of ["..%2Fescape", "%2e%2e%2f%2e%2e%2fetc%2fpasswd", "..%5Csecret"]) {
    const res = await request(port, `/api/notes/${encoded}`);
    assert.equal(res.status, 400, `expected 400 for ${encoded}`);
  }

  const create = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "../escape", content: "x" },
  });
  assert.equal(create.status, 400);
  await assert.rejects(readFile(path.join(root, "escape.txt"), "utf8"), { code: "ENOENT" });

  await request(port, "/api/notes", { method: "POST", body: { name: "real", content: "x" } });
  const rename = await request(port, "/api/notes/real", {
    method: "PATCH",
    body: { newName: "../../escape" },
  });
  assert.equal(rename.status, 400);
  await assert.rejects(readFile(path.join(root, "escape.txt"), "utf8"), { code: "ENOENT" });
  assert.equal((await request(port, "/api/notes/real")).status, 200);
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
