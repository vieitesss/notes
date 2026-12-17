import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer } from "../src/server.js";

const TOKEN = "obviously-fake-test-token";

async function startServer(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "notes-v1-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataDir = options.dataDir ?? path.join(root, "data");
  const publicDir = options.publicDir ?? path.join(root, "public");
  const serverOptions = { dataDir, publicDir };
  if (Object.hasOwn(options, "apiToken")) serverOptions.apiToken = options.apiToken;
  const server = createServer(serverOptions);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, dataDir, publicDir, root };
}

function request(port, rawPath, { method = "GET", body, token, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const finalHeaders = { ...headers };
    let payload;
    if (body !== undefined) {
      payload = typeof body === "string" ? body : JSON.stringify(body);
      finalHeaders["content-type"] = "application/json";
      finalHeaders["content-length"] = Buffer.byteLength(payload);
    }
    if (token !== undefined) {
      finalHeaders.authorization = `Bearer ${token}`;
    }
    const req = http.request(
      { host: "127.0.0.1", port, path: rawPath, method, headers: finalHeaders },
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

function v1(port, rawPath, { token = TOKEN, ...options } = {}) {
  return request(port, rawPath, { ...options, token });
}

function assertV1Error(res, status, code) {
  assert.equal(res.status, status, res.text);
  assert.equal(typeof res.json?.error, "string");
  assert.ok(res.json.error.length > 0);
  assert.equal(res.json.code, code);
  assert.equal(res.json.docs, "/llms.txt");
}

async function uiCreate(port, name, content = "") {
  const res = await request(port, "/api/notes", { method: "POST", body: { name, content } });
  assert.equal(res.status, 201, res.text);
  return res.json;
}

async function uiGet(port, name) {
  return request(port, `/api/notes/${encodeURIComponent(name)}`);
}

test("v1 requires a bearer token while the UI routes stay unauthenticated", async (t) => {
  const { port } = await startServer(t, { apiToken: TOKEN });

  const missing = await request(port, "/api/v1/notes");
  assertV1Error(missing, 401, "unauthorized");
  assert.equal(missing.headers["www-authenticate"], "Bearer");
  assert.ok(!missing.text.includes(TOKEN));

  const wrong = await v1(port, "/api/v1/notes", { token: "wrong-obviously-fake-token" });
  assertV1Error(wrong, 401, "unauthorized");
  assert.equal(wrong.headers["www-authenticate"], "Bearer");
  assert.ok(!wrong.text.includes(TOKEN));

  const ok = await v1(port, "/api/v1/notes");
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { notes: [] });

  const ui = await request(port, "/api/notes");
  assert.equal(ui.status, 200);
  assert.deepEqual(ui.json, { notes: [] });
});

test("v1 auth is checked before body parsing, routing and method errors", async (t) => {
  const { port } = await startServer(t, { apiToken: TOKEN });

  const malformed = await request(port, "/api/v1/notes", { method: "POST", body: "{" });
  assertV1Error(malformed, 401, "unauthorized");

  const unknown = await request(port, "/api/v1/does-not-exist");
  assertV1Error(unknown, 401, "unauthorized");

  const wrongMethod = await request(port, "/api/v1/notes", { method: "DELETE" });
  assertV1Error(wrongMethod, 401, "unauthorized");
});

test("v1 fails closed with 503 when NOTES_API_TOKEN is not configured", async (t) => {
  const previous = process.env.NOTES_API_TOKEN;
  delete process.env.NOTES_API_TOKEN;
  t.after(() => {
    if (previous === undefined) delete process.env.NOTES_API_TOKEN;
    else process.env.NOTES_API_TOKEN = previous;
  });

  const { port } = await startServer(t);
  const disabled = await request(port, "/api/v1/notes", { token: TOKEN });
  assertV1Error(disabled, 503, "api_disabled");
  assert.match(disabled.json.error, /NOTES_API_TOKEN/);

  const uiCreateRes = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "human-note", content: "still works" },
  });
  assert.equal(uiCreateRes.status, 201);
  assert.equal((await request(port, "/api/notes")).status, 200);
});

test("apiToken option defaults to trimmed NOTES_API_TOKEN", async (t) => {
  const previous = process.env.NOTES_API_TOKEN;
  process.env.NOTES_API_TOKEN = "  fake-env-token  ";
  t.after(() => {
    if (previous === undefined) delete process.env.NOTES_API_TOKEN;
    else process.env.NOTES_API_TOKEN = previous;
  });

  const { port } = await startServer(t);
  const ok = await request(port, "/api/v1/notes", { token: "fake-env-token" });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { notes: [] });

  const wrong = await request(port, "/api/v1/notes", { token: "different-fake-token" });
  assertV1Error(wrong, 401, "unauthorized");
});

test("v1 errors share a snake_case code, docs link and human message", async (t) => {
  const { port } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "existing", content: "x" } });

  const malformed = await v1(port, "/api/v1/notes", { method: "POST", body: "{" });
  assertV1Error(malformed, 400, "invalid_json");

  const notObject = await v1(port, "/api/v1/notes", { method: "POST", body: "[]" });
  assertV1Error(notObject, 400, "invalid_body");

  const badName = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "../escape", content: "x" },
  });
  assertV1Error(badName, 400, "invalid_name");

  const unknown = await v1(port, "/api/v1/unknown");
  assertV1Error(unknown, 404, "route_not_found");

  const nested = await v1(port, "/api/v1/notes/a/b");
  assertV1Error(nested, 404, "route_not_found");

  const missingNote = await v1(port, "/api/v1/notes/absent");
  assertV1Error(missingNote, 404, "note_not_found");

  const listDelete = await v1(port, "/api/v1/notes", { method: "DELETE" });
  assertV1Error(listDelete, 405, "method_not_allowed");
  assert.equal(listDelete.headers.allow, "GET, POST");

  const searchPost = await v1(port, "/api/v1/search", { method: "POST" });
  assertV1Error(searchPost, 405, "method_not_allowed");
  assert.equal(searchPost.headers.allow, "GET");

  const noteDelete = await v1(port, "/api/v1/notes/existing", { method: "DELETE" });
  assertV1Error(noteDelete, 405, "method_not_allowed");
  assert.equal(noteDelete.headers.allow, "GET, PUT, PATCH");

  const appendGet = await v1(port, "/api/v1/notes/existing/append");
  assertV1Error(appendGet, 405, "method_not_allowed");
  assert.equal(appendGet.headers.allow, "POST");
});

test("GET /api/v1/notes lists newest first and validates limit", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  await writeFile(path.join(dataDir, "older.txt"), "a");
  await writeFile(path.join(dataDir, "newer.txt"), "b");
  await writeFile(path.join(dataDir, "middle.txt"), "c");
  await utimes(
    path.join(dataDir, "older.txt"),
    new Date("2024-01-01T00:00:00Z"),
    new Date("2024-01-01T00:00:00Z"),
  );
  await utimes(
    path.join(dataDir, "middle.txt"),
    new Date("2024-06-01T00:00:00Z"),
    new Date("2024-06-01T00:00:00Z"),
  );
  await utimes(
    path.join(dataDir, "newer.txt"),
    new Date("2025-01-01T00:00:00Z"),
    new Date("2025-01-01T00:00:00Z"),
  );

  const all = await v1(port, "/api/v1/notes");
  assert.equal(all.status, 200);
  assert.deepEqual(all.json, {
    notes: [
      { name: "newer", updatedAt: "2025-01-01T00:00:00.000Z" },
      { name: "middle", updatedAt: "2024-06-01T00:00:00.000Z" },
      { name: "older", updatedAt: "2024-01-01T00:00:00.000Z" },
    ],
  });

  const limited = await v1(port, "/api/v1/notes?limit=2");
  assert.equal(limited.status, 200);
  assert.deepEqual(limited.json.notes.map((note) => note.name), ["newer", "middle"]);

  for (const badLimit of ["0", "201", "-1", "1.5", "abc", "", " 2"]) {
    const res = await v1(port, `/api/v1/notes?limit=${encodeURIComponent(badLimit)}`);
    assertV1Error(res, 400, "invalid_limit");
  }
});

test("GET /api/v1/notes defaults to a limit of 50", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  for (let i = 0; i < 60; i++) {
    await writeFile(path.join(dataDir, `note-${i}.txt`), "x");
  }
  const res = await v1(port, "/api/v1/notes");
  assert.equal(res.status, 200);
  assert.equal(res.json.notes.length, 50);
});

test("UI routes include a content-derived revision", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const first = await uiCreate(port, "first", "same");
  const second = await uiCreate(port, "second", "same");
  assert.ok(typeof first.revision === "string" && first.revision.length > 0);
  assert.equal(first.revision, second.revision);

  const read = await uiGet(port, "first");
  assert.equal(read.status, 200);
  assert.equal(read.json.revision, first.revision);

  const updated = await request(port, "/api/notes/first", {
    method: "PUT",
    body: { content: "changed" },
  });
  assert.equal(updated.status, 200);
  assert.ok(typeof updated.json.revision === "string" && updated.json.revision.length > 0);
  assert.notEqual(updated.json.revision, first.revision);
  assert.equal((await uiGet(port, "first")).json.revision, updated.json.revision);

  await writeFile(path.join(dataDir, "first.txt"), "same");
  const diskEdited = await uiGet(port, "first");
  assert.equal(diskEdited.status, 200);
  assert.equal(diskEdited.json.content, "same");
  assert.equal(diskEdited.json.revision, second.revision);
});

test("UI PUT honors an optional revision", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await uiCreate(port, "note", "v1");

  const ok = await request(port, "/api/notes/note", {
    method: "PUT",
    body: { content: "v2", revision: created.revision },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.content, "v2");
  assert.notEqual(ok.json.revision, created.revision);

  const stale = await request(port, "/api/notes/note", {
    method: "PUT",
    body: { content: "v3", revision: created.revision },
  });
  assert.equal(stale.status, 409);
  assert.equal(await readFile(path.join(dataDir, "note.txt"), "utf8"), "v2");

  const missing = await request(port, "/api/notes/ghost", {
    method: "PUT",
    body: { content: "nope", revision: created.revision },
  });
  assert.equal(missing.status, 404);
  await assert.rejects(readFile(path.join(dataDir, "ghost.txt"), "utf8"), { code: "ENOENT" });

  const noRevision = await request(port, "/api/notes/ghost", {
    method: "PUT",
    body: { content: "created" },
  });
  assert.equal(noRevision.status, 200);
  assert.equal(await readFile(path.join(dataDir, "ghost.txt"), "utf8"), "created");

  const overwrite = await request(port, "/api/notes/note", {
    method: "PUT",
    body: { content: "last-write-wins" },
  });
  assert.equal(overwrite.status, 200);
  assert.equal(await readFile(path.join(dataDir, "note.txt"), "utf8"), "last-write-wins");
});

test("POST /api/v1/notes creates a note and returns its revision", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "first", content: "hello" },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.json).sort(), ["content", "name", "revision", "updatedAt"]);
  assert.equal(created.json.name, "first");
  assert.equal(created.json.content, "hello");
  assert.ok(typeof created.json.revision === "string" && created.json.revision.length > 0);
  assert.match(created.json.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(await readFile(path.join(dataDir, "first.txt"), "utf8"), "hello");

  const duplicate = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "first", content: "other" },
  });
  assertV1Error(duplicate, 409, "note_exists");
  assert.equal(await readFile(path.join(dataDir, "first.txt"), "utf8"), "hello");

  const blank = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "blank.txt" },
  });
  assert.equal(blank.status, 201);
  assert.equal(blank.json.name, "blank");
  assert.equal(blank.json.content, "");
  assert.equal(await readFile(path.join(dataDir, "blank.txt"), "utf8"), "");
});

test("GET /api/v1/notes/:name reads content and a content-derived revision", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "readable", content: "original" },
  });
  assert.equal(created.status, 201);

  const read = await v1(port, "/api/v1/notes/readable");
  assert.equal(read.status, 200);
  assert.deepEqual(Object.keys(read.json).sort(), ["content", "name", "revision", "updatedAt"]);
  assert.equal(read.json.name, "readable");
  assert.equal(read.json.content, "original");
  assert.equal(read.json.revision, created.json.revision);

  await writeFile(path.join(dataDir, "readable.txt"), "edited on disk");
  const diskEdited = await v1(port, "/api/v1/notes/readable");
  assert.equal(diskEdited.status, 200);
  assert.equal(diskEdited.json.content, "edited on disk");
  assert.notEqual(diskEdited.json.revision, created.json.revision);

  const missing = await v1(port, "/api/v1/notes/missing");
  assertV1Error(missing, 404, "note_not_found");
});

test("PUT /api/v1/notes/:name requires a revision and never creates a note", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "doc", content: "v1" },
  });
  assert.equal(created.status, 201);

  const noRevision = await v1(port, "/api/v1/notes/doc", {
    method: "PUT",
    body: { content: "nope" },
  });
  assertV1Error(noRevision, 400, "revision_required");
  assert.equal(await readFile(path.join(dataDir, "doc.txt"), "utf8"), "v1");

  const missing = await v1(port, "/api/v1/notes/ghost", {
    method: "PUT",
    body: { content: "nope", revision: created.json.revision },
  });
  assertV1Error(missing, 404, "note_not_found");
  await assert.rejects(readFile(path.join(dataDir, "ghost.txt"), "utf8"), { code: "ENOENT" });

  const stale = await v1(port, "/api/v1/notes/doc", {
    method: "PUT",
    body: { content: "stale overwrite", revision: "not-the-current-revision" },
  });
  assertV1Error(stale, 409, "revision_conflict");
  assert.equal(stale.json.currentRevision, created.json.revision);
  assert.equal(await readFile(path.join(dataDir, "doc.txt"), "utf8"), "v1");

  const updated = await v1(port, "/api/v1/notes/doc", {
    method: "PUT",
    body: { content: "v2", revision: created.json.revision },
  });
  assert.equal(updated.status, 200);
  assert.deepEqual(Object.keys(updated.json).sort(), ["content", "name", "revision", "updatedAt"]);
  assert.equal(updated.json.content, "v2");
  assert.notEqual(updated.json.revision, created.json.revision);
  assert.equal(await readFile(path.join(dataDir, "doc.txt"), "utf8"), "v2");

  const staleAgain = await v1(port, "/api/v1/notes/doc", {
    method: "PUT",
    body: { content: "v3", revision: created.json.revision },
  });
  assertV1Error(staleAgain, 409, "revision_conflict");
  assert.equal(staleAgain.json.currentRevision, updated.json.revision);
  assert.equal(await readFile(path.join(dataDir, "doc.txt"), "utf8"), "v2");
});

test("concurrent v1 PUTs with one revision give exactly one 200", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "race", content: "base" },
  });
  const revision = created.json.revision;

  const attempts = Array.from({ length: 5 }, (_, i) => ({
    content: `attempt-${i}`,
    pending: v1(port, "/api/v1/notes/race", {
      method: "PUT",
      body: { content: `attempt-${i}`, revision },
    }),
  }));
  const results = await Promise.all(
    attempts.map(async ({ content, pending }) => ({ content, res: await pending })),
  );

  const statuses = results.map(({ res }) => res.status).sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409, 409, 409, 409]);
  const winners = results.filter(({ res }) => res.status === 200);
  assert.equal(winners.length, 1);
  assert.equal(await readFile(path.join(dataDir, "race.txt"), "utf8"), winners[0].content);
  for (const { res } of results) {
    if (res.status === 200) continue;
    assert.equal(res.json.code, "revision_conflict");
    assert.equal(res.json.currentRevision, winners[0].res.json.revision);
  }
});

test("a human UI PUT between an agent read and PUT gives the agent 409", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "shared", content: "agent draft" },
  });
  const agentRead = await v1(port, "/api/v1/notes/shared");
  assert.equal(agentRead.status, 200);

  const humanSave = await request(port, "/api/notes/shared", {
    method: "PUT",
    body: { content: "human wrote this" },
  });
  assert.equal(humanSave.status, 200);
  assert.equal(await readFile(path.join(dataDir, "shared.txt"), "utf8"), "human wrote this");

  const agentWrite = await v1(port, "/api/v1/notes/shared", {
    method: "PUT",
    body: { content: "agent overwrite", revision: agentRead.json.revision },
  });
  assertV1Error(agentWrite, 409, "revision_conflict");
  assert.equal(agentWrite.json.currentRevision, humanSave.json.revision);
  assert.equal(await readFile(path.join(dataDir, "shared.txt"), "utf8"), "human wrote this");
  assert.equal((await v1(port, "/api/v1/notes/shared")).json.content, "human wrote this");
});

test("a human UI rename between an agent read and PUT gives the agent 404", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "draft", content: "keep" },
  });
  const agentRead = await v1(port, "/api/v1/notes/draft");
  assert.equal(agentRead.status, 200);

  const renamed = await request(port, "/api/notes/draft", {
    method: "PATCH",
    body: { newName: "final" },
  });
  assert.equal(renamed.status, 200);

  const agentWrite = await v1(port, "/api/v1/notes/draft", {
    method: "PUT",
    body: { content: "agent overwrite", revision: agentRead.json.revision },
  });
  assertV1Error(agentWrite, 404, "note_not_found");
  await assert.rejects(readFile(path.join(dataDir, "draft.txt"), "utf8"), { code: "ENOENT" });
  assert.equal(await readFile(path.join(dataDir, "final.txt"), "utf8"), "keep");
});

test("UI PUT and v1 PUT with the same revision serialise so exactly one wins", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "contested", content: "base" },
  });
  const revision = created.json.revision;

  const [uiRes, agentRes] = await Promise.all([
    request(port, "/api/notes/contested", {
      method: "PUT",
      body: { content: "ui content", revision },
    }),
    v1(port, "/api/v1/notes/contested", {
      method: "PUT",
      body: { content: "agent content", revision },
    }),
  ]);

  const statuses = [uiRes.status, agentRes.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);
  const winnerContent = uiRes.status === 200 ? "ui content" : "agent content";
  assert.equal(await readFile(path.join(dataDir, "contested.txt"), "utf8"), winnerContent);
});

test("POST /api/v1/notes/:name/append inserts a newline only when needed", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "log", content: "line1" },
  });

  const second = await v1(port, "/api/v1/notes/log/append", {
    method: "POST",
    body: { text: "line2" },
  });
  assert.equal(second.status, 200);
  assert.deepEqual(Object.keys(second.json).sort(), ["content", "name", "revision", "updatedAt"]);
  assert.equal(second.json.content, "line1\nline2");
  assert.notEqual(second.json.revision, created.json.revision);
  assert.equal(await readFile(path.join(dataDir, "log.txt"), "utf8"), "line1\nline2");

  const third = await v1(port, "/api/v1/notes/log/append", {
    method: "POST",
    body: { text: "line3\n" },
  });
  assert.equal(third.status, 200);
  assert.equal(third.json.content, "line1\nline2\nline3\n");

  const fourth = await v1(port, "/api/v1/notes/log/append", {
    method: "POST",
    body: { text: "line4" },
  });
  assert.equal(fourth.status, 200);
  assert.equal(fourth.json.content, "line1\nline2\nline3\nline4");
  assert.equal(await readFile(path.join(dataDir, "log.txt"), "utf8"), "line1\nline2\nline3\nline4");

  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "empty", content: "" } });
  const first = await v1(port, "/api/v1/notes/empty/append", {
    method: "POST",
    body: { text: "first" },
  });
  assert.equal(first.status, 200);
  assert.equal(first.json.content, "first");
});

test("v1 append handles missing notes with and without create", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });

  const missing = await v1(port, "/api/v1/notes/missing/append", {
    method: "POST",
    body: { text: "hello" },
  });
  assertV1Error(missing, 404, "note_not_found");
  await assert.rejects(readFile(path.join(dataDir, "missing.txt"), "utf8"), { code: "ENOENT" });

  const created = await v1(port, "/api/v1/notes/fresh/append", {
    method: "POST",
    body: { text: "hello", create: true },
  });
  assert.equal(created.status, 200);
  assert.equal(created.json.name, "fresh");
  assert.equal(created.json.content, "hello");
  assert.ok(typeof created.json.revision === "string" && created.json.revision.length > 0);
  assert.equal(await readFile(path.join(dataDir, "fresh.txt"), "utf8"), "hello");

  const existing = await v1(port, "/api/v1/notes/fresh/append", {
    method: "POST",
    body: { text: "again", create: true },
  });
  assert.equal(existing.status, 200);
  assert.equal(existing.json.content, "hello\nagain");
});

test("v1 append rejects empty or non-string text", async (t) => {
  const { port } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "note", content: "base" } });

  for (const body of [{ text: "" }, {}, { text: 42 }, { text: null }]) {
    const res = await v1(port, "/api/v1/notes/note/append", { method: "POST", body });
    assertV1Error(res, 400, "invalid_text");
  }
  assert.equal((await v1(port, "/api/v1/notes/note")).json.content, "base");
});

test("concurrent appends all survive", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "concurrent", content: "base" },
  });

  const pending = Array.from({ length: 10 }, (_, i) =>
    v1(port, "/api/v1/notes/concurrent/append", {
      method: "POST",
      body: { text: `line-${i}` },
    }),
  );
  const results = await Promise.all(pending);
  for (const res of results) {
    assert.equal(res.status, 200, res.text);
  }

  const finalContent = await readFile(path.join(dataDir, "concurrent.txt"), "utf8");
  const lines = finalContent.split("\n");
  assert.equal(lines.length, 11);
  assert.deepEqual(
    [...lines].sort(),
    ["base", ...Array.from({ length: 10 }, (_, i) => `line-${i}`)].sort(),
  );
  assert.equal(results.at(-1).status, 200);
});

test("PATCH /api/v1/notes/:name replaces oldText literally", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "price", content: "The price is X dollars" },
  });

  const patched = await v1(port, "/api/v1/notes/price", {
    method: "PATCH",
    body: { oldText: "X", newText: "$$ $& $1 $' $`" },
  });
  assert.equal(patched.status, 200);
  assert.deepEqual(Object.keys(patched.json).sort(), ["content", "name", "revision", "updatedAt"]);
  assert.equal(patched.json.content, "The price is $$ $& $1 $' $` dollars");
  assert.notEqual(patched.json.revision, created.json.revision);
  assert.equal(
    await readFile(path.join(dataDir, "price.txt"), "utf8"),
    "The price is $$ $& $1 $' $` dollars",
  );

  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "literal", content: "a $b c" } });
  const literal = await v1(port, "/api/v1/notes/literal", {
    method: "PATCH",
    body: { oldText: "$b", newText: "d" },
  });
  assert.equal(literal.status, 200);
  assert.equal(literal.json.content, "a d c");

  const deletion = await v1(port, "/api/v1/notes/literal", {
    method: "PATCH",
    body: { oldText: "d ", newText: "" },
  });
  assert.equal(deletion.status, 200);
  assert.equal(deletion.json.content, "a c");
});

test("PATCH /api/v1/notes/:name requires oldText to occur exactly once", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "text", content: "cat dog cat" },
  });

  const notFound = await v1(port, "/api/v1/notes/text", {
    method: "PATCH",
    body: { oldText: "bird", newText: "fish" },
  });
  assertV1Error(notFound, 409, "text_not_found");
  assert.equal(await readFile(path.join(dataDir, "text.txt"), "utf8"), "cat dog cat");

  const notUnique = await v1(port, "/api/v1/notes/text", {
    method: "PATCH",
    body: { oldText: "cat", newText: "bird" },
  });
  assertV1Error(notUnique, 409, "text_not_unique");
  assert.equal(await readFile(path.join(dataDir, "text.txt"), "utf8"), "cat dog cat");
});

test("PATCH /api/v1/notes/:name validates body and handles missing notes", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "note", content: "base" } });

  for (const body of [
    { oldText: "", newText: "x" },
    { newText: "x" },
    { oldText: 42, newText: "x" },
  ]) {
    const res = await v1(port, "/api/v1/notes/note", { method: "PATCH", body });
    assertV1Error(res, 400, "invalid_old_text");
  }

  const missingNew = await v1(port, "/api/v1/notes/note", {
    method: "PATCH",
    body: { oldText: "base" },
  });
  assertV1Error(missingNew, 400, "invalid_content");
  assert.equal(await readFile(path.join(dataDir, "note.txt"), "utf8"), "base");

  const missingNote = await v1(port, "/api/v1/notes/absent", {
    method: "PATCH",
    body: { oldText: "x", newText: "y" },
  });
  assertV1Error(missingNote, 404, "note_not_found");
  await assert.rejects(readFile(path.join(dataDir, "absent.txt"), "utf8"), { code: "ENOENT" });
});

test("PATCH /api/v1/notes/:name honors an optional revision", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "rev", content: "one two" },
  });

  const stale = await v1(port, "/api/v1/notes/rev", {
    method: "PATCH",
    body: { oldText: "one", newText: "ONE", revision: "not-current" },
  });
  assertV1Error(stale, 409, "revision_conflict");
  assert.equal(stale.json.currentRevision, created.json.revision);
  assert.equal(await readFile(path.join(dataDir, "rev.txt"), "utf8"), "one two");

  const patched = await v1(port, "/api/v1/notes/rev", {
    method: "PATCH",
    body: { oldText: "one", newText: "ONE", revision: created.json.revision },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.content, "ONE two");
  assert.notEqual(patched.json.revision, created.json.revision);

  const staleAfter = await v1(port, "/api/v1/notes/rev", {
    method: "PATCH",
    body: { oldText: "two", newText: "TWO", revision: created.json.revision },
  });
  assertV1Error(staleAfter, 409, "revision_conflict");
  assert.equal(staleAfter.json.currentRevision, patched.json.revision);
  assert.equal(await readFile(path.join(dataDir, "rev.txt"), "utf8"), "ONE two");
});

test("GET /api/v1/search matches names and content case-insensitively and literally", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "alpha", content: "First line\nsecond ALPHA line\nthird line" },
  });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "beta", content: "contains alpha twice\nalpha again" },
  });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "alpha-name", content: "nothing here" },
  });
  await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "regex", content: "a.b literal\naxb not literal" },
  });

  await utimes(
    path.join(dataDir, "alpha.txt"),
    new Date("2025-03-01T00:00:00Z"),
    new Date("2025-03-01T00:00:00Z"),
  );
  await utimes(
    path.join(dataDir, "beta.txt"),
    new Date("2025-02-01T00:00:00Z"),
    new Date("2025-02-01T00:00:00Z"),
  );
  await utimes(
    path.join(dataDir, "alpha-name.txt"),
    new Date("2025-01-01T00:00:00Z"),
    new Date("2025-01-01T00:00:00Z"),
  );

  const search = await v1(port, "/api/v1/search?q=alpha");
  assert.equal(search.status, 200);
  assert.deepEqual(
    search.json.results.map((result) => result.name),
    ["alpha", "beta", "alpha-name"],
  );
  const byName = Object.fromEntries(search.json.results.map((result) => [result.name, result]));
  assert.deepEqual(Object.keys(byName.alpha).sort(), ["matches", "name", "updatedAt"]);
  assert.equal(byName.alpha.updatedAt, "2025-03-01T00:00:00.000Z");
  assert.deepEqual(byName.alpha.matches, [{ line: 2, text: "second ALPHA line" }]);
  assert.deepEqual(byName.beta.matches, [
    { line: 1, text: "contains alpha twice" },
    { line: 2, text: "alpha again" },
  ]);
  assert.deepEqual(byName["alpha-name"].matches, []);

  const upper = await v1(port, "/api/v1/search?q=ALPHA");
  assert.deepEqual(
    upper.json.results.map((result) => result.name),
    ["alpha", "beta", "alpha-name"],
  );

  const limited = await v1(port, "/api/v1/search?q=alpha&limit=2");
  assert.equal(limited.status, 200);
  assert.deepEqual(
    limited.json.results.map((result) => result.name),
    ["alpha", "beta"],
  );

  const literal = await v1(port, "/api/v1/search?q=a.b");
  assert.equal(literal.status, 200);
  assert.deepEqual(literal.json.results.map((result) => result.name), ["regex"]);
  assert.deepEqual(literal.json.results[0].matches, [{ line: 1, text: "a.b literal" }]);
});

test("GET /api/v1/search caps matches per note and truncates long lines", async (t) => {
  const { port } = await startServer(t, { apiToken: TOKEN });
  const manyLines = Array.from({ length: 7 }, (_, i) => `needle on line ${i + 1}`).join("\n");
  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "many", content: manyLines } });
  const longLine = `${"x".repeat(250)}needle${"y".repeat(50)}`;
  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "long", content: longLine } });

  const res = await v1(port, "/api/v1/search?q=needle");
  assert.equal(res.status, 200);
  const byName = Object.fromEntries(res.json.results.map((result) => [result.name, result]));
  assert.equal(byName.many.matches.length, 5);
  assert.deepEqual(
    byName.many.matches.map((match) => match.line),
    [1, 2, 3, 4, 5],
  );
  assert.equal(byName.long.matches.length, 1);
  assert.equal(byName.long.matches[0].line, 1);
  assert.equal(byName.long.matches[0].text.length, 200);
  assert.equal(byName.long.matches[0].text, longLine.slice(0, 200));
});

test("GET /api/v1/search validates q and limit", async (t) => {
  const { port } = await startServer(t, { apiToken: TOKEN });

  for (const rawPath of [
    "/api/v1/search",
    "/api/v1/search?q=",
    "/api/v1/search?q=%20%20",
  ]) {
    const res = await v1(port, rawPath);
    assertV1Error(res, 400, "invalid_query");
  }

  for (const badLimit of ["0", "201", "-1", "1.5", "abc", ""]) {
    const res = await v1(port, `/api/v1/search?q=x&limit=${encodeURIComponent(badLimit)}`);
    assertV1Error(res, 400, "invalid_limit");
  }
});

test("v1 note paths validate names", async (t) => {
  const { port } = await startServer(t, { apiToken: TOKEN });
  for (const encoded of ["..%2Fescape", ".hidden", "bad%00name"]) {
    const read = await v1(port, `/api/v1/notes/${encoded}`);
    assertV1Error(read, 400, "invalid_name");

    const append = await v1(port, `/api/v1/notes/${encoded}/append`, {
      method: "POST",
      body: { text: "x" },
    });
    assertV1Error(append, 400, "invalid_name");
  }
});

test("v1 writes reject resulting content over 512 KiB UTF-8", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const limit = 512 * 1024;

  const exact = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "exact", content: "a".repeat(limit) },
  });
  assert.equal(exact.status, 201);
  assert.equal(exact.json.content.length, limit);

  const createTooBig = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "too-big", content: "a".repeat(limit + 1) },
  });
  assertV1Error(createTooBig, 413, "note_too_large");
  await assert.rejects(readFile(path.join(dataDir, "too-big.txt"), "utf8"), { code: "ENOENT" });

  const utf8TooBig = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "utf8-big", content: "é".repeat(limit / 2 + 1) },
  });
  assertV1Error(utf8TooBig, 413, "note_too_large");
  await assert.rejects(readFile(path.join(dataDir, "utf8-big.txt"), "utf8"), { code: "ENOENT" });

  const appendTooBig = await v1(port, "/api/v1/notes/exact/append", {
    method: "POST",
    body: { text: "x" },
  });
  assertV1Error(appendTooBig, 413, "note_too_large");
  assert.equal((await readFile(path.join(dataDir, "exact.txt"), "utf8")).length, limit);

  await v1(port, "/api/v1/notes", { method: "POST", body: { name: "small", content: "target" } });
  const patchTooBig = await v1(port, "/api/v1/notes/small", {
    method: "PATCH",
    body: { oldText: "target", newText: "a".repeat(limit + 1) },
  });
  assertV1Error(patchTooBig, 413, "note_too_large");
  assert.equal(await readFile(path.join(dataDir, "small.txt"), "utf8"), "target");

  const current = await v1(port, "/api/v1/notes/small");
  const putTooBig = await v1(port, "/api/v1/notes/small", {
    method: "PUT",
    body: { content: "a".repeat(limit + 1), revision: current.json.revision },
  });
  assertV1Error(putTooBig, 413, "note_too_large");
  assert.equal(await readFile(path.join(dataDir, "small.txt"), "utf8"), "target");
});

test("agent reads and writes leave .last-opened unchanged", async (t) => {
  const { port, dataDir } = await startServer(t, { apiToken: TOKEN });
  const created = await v1(port, "/api/v1/notes", {
    method: "POST",
    body: { name: "agent-note", content: "start" },
  });
  assert.equal(created.status, 201);
  await v1(port, "/api/v1/notes");
  await v1(port, "/api/v1/search?q=start");
  const read = await v1(port, "/api/v1/notes/agent-note");
  const appended = await v1(port, "/api/v1/notes/agent-note/append", {
    method: "POST",
    body: { text: "more" },
  });
  const patched = await v1(port, "/api/v1/notes/agent-note", {
    method: "PATCH",
    body: { oldText: "more", newText: "edited", revision: appended.json.revision },
  });
  const replaced = await v1(port, "/api/v1/notes/agent-note", {
    method: "PUT",
    body: { content: "replaced", revision: patched.json.revision },
  });
  assert.equal(replaced.status, 200);
  assert.equal(read.json.revision, created.json.revision);

  assert.deepEqual((await request(port, "/api/last-opened")).json, { name: null });
  await assert.rejects(readFile(path.join(dataDir, ".last-opened"), "utf8"), { code: "ENOENT" });

  await uiCreate(port, "human", "human text");
  assert.equal(await readFile(path.join(dataDir, ".last-opened"), "utf8"), "human");

  const humanRead = await v1(port, "/api/v1/notes/human");
  const humanAppended = await v1(port, "/api/v1/notes/human/append", {
    method: "POST",
    body: { text: "appended" },
  });
  assert.equal(humanAppended.status, 200);
  const humanPatched = await v1(port, "/api/v1/notes/human", {
    method: "PATCH",
    body: { oldText: "appended", newText: "edited", revision: humanAppended.json.revision },
  });
  assert.equal(humanPatched.status, 200);
  const humanReplaced = await v1(port, "/api/v1/notes/human", {
    method: "PUT",
    body: { content: "replaced by agent", revision: humanPatched.json.revision },
  });
  assert.equal(humanReplaced.status, 200);
  await v1(port, "/api/v1/notes");
  await v1(port, "/api/v1/search?q=human");
  assert.equal(humanRead.json.content, "human text");

  assert.equal(await readFile(path.join(dataDir, ".last-opened"), "utf8"), "human");
  assert.deepEqual((await request(port, "/api/last-opened")).json, { name: "human" });
});

test("GET /llms.txt serves agent API docs without auth from the default public dir", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "notes-v1-docs-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const server = createServer({ dataDir, apiToken: TOKEN });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();

  const res = await request(port, "/llms.txt");
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "text/plain; charset=utf-8");
  assert.ok(res.text.includes("/api/v1/notes"));
  assert.ok(res.text.includes("NOTES_API_TOKEN"));
});
