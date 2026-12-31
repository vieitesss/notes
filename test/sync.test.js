import { test } from "node:test";
import assert from "node:assert/strict";
import { Editor, MODES } from "../public/editor.js";
import { createNoteSync } from "../public/sync.js";

function makeError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function createFakeApi() {
  const notes = new Map();
  const calls = [];
  const hooks = [];
  let revisionCounter = 0;
  let updatedCounter = 0;

  function nextRevision() {
    revisionCounter += 1;
    return `rev-${revisionCounter}`;
  }

  function nextUpdatedAt() {
    updatedCounter += 1;
    return `2026-01-01T00:00:${String(updatedCounter).padStart(2, "0")}.000Z`;
  }

  function copy(note) {
    return { ...note };
  }

  function seed(name, content, options = {}) {
    const note = {
      name,
      content,
      revision: options.revision ?? nextRevision(),
      updatedAt: options.updatedAt ?? nextUpdatedAt(),
    };
    notes.set(name, note);
    return copy(note);
  }

  function setNote(name, content) {
    const note = {
      name,
      content,
      revision: nextRevision(),
      updatedAt: nextUpdatedAt(),
    };
    notes.set(name, note);
    return copy(note);
  }

  function deleteNote(name) {
    notes.delete(name);
  }

  function nameFromUrl(url) {
    return decodeURIComponent(url.slice("/api/notes/".length));
  }

  async function requestJson(url, options = {}) {
    const method = options?.method ?? "GET";
    const body = options?.body ? JSON.parse(options.body) : undefined;
    const call = { method, url, body };
    calls.push(call);

    for (const hook of hooks.slice()) {
      const result = await hook(call);
      if (result !== undefined) return result;
    }

    if (url === "/api/notes" && method === "GET") {
      return {
        notes: [...notes.values()].map(({ name, updatedAt }) => ({ name, updatedAt })),
      };
    }
    if (url === "/api/notes" && method === "POST") {
      if (notes.has(body.name)) throw makeError(409, "Note already exists");
      return seed(body.name, body.content ?? "");
    }
    if (url.startsWith("/api/notes/")) {
      const name = nameFromUrl(url);
      if (method === "GET") {
        const note = notes.get(name);
        if (!note) throw makeError(404, "Note not found");
        return copy(note);
      }
      if (method === "PUT") {
        const note = notes.get(name);
        if (!note) throw makeError(404, "Note not found");
        if (body.revision !== note.revision) {
          throw makeError(409, "Revision conflict");
        }
        const saved = {
          ...note,
          content: body.content,
          revision: nextRevision(),
          updatedAt: nextUpdatedAt(),
        };
        notes.set(name, saved);
        return copy(saved);
      }
    }
    throw makeError(404, "Not found");
  }

  return {
    requestJson,
    calls,
    notes,
    seed,
    setNote,
    deleteNote,
    getNote(name) {
      const note = notes.get(name);
      return note ? copy(note) : null;
    },
    addBefore(hook) {
      hooks.push(hook);
      return () => {
        const index = hooks.indexOf(hook);
        if (index !== -1) hooks.splice(index, 1);
      };
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeHarness(api, options = {}) {
  const editor = options.editor ?? new Editor("");
  const timerCallbacks = new Map();
  let timerId = 0;
  let status = "";
  const statuses = [];
  let scrollTop = options.scrollTop ?? 0;
  let noteChangedCount = 0;
  let reloadCount = 0;

  const sync = createNoteSync({
    editor,
    requestJson: api.requestJson,
    setStatus(text) {
      status = text;
      statuses.push(text);
    },
    onReload() {
      reloadCount += 1;
      options.onReload?.(editor);
    },
    onNoteChanged() {
      noteChangedCount += 1;
      options.onNoteChanged?.(editor);
    },
    isBlocked: options.isBlocked ?? (() => false),
    getScrollTop: () => scrollTop,
    setScrollTop(value) {
      scrollTop = value;
    },
    now: options.now ?? (() => new Date(2026, 0, 2, 3, 4, 5)),
    setTimer(fn) {
      timerId += 1;
      timerCallbacks.set(timerId, fn);
      return timerId;
    },
    clearTimer(id) {
      timerCallbacks.delete(id);
    },
  });

  return {
    sync,
    editor,
    statuses,
    get status() {
      return status;
    },
    get scrollTop() {
      return scrollTop;
    },
    get noteChangedCount() {
      return noteChangedCount;
    },
    get reloadCount() {
      return reloadCount;
    },
    runTimers() {
      const pending = [...timerCallbacks.values()];
      timerCallbacks.clear();
      for (const fn of pending) fn();
    },
  };
}

function appendText(editor, text) {
  if (editor.mode === MODES.NORMAL) editor.handleKey("A");
  for (const char of text) editor.handleKey(char);
}

test("saves send the loaded revision and update it across consecutive saves", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "one");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  appendText(editor, " two");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);
  const firstRevision = api.getNote("x").revision;
  assert.equal(sync.revision, firstRevision);

  appendText(editor, " three");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);

  const puts = api.calls.filter((call) => call.method === "PUT");
  assert.equal(puts.length, 2);
  assert.equal(puts[0].url, "/api/notes/x");
  assert.deepEqual(puts[0].body, { content: "one two", revision: opened.revision });
  assert.deepEqual(puts[1].body, {
    content: "one two three",
    revision: firstRevision,
  });
  assert.equal(puts[1].body.revision === opened.revision, false);
  assert.equal(api.getNote("x").content, "one two three");
  assert.equal(sync.currentName, "x");
  assert.equal(sync.revision, api.getNote("x").revision);
  assert.equal(sync.isDirty(), false);
  assert.equal(harness.status, "");
});

test("a 409 save copies the human text to a conflict note and keeps the agent version", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "human old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  api.setNote("x", "agent version");
  appendText(editor, " + human edit");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);

  const copyName = "x (conflict 2026-01-02 030405)";
  assert.equal(api.getNote("x").content, "agent version");
  assert.equal(api.getNote(copyName).content, "human old + human edit");
  assert.equal(sync.currentName, copyName);
  assert.equal(editor.text, "human old + human edit");
  assert.equal(sync.isDirty(), false);
  assert.equal(
    harness.status,
    `"x" changed elsewhere; your edits are in "${copyName}"`,
  );
});

test("a conflict copy shortens a long note name to fit the 200-character limit", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;
  const longName = "n".repeat(190);

  const opened = api.seed(longName, "old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote(longName, "agent");
  appendText(editor, " edit");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);

  const suffix = " (conflict 2026-01-02 030405)";
  const expected = `${longName.slice(0, 200 - suffix.length)}${suffix}`;
  assert.ok(expected.length <= 200);
  assert.equal(sync.currentName, expected);
  assert.equal(api.getNote(expected).content, "old edit");
  assert.equal(api.getNote(expected).name.length, 200);
});

test("a conflict copy retries another name when the first one exists", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const takenName = "x (conflict 2026-01-02 030405)";
  api.seed(takenName, "someone else");
  const opened = api.seed("x", "old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote("x", "agent");
  appendText(editor, " edit");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);

  const posts = api.calls.filter((call) => call.method === "POST");
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body.name, takenName);
  const secondName = posts[1].body.name;
  assert.notEqual(secondName, takenName);
  assert.ok(secondName.length <= 200);
  assert.equal(api.getNote(takenName).content, "someone else");
  assert.equal(api.getNote(secondName).content, "old edit");
  assert.equal(sync.currentName, secondName);
  assert.equal(
    harness.status,
    `"x" changed elsewhere; your edits are in "${secondName}"`,
  );
});

test("refresh reloads a clean note changed elsewhere and keeps mode and cursor", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor, scrollTop: 120 });
  const { sync } = harness;

  const opened = api.seed("x", "line one\nline two\nline three");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  editor.setCursor(1, 2);
  editor.handleKey("i");
  assert.equal(editor.mode, MODES.INSERT);

  const updated = api.setNote("x", "alpha\nbeta\ngamma");
  assert.equal(await sync.refresh(), true);

  assert.equal(editor.text, "alpha\nbeta\ngamma");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.line, 1);
  assert.equal(editor.col, 2);
  assert.equal(harness.scrollTop, 120);
  assert.equal(harness.reloadCount, 1);
  assert.equal(sync.revision, updated.revision);
  assert.equal(sync.updatedAt, updated.updatedAt);
  assert.equal(sync.lastSavedContent, "alpha\nbeta\ngamma");
  assert.equal(sync.isDirty(), false);

  const callsBefore = api.calls.length;
  assert.equal(await sync.refresh(), false);
  const pollCalls = api.calls.slice(callsBefore);
  assert.deepEqual(
    pollCalls.map((call) => `${call.method} ${call.url}`),
    ["GET /api/notes"],
  );
  assert.equal(harness.reloadCount, 1);

  appendText(editor, "!");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);
  const lastPut = api.calls.filter((call) => call.method === "PUT").at(-1);
  assert.equal(lastPut.body.revision, updated.revision);
  assert.equal(api.getNote("x").content, editor.text);
});

test("refresh is skipped when the buffer is dirty", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  appendText(editor, " local");
  sync.noteChanged();
  api.setNote("x", "external");

  const callsBefore = api.calls.length;
  assert.equal(await sync.refresh(), false);
  assert.equal(api.calls.length, callsBefore);
  assert.equal(editor.text, "old local");
  assert.equal(sync.revision, opened.revision);
  assert.equal(harness.reloadCount, 0);
});

test("refresh is dropped when the human types while the poll is in flight", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote("x", "external");

  const noteStarted = deferred();
  const noteGate = deferred();
  let held = false;
  api.addBefore(async (call) => {
    if (call.method === "GET" && call.url === "/api/notes/x" && !held) {
      held = true;
      noteStarted.resolve();
      await noteGate.promise;
    }
  });

  const refreshPromise = sync.refresh();
  await noteStarted.promise;
  appendText(editor, " typing");
  sync.noteChanged();
  noteGate.resolve();

  assert.equal(await refreshPromise, false);
  assert.equal(editor.text, "old typing");
  assert.equal(sync.lastSavedContent, "old");
  assert.equal(sync.revision, opened.revision);
  assert.equal(sync.isDirty(), true);
  assert.equal(harness.reloadCount, 0);
});

test("refresh is dropped when another note is opened while the poll is in flight", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "old");
  const other = api.seed("y", "other note");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote("x", "external");

  const noteStarted = deferred();
  const noteGate = deferred();
  let held = false;
  api.addBefore(async (call) => {
    if (call.method === "GET" && call.url === "/api/notes/x" && !held) {
      held = true;
      noteStarted.resolve();
      await noteGate.promise;
    }
  });

  const refreshPromise = sync.refresh();
  await noteStarted.promise;
  editor.setContent(other.content);
  sync.adoptNote(other);
  noteGate.resolve();

  assert.equal(await refreshPromise, false);
  assert.equal(editor.text, "other note");
  assert.equal(sync.currentName, "y");
  assert.equal(sync.revision, other.revision);
  assert.equal(sync.lastSavedContent, "other note");
  assert.equal(sync.isDirty(), false);
  assert.equal(harness.reloadCount, 0);
});

test("refresh is silent on poll failure and does not run while blocked", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  let blocked = true;
  const harness = makeHarness(api, { editor, isBlocked: () => blocked });
  const { sync } = harness;

  const opened = api.seed("x", "old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote("x", "external");

  const callsBefore = api.calls.length;
  assert.equal(await sync.refresh(), false);
  assert.equal(api.calls.length, callsBefore);
  assert.equal(editor.text, "old");

  blocked = false;
  const removeFailure = api.addBefore(async (call) => {
    if (call.method === "GET" && call.url === "/api/notes") {
      throw makeError(500, "server down");
    }
  });
  assert.equal(await sync.refresh(), false);
  assert.equal(harness.status, "");
  assert.equal(editor.text, "old");
  removeFailure();

  assert.equal(await sync.refresh(), true);
  assert.equal(editor.text, "external");
});

test("a failed conflict copy stays dirty and retries on the next save", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote("x", "agent");
  appendText(editor, " edit");
  sync.noteChanged();

  const removeFailure = api.addBefore(async (call) => {
    if (call.method === "POST") throw makeError(500, "disk full");
  });

  assert.equal(await sync.saveNow(), false);
  assert.equal(sync.currentName, "x");
  assert.equal(editor.text, "old edit");
  assert.equal(sync.isDirty(), true);
  assert.equal(sync.isSaving(), false);
  assert.equal(harness.status, "save failed: disk full");
  assert.equal(api.getNote("x").content, "agent");

  removeFailure();
  assert.equal(await sync.saveNow(), true);
  const copyName = "x (conflict 2026-01-02 030405)";
  assert.equal(api.getNote(copyName).content, "old edit");
  assert.equal(sync.currentName, copyName);
  assert.equal(sync.isDirty(), false);
});

test("typing during conflict requests survives on the conflict note", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "base");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  appendText(editor, " one");
  sync.noteChanged();

  const putStarted = deferred();
  const putGate = deferred();
  const postStarted = deferred();
  const postGate = deferred();
  let putHeld = false;
  let postHeld = false;
  let heldPost = null;
  const copyName = "x (conflict 2026-01-02 030405)";
  let copyRevision;
  api.addBefore(async (call) => {
    if (call.method === "PUT" && !putHeld) {
      putHeld = true;
      putStarted.resolve();
      await putGate.promise;
    }
    if (call.method === "POST" && !postHeld) {
      postHeld = true;
      heldPost = call;
      postStarted.resolve();
      await postGate.promise;
    }
    if (
      call.method === "PUT" &&
      call.url === `/api/notes/${encodeURIComponent(copyName)}`
    ) {
      copyRevision = api.getNote(copyName).revision;
    }
  });

  const savePromise = sync.saveNow();
  await putStarted.promise;

  appendText(editor, " two");
  sync.noteChanged();
  api.setNote("x", "agent version");
  putGate.resolve();

  await postStarted.promise;
  assert.equal(heldPost.body.content, "base one two");

  appendText(editor, " three");
  sync.noteChanged();
  const modeBefore = editor.mode;
  const lineBefore = editor.line;
  const colBefore = editor.col;
  postGate.resolve();

  assert.equal(await savePromise, true);
  assert.equal(sync.currentName, copyName);
  assert.equal(editor.text, "base one two three");
  assert.equal(editor.mode, modeBefore);
  assert.equal(editor.line, lineBefore);
  assert.equal(editor.col, colBefore);
  assert.equal(api.getNote("x").content, "agent version");
  assert.equal(api.getNote(copyName).content, "base one two three");
  assert.equal(sync.isDirty(), false);

  assert.equal(await sync.saveNow(), true);
  const puts = api.calls.filter((call) => call.method === "PUT");
  assert.equal(puts.length, 2);
  assert.equal(puts[1].url, `/api/notes/${encodeURIComponent(copyName)}`);
  assert.deepEqual(puts[1].body, {
    content: "base one two three",
    revision: copyRevision,
  });
  assert.equal(api.getNote(copyName).content, "base one two three");
  assert.equal(sync.isDirty(), false);
  assert.equal(
    harness.status,
    `"x" changed elsewhere; your edits are in "${copyName}"`,
  );
});

test("a 404 save copies the human text to a conflict note", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "human old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  api.deleteNote("x");
  appendText(editor, " edit");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);

  const copyName = "x (conflict 2026-01-02 030405)";
  assert.equal(api.getNote("x"), null);
  assert.equal(api.getNote(copyName).content, "human old edit");
  assert.equal(sync.currentName, copyName);
  assert.equal(
    harness.status,
    `"x" changed elsewhere; your edits are in "${copyName}"`,
  );
});

test("switching notes during a conflict copy keeps the copy on the old note and the editor on the new one", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "A old");
  const other = api.seed("B", "B old");
  api.seed("A (conflict 2026-01-02 030405)", "already taken");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote("A", "agent A");
  appendText(editor, " edit");
  sync.noteChanged();

  const postStarted = deferred();
  const postGate = deferred();
  let postHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "POST" && !postHeld) {
      postHeld = true;
      postStarted.resolve();
      await postGate.promise;
    }
  });

  const savePromise = sync.saveNow();
  await postStarted.promise;

  editor.setContent(other.content);
  sync.adoptNote(other);
  appendText(editor, " human B");
  sync.noteChanged();
  postGate.resolve();

  assert.equal(await savePromise, true);
  const posts = api.calls.filter((call) => call.method === "POST");
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body.content, "A old edit");
  assert.equal(posts[1].body.content, "A old edit");
  const copyName = posts[1].body.name;
  assert.notEqual(copyName, "A (conflict 2026-01-02 030405)");
  assert.equal(api.getNote(copyName).content, "A old edit");
  assert.equal(sync.currentName, "B");
  assert.equal(editor.text, "B old human B");
  assert.equal(sync.revision, other.revision);
  assert.equal(sync.lastSavedContent, "B old");
  assert.equal(sync.isDirty(), true);

  assert.equal(await sync.saveNow(), true);
  assert.equal(api.getNote("B").content, "B old human B");
  assert.equal(api.getNote(copyName).content, "A old edit");
  assert.equal(
    api.calls.filter(
      (call) =>
        call.method === "PUT" &&
        call.url === `/api/notes/${encodeURIComponent(copyName)}`,
    ).length,
    0,
  );
  assert.equal(sync.currentName, "B");
  assert.equal(sync.isDirty(), false);
});

test("a conflict that arrives after switching notes still rescues the old note text", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "A old");
  const other = api.seed("B", "B old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  appendText(editor, " edit");
  sync.noteChanged();

  const putStarted = deferred();
  const putGate = deferred();
  let putHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "PUT" && call.url === "/api/notes/A" && !putHeld) {
      putHeld = true;
      putStarted.resolve();
      await putGate.promise;
    }
  });

  const savePromise = sync.saveNow();
  await putStarted.promise;
  appendText(editor, " more");
  sync.noteChanged();

  editor.setContent(other.content);
  sync.adoptNote(other);
  api.setNote("A", "agent A");
  putGate.resolve();

  assert.equal(await savePromise, true);
  const copyName = "A (conflict 2026-01-02 030405)";
  assert.equal(api.getNote(copyName).content, "A old edit more");
  assert.equal(api.getNote("A").content, "agent A");
  assert.equal(editor.text, "B old");
  assert.equal(sync.currentName, "B");
  assert.equal(sync.revision, other.revision);
  assert.equal(sync.lastSavedContent, "B old");
  assert.equal(sync.isDirty(), false);
  assert.equal(
    harness.status,
    `"A" changed elsewhere; your edits are in "${copyName}"`,
  );
});

test("a 404 conflict after switching notes still rescues the old note text", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "A old");
  const other = api.seed("B", "B old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  appendText(editor, " edit");
  sync.noteChanged();

  const putStarted = deferred();
  const putGate = deferred();
  let putHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "PUT" && call.url === "/api/notes/A" && !putHeld) {
      putHeld = true;
      putStarted.resolve();
      await putGate.promise;
    }
  });

  const savePromise = sync.saveNow();
  await putStarted.promise;
  editor.setContent(other.content);
  sync.adoptNote(other);
  api.deleteNote("A");
  putGate.resolve();

  assert.equal(await savePromise, true);
  const copyName = "A (conflict 2026-01-02 030405)";
  assert.equal(api.getNote(copyName).content, "A old edit");
  assert.equal(api.getNote("A"), null);
  assert.equal(editor.text, "B old");
  assert.equal(sync.currentName, "B");
  assert.equal(sync.revision, other.revision);
  assert.equal(sync.isDirty(), false);
  assert.equal(
    harness.status,
    `"A" changed elsewhere; your edits are in "${copyName}"`,
  );
});

test("saveNow waits for text typed during an in-flight save before letting the note switch", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "A old");
  const other = api.seed("B", "B old");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  appendText(editor, " one");
  sync.noteChanged();

  const put1Started = deferred();
  const put1Gate = deferred();
  const put2Started = deferred();
  const put2Gate = deferred();
  let putCount = 0;
  api.addBefore(async (call) => {
    if (call.method !== "PUT" || call.url !== "/api/notes/A") return;
    putCount += 1;
    if (putCount === 1) {
      put1Started.resolve();
      await put1Gate.promise;
    } else if (putCount === 2) {
      put2Started.resolve();
      await put2Gate.promise;
    }
  });

  const firstSave = sync.saveNow();
  await put1Started.promise;
  appendText(editor, " two");
  sync.noteChanged();
  const pickerSave = sync.saveNow();
  let pickerSettled = false;
  pickerSave.then(() => {
    pickerSettled = true;
  });
  await Promise.resolve();
  assert.equal(pickerSettled, false);

  editor.setContent(other.content);
  sync.adoptNote(other);
  put1Gate.resolve();

  const next = await Promise.race([
    put2Started.promise.then(() => "put2"),
    pickerSave.then(() => "picker"),
  ]);
  assert.equal(next, "put2");
  put2Gate.resolve();
  assert.equal(await pickerSave, true);
  assert.equal(await firstSave, true);
  assert.equal(api.getNote("A").content, "A old one two");
  assert.equal(api.getNote("B").content, "B old");
  assert.equal(editor.text, "B old");
  assert.equal(sync.currentName, "B");
  assert.equal(sync.revision, other.revision);
  assert.equal(sync.isDirty(), false);
});

test("refresh is dropped when a save completes while the note fetch is in flight", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "old", {
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  let listServed = false;
  api.addBefore(async (call) => {
    if (call.method === "GET" && call.url === "/api/notes" && !listServed) {
      listServed = true;
      return {
        notes: [{ name: "x", updatedAt: "2026-01-02T00:00:00.000Z" }],
      };
    }
  });

  const noteStarted = deferred();
  const noteGate = deferred();
  let noteHeld = false;
  let staleNote = null;
  api.addBefore(async (call) => {
    if (call.method === "GET" && call.url === "/api/notes/x" && !noteHeld) {
      noteHeld = true;
      staleNote = api.getNote("x");
      noteStarted.resolve();
      await noteGate.promise;
      return staleNote;
    }
  });

  const refreshPromise = sync.refresh();
  await noteStarted.promise;
  appendText(editor, " human");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);
  const savedNote = api.getNote("x");
  assert.equal(savedNote.content, "old human");

  noteGate.resolve();
  assert.equal(await refreshPromise, false);
  assert.equal(editor.text, "old human");
  assert.equal(sync.revision, savedNote.revision);
  assert.equal(sync.lastSavedContent, "old human");
  assert.equal(sync.isDirty(), false);
});

test("undo after a reload cannot restore pre-reload text or overwrite the agent change", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("x", "old text");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  appendText(editor, " one");
  editor.handleKey("Escape");
  sync.noteChanged();
  assert.equal(await sync.saveNow(), true);
  const humanNote = api.getNote("x");
  assert.equal(humanNote.content, "old text one");

  const agentNote = api.setNote("x", "agent text");
  assert.equal(await sync.refresh(), true);
  assert.equal(editor.text, "agent text");
  const putsBefore = api.calls.filter((call) => call.method === "PUT").length;

  editor.handleKey("u");
  assert.equal(editor.text, "agent text");
  assert.equal(sync.isDirty(), false);
  assert.equal(await sync.saveNow(), true);
  assert.equal(api.getNote("x").content, "agent text");
  assert.equal(api.getNote("x").revision, agentNote.revision);
  assert.equal(api.calls.filter((call) => call.method === "PUT").length, putsBefore);
});

test("saveNow waits for text typed during a conflict-copy POST as the only save", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "v1");
  editor.setContent(opened.content);
  sync.adoptNote(opened);
  api.setNote("A", "agent");

  const postStarted = deferred();
  const postGate = deferred();
  let postHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "POST" && !postHeld) {
      postHeld = true;
      postStarted.resolve();
      await postGate.promise;
    }
  });

  editor.setContent("v2");
  sync.noteChanged();
  const savePromise = sync.saveNow();
  await postStarted.promise;

  editor.setContent("v3");
  sync.noteChanged();
  postGate.resolve();

  assert.equal(await savePromise, true);
  const copyName = "A (conflict 2026-01-02 030405)";
  assert.equal(sync.currentName, copyName);
  assert.equal(sync.isDirty(), false);
  assert.equal(api.getNote(copyName).content, "v3");
  assert.equal(editor.text, "v3");
});

test("saveNow waits for text typed during a conflict-copy POST before resolving", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "v1");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  const putStarted = deferred();
  const putGate = deferred();
  const postStarted = deferred();
  const postGate = deferred();
  let putHeld = false;
  let postHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "PUT" && !putHeld) {
      putHeld = true;
      putStarted.resolve();
      await putGate.promise;
    }
    if (call.method === "POST" && !postHeld) {
      postHeld = true;
      postStarted.resolve();
      await postGate.promise;
    }
  });

  editor.setContent("v2");
  sync.noteChanged();
  const firstSave = sync.saveNow();
  await putStarted.promise;

  editor.setContent("v3");
  sync.noteChanged();
  const secondSave = sync.saveNow();

  api.setNote("A", "agent-v2");
  putGate.resolve();
  await postStarted.promise;

  editor.setContent("v4");
  sync.noteChanged();
  postGate.resolve();

  assert.equal(await secondSave, true);
  assert.equal(await firstSave, true);
  const copyName = "A (conflict 2026-01-02 030405)";
  assert.equal(sync.currentName, copyName);
  assert.equal(api.getNote(copyName).content, "v4");
  assert.equal(editor.text, "v4");
  assert.equal(sync.isDirty(), false);
  assert.equal(api.calls.filter((call) => call.method === "POST").length, 1);
});

test("saveNow waits for text typed during a successful PUT before resolving", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "v1");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  const putStarted = deferred();
  const putGate = deferred();
  let putHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "PUT" && !putHeld) {
      putHeld = true;
      putStarted.resolve();
      await putGate.promise;
    }
  });

  editor.setContent("v2");
  sync.noteChanged();
  const savePromise = sync.saveNow();
  await putStarted.promise;

  editor.setContent("v3");
  sync.noteChanged();
  putGate.resolve();

  assert.equal(await savePromise, true);
  assert.equal(api.getNote("A").content, "v3");
  assert.equal(editor.text, "v3");
  assert.equal(sync.isDirty(), false);
});

test("forgetNote clears the current note and cancels scheduled saves", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("gone", "one");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  appendText(editor, " two");
  sync.noteChanged();
  sync.forgetNote();

  assert.equal(sync.currentName, null);
  assert.equal(sync.isDirty(), false);
  harness.runTimers();
  await Promise.resolve();
  assert.equal(api.calls.filter((call) => call.method === "PUT").length, 0);
});

test("forgetNote drops an in-flight save without making a conflict copy", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("gone", "one");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  const putStarted = deferred();
  const putGate = deferred();
  let putHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "PUT" && !putHeld) {
      putHeld = true;
      putStarted.resolve();
      await putGate.promise;
    }
  });

  appendText(editor, " two");
  sync.noteChanged();
  const savePromise = sync.saveNow();
  await putStarted.promise;

  api.deleteNote("gone");
  sync.forgetNote();
  putGate.resolve();

  assert.equal(await savePromise, true);
  assert.equal(sync.currentName, null);
  assert.equal(api.notes.size, 0);
  assert.equal(api.calls.filter((call) => call.method === "POST").length, 0);
});

test("a second save queued behind a conflicting save makes exactly one conflict copy", async () => {
  const api = createFakeApi();
  const editor = new Editor("");
  const harness = makeHarness(api, { editor });
  const { sync } = harness;

  const opened = api.seed("A", "base");
  editor.setContent(opened.content);
  sync.adoptNote(opened);

  const putStarted = deferred();
  const putGate = deferred();
  let putHeld = false;
  api.addBefore(async (call) => {
    if (call.method === "PUT" && !putHeld) {
      putHeld = true;
      putStarted.resolve();
      await putGate.promise;
    }
  });

  editor.setContent("base one");
  sync.noteChanged();
  const firstSave = sync.saveNow();
  await putStarted.promise;

  editor.setContent("base one two");
  sync.noteChanged();
  const secondSave = sync.saveNow();

  api.setNote("A", "agent");
  putGate.resolve();

  assert.equal(await firstSave, true);
  assert.equal(await secondSave, true);
  const posts = api.calls.filter((call) => call.method === "POST");
  assert.equal(posts.length, 1);
  const copyName = "A (conflict 2026-01-02 030405)";
  assert.equal(api.getNote(copyName).content, "base one two");
  assert.equal(api.getNote("A").content, "agent");
  assert.equal(sync.currentName, copyName);
  assert.equal(editor.text, "base one two");
  assert.equal(sync.isDirty(), false);
});
