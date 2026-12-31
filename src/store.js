import { mkdirSync } from "node:fs";
import { link, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

export class StoreError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "StoreError";
    this.code = code;
    this.details = details;
  }
}

export function normalizeNoteName(input) {
  if (typeof input !== "string") {
    throw new StoreError("INVALID_NAME", "Note name must be a string");
  }
  let name = input.trim();
  while (name.endsWith(".txt")) {
    name = name.slice(0, -4).trim();
  }
  if (name.length === 0) {
    throw new StoreError("INVALID_NAME", "Note name must not be empty");
  }
  if (name.length > 200) {
    throw new StoreError("INVALID_NAME", "Note name must be at most 200 characters");
  }
  if (
    name.startsWith(".") ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("..") ||
    name.includes("\0")
  ) {
    throw new StoreError("INVALID_NAME", "Note name contains forbidden characters");
  }
  return name;
}

function assertContent(content) {
  if (typeof content !== "string") {
    throw new StoreError("INVALID_CONTENT", "Note content must be a string");
  }
}

function assertMaxBytes(content, maxBytes) {
  if (maxBytes !== undefined && Buffer.byteLength(content, "utf8") > maxBytes) {
    throw new StoreError("TOO_LARGE", "Note content is too large");
  }
}

function revisionOf(content) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function assertRevision(current, revision) {
  const currentRevision = revisionOf(current);
  if (currentRevision !== revision) {
    throw new StoreError("REVISION_CONFLICT", "Revision conflict", { currentRevision });
  }
}

export function createStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });

  const notePath = (name) => path.join(dataDir, `${name}.txt`);
  const lastOpenedPath = path.join(dataDir, ".last-opened");

  let writeTail = Promise.resolve();
  function withWriteLock(fn) {
    const result = writeTail.then(fn);
    writeTail = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  async function writeAtomic(target, content) {
    const temp = path.join(dataDir, `.tmp-${process.pid}-${randomUUID()}`);
    try {
      await writeFile(temp, content, "utf8");
      await rename(temp, target);
    } catch (err) {
      await rm(temp, { force: true }).catch(() => {});
      throw err;
    }
  }

  async function writeExclusive(target, content) {
    const temp = path.join(dataDir, `.tmp-${process.pid}-${randomUUID()}`);
    try {
      await writeFile(temp, content, "utf8");
      try {
        await link(temp, target);
      } catch (err) {
        if (err.code === "EEXIST") {
          throw new StoreError("EXISTS", "Note already exists");
        }
        throw err;
      }
    } finally {
      await rm(temp, { force: true }).catch(() => {});
    }
  }

  async function readContent(name) {
    try {
      return await readFile(notePath(name), "utf8");
    } catch (err) {
      if (err.code === "ENOENT") return null;
      throw err;
    }
  }

  async function noteResult(name, content) {
    const info = await stat(notePath(name));
    return {
      name,
      content,
      revision: revisionOf(content),
      updatedAt: info.mtime.toISOString(),
    };
  }

  async function readNote(name) {
    const normalized = normalizeNoteName(name);
    try {
      const [content, info] = await Promise.all([
        readFile(notePath(normalized), "utf8"),
        stat(notePath(normalized)),
      ]);
      return {
        name: normalized,
        content,
        revision: revisionOf(content),
        updatedAt: info.mtime.toISOString(),
      };
    } catch (err) {
      if (err.code === "ENOENT") return null;
      throw err;
    }
  }

  async function listNotes() {
    const entries = await readdir(dataDir, { withFileTypes: true });
    const notes = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith(".") || !entry.name.endsWith(".txt")) {
        continue;
      }
      const name = entry.name.slice(0, -4);
      if (!name) continue;
      try {
        const info = await stat(path.join(dataDir, entry.name));
        notes.push({ name, updatedAt: info.mtime.toISOString() });
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
    }
    notes.sort(
      (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name),
    );
    return notes;
  }

  async function createNote(name, content = "", { maxBytes } = {}) {
    const normalized = normalizeNoteName(name);
    assertContent(content);
    assertMaxBytes(content, maxBytes);
    return withWriteLock(async () => {
      await writeExclusive(notePath(normalized), content);
      return noteResult(normalized, content);
    });
  }

  async function saveNote(name, content, { revision, maxBytes } = {}) {
    const normalized = normalizeNoteName(name);
    assertContent(content);
    assertMaxBytes(content, maxBytes);
    return withWriteLock(async () => {
      if (revision !== undefined) {
        const current = await readContent(normalized);
        if (current === null) {
          throw new StoreError("NOT_FOUND", "Note not found");
        }
        assertRevision(current, revision);
      }
      await writeAtomic(notePath(normalized), content);
      return noteResult(normalized, content);
    });
  }

  async function appendNote(name, text, { create = false, maxBytes } = {}) {
    const normalized = normalizeNoteName(name);
    if (typeof text !== "string" || text.length === 0) {
      throw new StoreError("INVALID_TEXT", "Text must be a non-empty string");
    }
    return withWriteLock(async () => {
      const current = await readContent(normalized);
      if (current === null) {
        if (!create) {
          throw new StoreError("NOT_FOUND", "Note not found");
        }
        assertMaxBytes(text, maxBytes);
        await writeExclusive(notePath(normalized), text);
        return noteResult(normalized, text);
      }
      const separator = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
      const result = current + separator + text;
      assertMaxBytes(result, maxBytes);
      await writeAtomic(notePath(normalized), result);
      return noteResult(normalized, result);
    });
  }

  async function patchNote(name, oldText, newText, { revision, maxBytes } = {}) {
    const normalized = normalizeNoteName(name);
    if (typeof oldText !== "string" || oldText.length === 0) {
      throw new StoreError("INVALID_OLD_TEXT", "oldText must be a non-empty string");
    }
    assertContent(newText);
    return withWriteLock(async () => {
      const current = await readContent(normalized);
      if (current === null) {
        throw new StoreError("NOT_FOUND", "Note not found");
      }
      if (revision !== undefined) {
        assertRevision(current, revision);
      }
      const first = current.indexOf(oldText);
      if (first === -1) {
        throw new StoreError("TEXT_NOT_FOUND", "oldText was not found in the note");
      }
      if (current.indexOf(oldText, first + 1) !== -1) {
        throw new StoreError("TEXT_NOT_UNIQUE", "oldText occurs more than once in the note");
      }
      const result = current.slice(0, first) + newText + current.slice(first + oldText.length);
      assertMaxBytes(result, maxBytes);
      await writeAtomic(notePath(normalized), result);
      return noteResult(normalized, result);
    });
  }

  async function deleteNote(name) {
    const normalized = normalizeNoteName(name);
    return withWriteLock(async () => {
      try {
        await unlink(notePath(normalized));
      } catch (err) {
        if (err.code === "ENOENT") {
          throw new StoreError("NOT_FOUND", "Note not found");
        }
        throw err;
      }
      return { name: normalized };
    });
  }

  async function renameNote(name, newName) {
    const fromName = normalizeNoteName(name);
    const toName = normalizeNoteName(newName);
    return withWriteLock(async () => {
      const source = notePath(fromName);
      const target = notePath(toName);
      if (fromName === toName) {
        let info;
        try {
          info = await stat(source);
        } catch (err) {
          if (err.code === "ENOENT") {
            throw new StoreError("NOT_FOUND", "Note not found");
          }
          throw err;
        }
        return { name: toName, updatedAt: info.mtime.toISOString() };
      }
      try {
        await link(source, target);
      } catch (err) {
        if (err.code === "ENOENT") {
          throw new StoreError("NOT_FOUND", "Note not found");
        }
        if (err.code === "EEXIST") {
          throw new StoreError("EXISTS", "Target note already exists");
        }
        throw err;
      }
      await unlink(source);
      const info = await stat(target);
      return { name: toName, updatedAt: info.mtime.toISOString() };
    });
  }

  async function setLastOpened(name) {
    const normalized = normalizeNoteName(name);
    await writeAtomic(lastOpenedPath, normalized);
  }

  async function getLastOpened() {
    let raw;
    try {
      raw = await readFile(lastOpenedPath, "utf8");
    } catch (err) {
      if (err.code === "ENOENT") return null;
      throw err;
    }
    let name;
    try {
      name = normalizeNoteName(raw);
    } catch {
      return null;
    }
    try {
      await stat(notePath(name));
    } catch (err) {
      if (err.code === "ENOENT") return null;
      throw err;
    }
    return name;
  }

  return {
    listNotes,
    readNote,
    createNote,
    saveNote,
    appendNote,
    patchNote,
    deleteNote,
    renameNote,
    getLastOpened,
    setLastOpened,
  };
}
