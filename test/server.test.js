import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../src/server.js";

const SERVER_PATH = fileURLToPath(new URL("../src/server.js", import.meta.url));
const REPO_ROOT = path.resolve(path.dirname(SERVER_PATH), "..");

async function startServer(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "notes-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataDir = options.dataDir ?? path.join(root, "data");
  const publicDir = options.publicDir ?? path.join(root, "public");
  const server = createServer(options.defaultPublic ? { dataDir } : { dataDir, publicDir });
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
  assert.ok(typeof created.json.revision === "string" && created.json.revision.length > 0);
  assert.equal(await readFile(path.join(dataDir, "shopping.txt"), "utf8"), "milk");

  const read = await request(port, "/api/notes/shopping");
  assert.equal(read.status, 200);
  assert.deepEqual(read.json, {
    name: "shopping",
    content: "milk",
    revision: created.json.revision,
    updatedAt: created.json.updatedAt,
  });

  const blank = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "blank" },
  });
  assert.equal(blank.status, 201);
  assert.equal(blank.json.content, "");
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
  assert.ok(typeof updated.json.revision === "string" && updated.json.revision.length > 0);
  assert.equal(await readFile(path.join(dataDir, "todo.txt"), "utf8"), "new");

  const read = await request(port, "/api/notes/todo");
  assert.deepEqual(read.json, {
    name: "todo",
    content: "new",
    revision: updated.json.revision,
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

test("DELETE /api/notes/:name deletes a note", async (t) => {
  const { port, dataDir } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "draft", content: "body" },
  });

  const deleted = await request(port, "/api/notes/draft", { method: "DELETE" });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.json, { name: "draft" });
  await assert.rejects(readFile(path.join(dataDir, "draft.txt"), "utf8"), { code: "ENOENT" });
  assert.equal((await request(port, "/api/notes/draft")).status, 404);
  assert.deepEqual((await request(port, "/api/last-opened")).json, { name: null });

  const missing = await request(port, "/api/notes/draft", { method: "DELETE" });
  assert.equal(missing.status, 404);

  const invalid = await request(port, "/api/notes/a%2Fb", { method: "DELETE" });
  assert.equal(invalid.status, 400);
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

  const nullContent = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "nullcontent", content: null },
  });
  assert.equal(nullContent.status, 400);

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

test("static files are served from publicDir with proper content types", async (t) => {
  const { port, publicDir } = await startServer(t);
  await mkdir(publicDir, { recursive: true });
  await writeFile(path.join(publicDir, "index.html"), "<h1>home</h1>");
  await writeFile(path.join(publicDir, "app.js"), "console.log(1);");
  await writeFile(path.join(publicDir, "styles.css"), "body{color:red}");
  await writeFile(path.join(publicDir, "readme.txt"), "plain text");

  const root = await request(port, "/");
  assert.equal(root.status, 200);
  assert.equal(root.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(root.text, "<h1>home</h1>");

  const index = await request(port, "/index.html");
  assert.equal(index.status, 200);
  assert.equal(index.text, "<h1>home</h1>");

  const js = await request(port, "/app.js");
  assert.equal(js.status, 200);
  assert.equal(js.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(js.text, "console.log(1);");

  const css = await request(port, "/styles.css");
  assert.equal(css.status, 200);
  assert.equal(css.headers["content-type"], "text/css; charset=utf-8");
  assert.equal(css.text, "body{color:red}");

  const txt = await request(port, "/readme.txt");
  assert.equal(txt.status, 200);
  assert.equal(txt.headers["content-type"], "text/plain; charset=utf-8");
  assert.equal(txt.text, "plain text");

  assert.equal((await request(port, "/missing.js")).status, 404);
});

test("default public/index.html is served at /", async (t) => {
  const { port } = await startServer(t, { defaultPublic: true });
  const res = await request(port, "/");
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "text/html; charset=utf-8");
  assert.match(res.text, /<title>Notes<\/title>/);
  assert.match(res.text, /id="buffer"/);
  assert.match(res.text, /src="\/app\.js"/);
});

test("static file serving rejects path traversal", async (t) => {
  const { port, publicDir, root } = await startServer(t);
  await mkdir(publicDir, { recursive: true });
  await writeFile(path.join(publicDir, "index.html"), "<h1>home</h1>");
  await writeFile(path.join(root, "secret.txt"), "top secret");

  const attempts = [
    "/../secret.txt",
    "/%2e%2e/secret.txt",
    "/..%2fsecret.txt",
    "/%2e%2e%2fsecret.txt",
    "/sub/../../secret.txt",
    "/..%5csecret.txt",
  ];
  for (const attempt of attempts) {
    const res = await request(port, attempt);
    assert.ok([400, 403, 404].includes(res.status), `expected blocked path ${attempt}, got ${res.status}`);
    assert.ok(!res.text.includes("top secret"), `secret leaked for ${attempt}`);
  }

  assert.equal((await request(port, "/index.html%00.js")).status, 400);
  assert.equal((await request(port, "/")).status, 200);
});

test("GET /api/last-opened returns null before any note is opened", async (t) => {
  const { port } = await startServer(t);
  const res = await request(port, "/api/last-opened");
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { name: null });
});

test("last opened note is recorded and survives a server restart", async (t) => {
  const first = await startServer(t);
  await request(first.port, "/api/notes", {
    method: "POST",
    body: { name: "first", content: "a" },
  });
  await request(first.port, "/api/notes", {
    method: "POST",
    body: { name: "second", content: "b" },
  });
  assert.equal((await request(first.port, "/api/notes/first")).status, 200);
  assert.deepEqual((await request(first.port, "/api/last-opened")).json, { name: "first" });

  const second = await startServer(t, { dataDir: first.dataDir });
  assert.deepEqual((await request(second.port, "/api/last-opened")).json, { name: "first" });
});

test("creating a note makes it the last opened note", async (t) => {
  const { port } = await startServer(t);
  const created = await request(port, "/api/notes", {
    method: "POST",
    body: { name: "fresh", content: "x" },
  });
  assert.equal(created.status, 201);
  assert.deepEqual((await request(port, "/api/last-opened")).json, { name: "fresh" });
});

test("renaming the last opened note updates it to the new name", async (t) => {
  const { port } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "old", content: "x" },
  });
  const renamed = await request(port, "/api/notes/old", {
    method: "PATCH",
    body: { newName: "renamed" },
  });
  assert.equal(renamed.status, 200);
  assert.deepEqual((await request(port, "/api/last-opened")).json, { name: "renamed" });
});

test("GET /api/last-opened returns null when the stored note is gone", async (t) => {
  const { port, dataDir } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "gone", content: "x" },
  });
  await rm(path.join(dataDir, "gone.txt"));
  assert.deepEqual((await request(port, "/api/last-opened")).json, { name: null });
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

test("concurrent POST /api/notes with the same name creates exactly one note", async (t) => {
  const { port, dataDir } = await startServer(t);
  const attempts = Array.from({ length: 5 }, (_, i) => ({
    content: `v${i}`,
    pending: request(port, "/api/notes", {
      method: "POST",
      body: { name: "race-note", content: `v${i}` },
    }),
  }));
  const results = await Promise.all(
    attempts.map(async ({ content, pending }) => ({ content, res: await pending })),
  );

  assert.deepEqual(requestStatuses(results), [201, 409, 409, 409, 409]);
  const winner = results.find(({ res }) => res.status === 201);
  assert.equal(winner.res.json.content, winner.content);
  assert.equal(await readFile(path.join(dataDir, "race-note.txt"), "utf8"), winner.content);
});

test("PATCH /api/notes/:name to the same canonical name returns 200", async (t) => {
  const { port, dataDir } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "same", content: "keep" },
  });

  const renamed = await request(port, "/api/notes/same", {
    method: "PATCH",
    body: { newName: "same.txt" },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.json.name, "same");
  assert.deepEqual(Object.keys(renamed.json).sort(), ["name", "updatedAt"]);
  assert.equal(await readFile(path.join(dataDir, "same.txt"), "utf8"), "keep");

  const read = await request(port, "/api/notes/same");
  assert.equal(read.status, 200);
  assert.equal(read.json.content, "keep");

  const again = await request(port, "/api/notes/same.txt", {
    method: "PATCH",
    body: { newName: "same" },
  });
  assert.equal(again.status, 200);
});

test("concurrent PATCH /api/notes/:name to the same target renames exactly one note", async (t) => {
  const { port, dataDir } = await startServer(t);
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "src1", content: "one" },
  });
  await request(port, "/api/notes", {
    method: "POST",
    body: { name: "src2", content: "two" },
  });

  const attempts = [
    { source: "src1", content: "one" },
    { source: "src2", content: "two" },
  ];
  const results = await Promise.all(
    attempts.map(async ({ source, content }) => ({
      source,
      content,
      res: await request(port, `/api/notes/${source}`, {
        method: "PATCH",
        body: { newName: "dst-race" },
      }),
    })),
  );

  assert.deepEqual(requestStatuses(results), [200, 409]);
  const winner = results.find(({ res }) => res.status === 200);
  const loser = results.find(({ res }) => res.status === 409);
  assert.equal(winner.res.json.name, "dst-race");
  assert.equal(await readFile(path.join(dataDir, "dst-race.txt"), "utf8"), winner.content);
  assert.equal((await request(port, `/api/notes/${winner.source}`)).status, 404);

  const loserRead = await request(port, `/api/notes/${loser.source}`);
  assert.equal(loserRead.status, 200);
  assert.equal(loserRead.json.content, loser.content);
});

function requestStatuses(results) {
  return results.map(({ res }) => res.status).sort((a, b) => a - b);
}

function waitForLine(child, getOutput, pattern, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    let timer;
    const onData = () => check();
    const cleanup = () => {
      clearInterval(timer);
      child.stdout.off("data", onData);
      child.stderr.off("data", onData);
    };
    const check = () => {
      const output = getOutput();
      const match = output.match(pattern);
      if (match) {
        cleanup();
        resolve(match);
        return;
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        cleanup();
        reject(new Error(`server exited before matching ${pattern}: ${output}`));
        return;
      }
      if (Date.now() >= deadline) {
        cleanup();
        reject(new Error(`timed out waiting for ${pattern}: ${output}`));
      }
    };
    timer = setInterval(check, 25);
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    check();
  });
}

test("server starts when invoked through a symlinked directory", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "notes-symlink-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const link = path.join(root, "current");
  await symlink(REPO_ROOT, link, "dir");
  const entry = path.join(link, "src", "server.js");

  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, PORT: "0", DATA_DIR: path.join(root, "data") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });

  const match = await waitForLine(child, () => output, /Notes backend listening on port (\d+)/);
  const res = await request(Number(match[1]), "/health");
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
});
