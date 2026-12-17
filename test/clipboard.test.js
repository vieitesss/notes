import { test } from "node:test";
import assert from "node:assert/strict";
import { copyToClipboard } from "../public/clipboard.js";

class FakeBlob {
  constructor(parts, options = {}) {
    this.parts = parts;
    this.type = options.type ?? "";
  }
}

class FakeClipboardItem {
  constructor(items) {
    this.items = items;
  }
}

class PlainOnlyClipboardItem {
  constructor(items) {
    if (Object.hasOwn(items, "text/html")) {
      throw new Error("text/html is not supported");
    }
    this.items = items;
  }
}

function createFakeDocument({
  execResult = true,
  fireCopyEvent = true,
  richSupported = true,
  plainSupported = true,
} = {}) {
  const listeners = new Map();
  const state = {
    appended: [],
    execCalls: [],
    lastData: null,
    lastTextarea: null,
  };
  const previousFocus = {
    focusCalls: [],
    focus(options) {
      this.focusCalls.push(options);
    },
  };
  const documentRef = {
    activeElement: previousFocus,
    createElement(tag) {
      const el = {
        tag: tag.toLowerCase(),
        attrs: {},
        style: {},
        value: "",
        readOnly: false,
        focused: false,
        selected: false,
        removed: false,
        setAttribute(name, value) {
          this.attrs[name] = value;
        },
        focus(options) {
          this.focused = true;
          this.focusOptions = options;
        },
        select() {
          this.selected = true;
        },
        remove() {
          this.removed = true;
          state.appended = state.appended.filter((item) => item !== el);
        },
      };
      state.lastTextarea = el;
      return el;
    },
    body: {
      appendChild(el) {
        state.appended.push(el);
      },
    },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type, handler) {
      if (listeners.get(type) === handler) listeners.delete(type);
    },
    execCommand(command) {
      state.execCalls.push(command);
      if (!fireCopyEvent) return execResult;
      const handler = listeners.get("copy");
      if (!handler) return execResult;
      const data = {};
      handler({
        clipboardData: {
          setData(type, value) {
            if (type === "text/plain" && !plainSupported) {
              throw new Error("text/plain unsupported");
            }
            if (type === "text/html" && !richSupported) {
              throw new Error("text/html unsupported");
            }
            data[type] = value;
          },
        },
        preventDefault() {},
      });
      state.lastData = data;
      return execResult;
    },
  };
  return { documentRef, state, previousFocus, listeners };
}

function createFakeClipboard({ write } = {}) {
  const calls = [];
  return {
    calls,
    clipboard: {
      write(items) {
        calls.push(items);
        if (write) return write(items, calls.length);
        return Promise.resolve();
      },
    },
  };
}

test("copyToClipboard writes rich text through the Clipboard API synchronously", async () => {
  let resolveWrite;
  const { clipboard, calls } = createFakeClipboard({
    write() {
      return new Promise((resolve) => {
        resolveWrite = resolve;
      });
    },
  });
  const { documentRef, state } = createFakeDocument();

  const promise = copyToClipboard({
    text: "raw *note*",
    html: "<p>raw <strong>note</strong></p>",
    navigatorRef: { clipboard },
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.equal(calls.length, 1, "clipboard.write starts synchronously");
  resolveWrite();
  const result = await promise;

  assert.deepEqual(result, { ok: true, copied: "rich" });
  const items = calls[0];
  assert.equal(items.length, 1);
  assert.ok(items[0] instanceof FakeClipboardItem);
  const blobs = items[0].items;
  assert.ok(blobs["text/plain"] instanceof FakeBlob);
  assert.ok(blobs["text/html"] instanceof FakeBlob);
  assert.equal(blobs["text/plain"].type, "text/plain");
  assert.deepEqual(blobs["text/plain"].parts, ["raw *note*"]);
  assert.equal(blobs["text/html"].type, "text/html");
  assert.deepEqual(blobs["text/html"].parts, [
    "<p>raw <strong>note</strong></p>",
  ]);
  assert.deepEqual(state.execCalls, []);
});

test("copyToClipboard writes plain text through the Clipboard API", async () => {
  const { clipboard, calls } = createFakeClipboard();
  const { documentRef, state } = createFakeDocument();

  const result = await copyToClipboard({
    text: "hello world",
    navigatorRef: { clipboard },
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: true, copied: "plain" });
  const blobs = calls[0][0].items;
  assert.deepEqual(Object.keys(blobs), ["text/plain"]);
  assert.deepEqual(blobs["text/plain"].parts, ["hello world"]);
  assert.deepEqual(state.execCalls, []);
});

test("copyToClipboard falls back to execCommand when the Clipboard API is missing", async () => {
  const { documentRef, state, previousFocus } = createFakeDocument();

  const promise = copyToClipboard({
    text: "raw *note*",
    html: "<p>raw <strong>note</strong></p>",
    navigatorRef: {},
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(
    state.execCalls,
    ["copy"],
    "execCommand starts synchronously",
  );
  const result = await promise;

  assert.deepEqual(result, { ok: true, copied: "rich" });
  assert.deepEqual(state.lastData, {
    "text/plain": "raw *note*",
    "text/html": "<p>raw <strong>note</strong></p>",
  });
  const textarea = state.lastTextarea;
  assert.equal(textarea.value, "raw *note*");
  assert.equal(textarea.attrs.readonly, "");
  assert.equal(textarea.readOnly, true);
  assert.equal(textarea.style.position, "fixed");
  assert.match(textarea.style.left, /^-\d+px$/);
  assert.equal(textarea.style.fontSize, "16px");
  assert.equal(textarea.selected, true);
  assert.deepEqual(textarea.focusOptions, { preventScroll: true });
  assert.equal(textarea.removed, true);
  assert.deepEqual(state.appended, []);
  assert.deepEqual(previousFocus.focusCalls, [{ preventScroll: true }]);
});

test("copyToClipboard retries with execCommand when the Clipboard API rejects", async () => {
  const { clipboard, calls } = createFakeClipboard({
    write() {
      return Promise.reject(new Error("denied"));
    },
  });
  const { documentRef, state } = createFakeDocument();

  const result = await copyToClipboard({
    text: "hello",
    navigatorRef: { clipboard },
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: true, copied: "plain" });
  assert.ok(calls.length >= 1);
  assert.deepEqual(state.execCalls, ["copy"]);
  assert.deepEqual(state.lastData, { "text/plain": "hello" });
});

test("copyToClipboard writes plain text when rich ClipboardItem construction is unsupported", async () => {
  const { clipboard, calls } = createFakeClipboard();
  const { documentRef, state } = createFakeDocument();

  const promise = copyToClipboard({
    text: "raw note",
    html: "<p>raw note</p>",
    navigatorRef: { clipboard },
    documentRef,
    ClipboardItemCtor: PlainOnlyClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.equal(calls.length, 1, "plain write starts synchronously");
  const result = await promise;

  assert.deepEqual(result, { ok: true, copied: "plain" });
  const blobs = calls[0][0].items;
  assert.deepEqual(Object.keys(blobs), ["text/plain"]);
  assert.deepEqual(blobs["text/plain"].parts, ["raw note"]);
  assert.deepEqual(state.execCalls, []);
});

test("copyToClipboard reports plain when execCommand rejects text/html", async () => {
  const { documentRef, state } = createFakeDocument({ richSupported: false });

  const result = await copyToClipboard({
    text: "raw note",
    html: "<p>raw note</p>",
    navigatorRef: {},
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: true, copied: "plain" });
  assert.deepEqual(state.lastData, { "text/plain": "raw note" });
});

test("copyToClipboard fails when the API rejects and execCommand returns false", async () => {
  const { clipboard } = createFakeClipboard({
    write() {
      return Promise.reject(new Error("denied"));
    },
  });
  const { documentRef, state } = createFakeDocument({ execResult: false });

  const result = await copyToClipboard({
    text: "hello",
    navigatorRef: { clipboard },
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: false });
  assert.deepEqual(state.execCalls, ["copy"]);
});

test("copyToClipboard treats a copy listener that never fired as failure", async () => {
  const { documentRef, state } = createFakeDocument({ fireCopyEvent: false });

  const result = await copyToClipboard({
    text: "hello",
    navigatorRef: {},
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: false });
  assert.deepEqual(state.execCalls, ["copy"]);
  assert.equal(state.lastTextarea.removed, true);
});

test("copyToClipboard fails when execCommand cannot write text/plain", async () => {
  const { documentRef } = createFakeDocument({ plainSupported: false });

  const result = await copyToClipboard({
    text: "hello",
    navigatorRef: {},
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: false });
});

test("copyToClipboard fails and removes the copy listener when appending the textarea throws", async () => {
  const { documentRef, listeners } = createFakeDocument();
  documentRef.body.appendChild = () => {
    throw new Error("append failed");
  };

  const result = await copyToClipboard({
    text: "hello",
    navigatorRef: {},
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: false });
  assert.equal(listeners.has("copy"), false);
});

test("copyToClipboard keeps its copy result when restoring focus fails", async () => {
  const { documentRef, state, previousFocus } = createFakeDocument();
  previousFocus.focus = () => {
    throw new Error("focus failed");
  };

  const result = await copyToClipboard({
    text: "hello",
    html: "<p>hello</p>",
    navigatorRef: {},
    documentRef,
    ClipboardItemCtor: FakeClipboardItem,
    BlobCtor: FakeBlob,
  });

  assert.deepEqual(result, { ok: true, copied: "rich" });
  assert.deepEqual(state.lastData, {
    "text/plain": "hello",
    "text/html": "<p>hello</p>",
  });
});
