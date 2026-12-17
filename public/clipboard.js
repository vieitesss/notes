const TEXT_PLAIN = "text/plain";
const TEXT_HTML = "text/html";
const COPY_COMMAND = "copy";

function buildItem({ ClipboardItemCtor, BlobCtor, entries }) {
  const data = {};
  for (const [type, content] of entries) {
    data[type] = new BlobCtor([content], { type });
  }
  return new ClipboardItemCtor(data);
}

function tryWrite({ clipboard, ClipboardItemCtor, BlobCtor, entries }) {
  let item;
  try {
    item = buildItem({ ClipboardItemCtor, BlobCtor, entries });
  } catch {
    return null;
  }
  let written;
  try {
    written = clipboard.write([item]);
  } catch (error) {
    return Promise.reject(error);
  }
  return Promise.resolve(written);
}

function execCommandCopy({ text, html, documentRef }) {
  if (
    !documentRef ||
    typeof documentRef.createElement !== "function" ||
    typeof documentRef.execCommand !== "function"
  ) {
    return { ok: false };
  }

  const previousFocus = documentRef.activeElement ?? null;
  const textarea = documentRef.createElement("textarea");
  if (!textarea) return { ok: false };

  const richRequested = typeof html === "string" && html.length > 0;
  let listenerFired = false;
  let plainWritten = false;
  let richWritten = false;

  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute?.("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "-9999px";
  textarea.style.width = "1px";
  textarea.style.height = "1px";
  textarea.style.opacity = "0";
  textarea.style.overflow = "hidden";
  textarea.style.fontSize = "16px";

  const onCopy = (event) => {
    listenerFired = true;
    const data = event.clipboardData;
    if (!data || typeof data.setData !== "function") return;
    try {
      data.setData(TEXT_PLAIN, text);
      plainWritten = true;
    } catch {
      plainWritten = false;
    }
    if (richRequested) {
      try {
        data.setData(TEXT_HTML, html);
        richWritten = true;
      } catch {
        richWritten = false;
      }
    }
    event.preventDefault?.();
  };

  let commandResult = false;
  try {
    documentRef.addEventListener?.("copy", onCopy);
    documentRef.body?.appendChild?.(textarea);
    textarea.focus?.({ preventScroll: true });
    textarea.select?.();
    commandResult = documentRef.execCommand(COPY_COMMAND) === true;
  } catch {
    commandResult = false;
  } finally {
    documentRef.removeEventListener?.("copy", onCopy);
    textarea.remove?.();
    if (
      previousFocus &&
      previousFocus !== textarea &&
      typeof previousFocus.focus === "function"
    ) {
      try {
        previousFocus.focus({ preventScroll: true });
      } catch {
        try {
          previousFocus.focus();
        } catch {
          // Focus restoration is best effort.
        }
      }
    }
  }

  if (!commandResult || !listenerFired || !plainWritten) {
    return { ok: false };
  }
  return {
    ok: true,
    copied: richRequested && richWritten ? "rich" : "plain",
  };
}

function runExecCommand({ text, html, documentRef }) {
  return execCommandCopy({ text, html, documentRef });
}

export function copyToClipboard({
  text,
  html = "",
  navigatorRef = typeof navigator !== "undefined" ? navigator : null,
  documentRef = typeof document !== "undefined" ? document : null,
  ClipboardItemCtor =
    typeof ClipboardItem !== "undefined" ? ClipboardItem : null,
  BlobCtor = typeof Blob !== "undefined" ? Blob : null,
} = {}) {
  const plainText = typeof text === "string" ? text : String(text ?? "");
  const richHtml = typeof html === "string" ? html : "";
  const wantRich = richHtml.length > 0;
  const clipboard = navigatorRef?.clipboard;
  const canUseApi =
    clipboard &&
    typeof clipboard.write === "function" &&
    typeof ClipboardItemCtor === "function" &&
    typeof BlobCtor === "function";

  if (canUseApi) {
    if (wantRich) {
      const richWrite = tryWrite({
        clipboard,
        ClipboardItemCtor,
        BlobCtor,
        entries: [
          [TEXT_HTML, richHtml],
          [TEXT_PLAIN, plainText],
        ],
      });
      if (richWrite) {
        return richWrite.then(
          () => ({ ok: true, copied: "rich" }),
          () => retryPlainThenExecCommand({
            clipboard,
            ClipboardItemCtor,
            BlobCtor,
            text: plainText,
            html: richHtml,
            documentRef,
          }),
        );
      }
      const plainWrite = tryWrite({
        clipboard,
        ClipboardItemCtor,
        BlobCtor,
        entries: [[TEXT_PLAIN, plainText]],
      });
      if (plainWrite) {
        return plainWrite.then(
          () => ({ ok: true, copied: "plain" }),
          () => runExecCommand({ text: plainText, html: richHtml, documentRef }),
        );
      }
    } else {
      const plainWrite = tryWrite({
        clipboard,
        ClipboardItemCtor,
        BlobCtor,
        entries: [[TEXT_PLAIN, plainText]],
      });
      if (plainWrite) {
        return plainWrite.then(
          () => ({ ok: true, copied: "plain" }),
          () => runExecCommand({ text: plainText, html: "", documentRef }),
        );
      }
    }
  }

  return Promise.resolve(
    runExecCommand({ text: plainText, html: richHtml, documentRef }),
  );
}

function retryPlainThenExecCommand({
  clipboard,
  ClipboardItemCtor,
  BlobCtor,
  text,
  html,
  documentRef,
}) {
  const plainWrite = tryWrite({
    clipboard,
    ClipboardItemCtor,
    BlobCtor,
    entries: [[TEXT_PLAIN, text]],
  });
  if (plainWrite) {
    return plainWrite.then(
      () => ({ ok: true, copied: "plain" }),
      () => runExecCommand({ text, html, documentRef }),
    );
  }
  return runExecCommand({ text, html, documentRef });
}
