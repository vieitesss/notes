import { mkdirSync } from "node:fs";
import { link, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

export class StoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StoreError";
    this.code = code;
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

export function createStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });

  const notePath = (name) => path.join(dataDir, `${name}.txt`);
  const lastOpenedPath = path.join(dataDir, ".last-opened");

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

  async function createNote(name, content = "") {
    const normalized = normalizeNoteName(name);
    assertContent(content);
    const target = notePath(normalized);
    await writeExclusive(target, content);
    const info = await stat(target);
    return {
      name: normalized,
      content,
      updatedAt: info.mtime.toISOString(),
    };
  }

  async function saveNote(name, content) {
    const normalized = normalizeNoteName(name);
    assertContent(content);
    const target = notePath(normalized);
    await writeAtomic(target, content);
    const info = await stat(target);
    return {
      name: normalized,
      content,
      updatedAt: info.mtime.toISOString(),
    };
  }

  async function renameNote(name, newName) {
    const fromName = normalizeNoteName(name);
    const toName = normalizeNoteName(newName);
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
    renameNote,
    getLastOpened,
    setLastOpened,
  };
}
