import {
  ACTIONS,
  Editor,
  MODES,
  computeMobileInputPosition,
  computeScrollTailHeight,
  computeScrollTopForCenter,
  computeScrollTopForCursor,
  computeVisualViewport,
  deleteWordBackward,
  filterItems,
  focusMobileInput,
  formatPosition,
  isMobileEnvironment,
  nodeOffsetToColumn,
  halfPageLinesForViewport,
  relativeLineNumbers,
  truncateMiddle,
} from "./editor.js";
import {
  toUnicodeText,
  toWhatsAppText,
  toRichHtml,
} from "./note-formats.js";
import { copyToClipboard } from "./clipboard.js";
import { createNoteSync } from "./sync.js";

const SHORTCUTS = [
  { keys: "h j k l / arrows", description: "move left, down, up, right" },
  { keys: "count + command", description: "repeat a motion or edit (10j, 3dd, 2Ctrl+d)" },
  { keys: "w b e", description: "next word, previous word, end of word" },
  { keys: "0 $", description: "start of line, end of line" },
  { keys: "gg G", description: "first line, last line" },
  { keys: "i a I A", description: "insert before, after, line start, line end" },
  { keys: "o O", description: "open line below, open line above" },
  { keys: "C S", description: "change to end of line, change whole line" },
  { keys: "x dd u", description: "delete character, delete line, undo" },
  { keys: "s", description: "substitute character (delete and insert)" },
  { keys: "dw cw", description: "delete word, change word" },
  { keys: "zz", description: "center cursor line" },
  { keys: "Ctrl+w Ctrl+Backspace", description: "delete previous word (insert)" },
  { keys: "Ctrl+u Ctrl+d", description: "scroll half page up or down" },
  { keys: "/ Enter n N", description: "search, confirm, next match, previous match" },
  { keys: ":w :delete :help", description: "save, delete note, show shortcuts" },
  { keys: "Tab", description: "autocomplete command (command mode)" },
  { keys: "Ctrl+x", description: "delete highlighted note (picker)" },
  { keys: "?", description: "open shortcuts and actions" },
];

const SHORTCUT_ACTIONS = [
  { action: ACTIONS.SAVE, keys: "Ctrl+s", description: "save note now" },
  { action: ACTIONS.OPEN_PICKER, keys: "Space Ctrl+p", description: "open notes or create a note" },
  { action: ACTIONS.RENAME_NOTE, keys: "R", description: "rename current note" },
  { action: ACTIONS.DELETE_NOTE, keys: ":delete", description: "delete current note" },
  { action: "toggle-theme", keys: "T", description: "toggle light/dark theme" },
];

const COPY_OPTIONS = [
  {
    type: "copy",
    format: "linkedin",
    label: "Copy for LinkedIn",
    hint: "also X/Twitter",
  },
  {
    type: "copy",
    format: "whatsapp",
    label: "Copy for WhatsApp",
    hint: "WhatsApp formatting",
  },
  {
    type: "copy",
    format: "rich",
    label: "Copy as rich text",
    hint: "Gmail, Docs, Notion, Word, Slack",
  },
  {
    type: "copy",
    format: "plain",
    label: "Copy plain text",
    hint: "raw Markdown",
  },
];

const COPY_FEEDBACK_MS = 3000;

const HANDLED_NAMED_KEYS = new Set([
  "Escape",
  "Enter",
  "Backspace",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
]);

const titleEl = document.getElementById("note-title");
const bufferEl = document.getElementById("buffer");
const mobileInputEl = document.getElementById("mobile-input");
const modeIndicatorEl = document.getElementById("mode-indicator");
const searchIndicatorEl = document.getElementById("search-indicator");
const saveStatusEl = document.getElementById("save-status");
const positionIndicatorEl = document.getElementById("position-indicator");
const statuslineEl = document.querySelector(".statusline");
const shortcutsButtonEl = document.getElementById("shortcuts-button");
const overlayEl = document.getElementById("modal-overlay");
const modalEl = document.getElementById("modal");
const modalSearchEl = document.getElementById("modal-search");
const modalListEl = document.getElementById("modal-list");
const modalHintEl = document.getElementById("modal-hint");
const modalManualEl = document.getElementById("modal-copy-manual");
const copyManualTextEl = document.getElementById("copy-manual-text");
const copyManualCloseEl = document.getElementById("copy-manual-close");
const copyButtonEl = document.getElementById("copy-button");
const copyFeedbackEl = document.getElementById("copy-feedback");

const editor = new Editor("");

let saveStatus = "";
let modal = null;
let charWidth = 0;
let copyAttempt = 0;
let copyFeedbackTimer = null;
let isMobileComposing = false;

const sync = createNoteSync({
  editor,
  requestJson,
  setStatus: setSaveStatus,
  onReload: () => {
    syncMobileInputFromEditor();
    render();
  },
  onNoteChanged: updateTitle,
  isBlocked: () => Boolean(modal),
  getScrollTop,
  setScrollTop,
});

const THEME_STORAGE_KEY = "notes-theme";
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function readStoredTheme() {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function applyStoredTheme() {
  const theme = readStoredTheme();
  if (theme) {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme;
  }
}

function currentTheme() {
  const attr = document.documentElement.dataset.theme;
  if (attr === "light" || attr === "dark") return attr;
  return darkQuery.matches ? "dark" : "light";
}

function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Theme still applies for this session when storage is unavailable.
  }
  document.documentElement.dataset.theme = next;
}

function requestJson(url, options) {
  return fetch(url, options).then(async (response) => {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const error = new Error(data?.error || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return data;
  });
}

function jsonOptions(method, body) {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function setSaveStatus(text) {
  saveStatus = text;
  saveStatusEl.textContent = text;
}

function clearCopyFeedback() {
  clearTimeout(copyFeedbackTimer);
  copyFeedbackTimer = null;
  copyFeedbackEl.textContent = "";
}

function showCopyFeedback(message) {
  clearCopyFeedback();
  copyFeedbackEl.textContent = message;
  copyFeedbackTimer = setTimeout(() => {
    copyFeedbackTimer = null;
    copyFeedbackEl.textContent = "";
  }, COPY_FEEDBACK_MS);
}

function measureCharWidth() {
  if (charWidth > 0) return charWidth;
  const probe = document.createElement("span");
  probe.textContent = "0000000000";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.whiteSpace = "pre";
  document.body.appendChild(probe);
  const width = probe.getBoundingClientRect().width / 10;
  probe.remove();
  charWidth = width > 0 ? width : 9;
  return charWidth;
}

function updateTitle() {
  const label = sync.currentName ?? "Notes";
  const available = titleEl.clientWidth || 80 * measureCharWidth();
  const maxChars = Math.max(1, Math.floor(available / measureCharWidth()));
  titleEl.textContent = truncateMiddle(label, maxChars);
  document.title = label;
}

function renderStatus() {
  modeIndicatorEl.textContent = `--${editor.mode}--`;
  if (editor.mode === MODES.SEARCH) {
    searchIndicatorEl.textContent = `/${editor.searchQuery}`;
  } else if (editor.mode === MODES.COMMAND) {
    searchIndicatorEl.textContent = `:${editor.commandQuery}`;
  } else {
    searchIndicatorEl.textContent = "";
  }
  positionIndicatorEl.textContent = formatPosition(
    editor.line,
    editor.col,
    editor.lines.length,
  );
  if (saveStatusEl.textContent !== saveStatus) {
    saveStatusEl.textContent = saveStatus;
  }
}

function renderLine(lineText, isCurrent) {
  const lineEl = document.createElement("span");
  lineEl.className = "line";

  if (!isCurrent) {
    lineEl.textContent = lineText;
    return lineEl;
  }

  const col = editor.col;
  if (editor.mode === MODES.INSERT) {
    if (col > 0) lineEl.appendChild(document.createTextNode(lineText.slice(0, col)));
    const cursorEl = document.createElement("span");
    cursorEl.className = "cursor insert";
    lineEl.appendChild(cursorEl);
    if (col < lineText.length) {
      lineEl.appendChild(document.createTextNode(lineText.slice(col)));
    }
    return lineEl;
  }

  if (col > 0) lineEl.appendChild(document.createTextNode(lineText.slice(0, col)));
  const cursorEl = document.createElement("span");
  cursorEl.className = "cursor";
  cursorEl.textContent = lineText[col] ?? " ";
  lineEl.appendChild(cursorEl);
  if (col + 1 < lineText.length) {
    lineEl.appendChild(document.createTextNode(lineText.slice(col + 1)));
  }
  return lineEl;
}

function syncVisualViewport() {
  const root = document.documentElement;
  const layoutHeight = root.clientHeight || window.innerHeight;
  const { top, height, bottom } = computeVisualViewport(
    window.visualViewport,
    window.innerHeight,
    layoutHeight,
  );
  root.style.setProperty("--viewport-height", `${height}px`);
  root.style.setProperty("--viewport-top", `${top}px`);
  root.style.setProperty("--viewport-bottom", `${bottom}px`);
}

function syncChromeOffsets() {
  const root = document.documentElement;
  root.style.setProperty("--title-height", `${titleEl.offsetHeight}px`);
  root.style.setProperty("--status-height", `${statuslineEl.offsetHeight}px`);
}

function scrollRoot() {
  return document.scrollingElement || document.documentElement;
}

function getScrollTop() {
  return scrollRoot().scrollTop;
}

function setScrollTop(value) {
  scrollRoot().scrollTop = value;
}

function maxScrollTop() {
  return Math.max(0, scrollRoot().scrollHeight - window.innerHeight);
}

function visibleEditorRect() {
  return {
    top: titleEl.getBoundingClientRect().bottom,
    bottom: statuslineEl.getBoundingClientRect().top,
  };
}

function getCursorRect() {
  const cursorEl = bufferEl.querySelector(".cursor");
  if (!cursorEl) return null;
  const rect = cursorEl.getBoundingClientRect();
  if (rect.height > 0) return rect;
  const rowEl = cursorEl.closest(".buffer-row");
  if (!rowEl) return rect;
  const rowRect = rowEl.getBoundingClientRect();
  return {
    top: rowRect.top,
    bottom: rowRect.bottom,
    left: rect.left,
    right: rect.right,
    width: rect.width,
    height: rowRect.height,
  };
}

function scrollCursorIntoView() {
  const cursorRect = getCursorRect();
  if (!cursorRect) return;
  const current = getScrollTop();
  const nextScrollTop = computeScrollTopForCursor(
    current,
    visibleEditorRect(),
    cursorRect,
  );
  if (nextScrollTop !== current) {
    setScrollTop(nextScrollTop);
  }
}

function centerCursorLine() {
  const cursorRect = getCursorRect();
  if (!cursorRect) return;
  const current = getScrollTop();
  const nextScrollTop = computeScrollTopForCenter(
    current,
    visibleEditorRect(),
    cursorRect,
    maxScrollTop(),
  );
  if (nextScrollTop !== current) {
    setScrollTop(nextScrollTop);
  }
}

function viewportLineHeight() {
  return parseFloat(getComputedStyle(document.body).lineHeight) || 22;
}

function availableEditorHeight() {
  const rect = visibleEditorRect();
  return Math.max(0, rect.bottom - rect.top);
}

function viewportHalfPageLines() {
  return halfPageLinesForViewport(
    availableEditorHeight(),
    viewportLineHeight(),
  );
}

function scrollHalfPage(direction, count = 1) {
  const lineHeight = viewportLineHeight();
  const next =
    getScrollTop() + direction * count * editor.halfPageLines * lineHeight;
  setScrollTop(Math.min(Math.max(0, next), maxScrollTop()));
  scrollCursorIntoView();
}

function syncMobileInputPosition() {
  if (!mobileInputEl || !editor.insertOnly) return;
  const cursorRect = getCursorRect();
  const vv = window.visualViewport;
  const viewportRect = {
    top: vv ? vv.offsetTop : 0,
    left: vv ? vv.offsetLeft : 0,
    width: vv ? vv.width : window.innerWidth,
    height: vv ? vv.height : window.innerHeight,
  };
  const pos = computeMobileInputPosition(cursorRect, viewportRect);
  mobileInputEl.style.top = `${pos.top}px`;
  mobileInputEl.style.left = `${pos.left}px`;
}

function syncMobileInputFromEditor() {
  if (!mobileInputEl || !editor.insertOnly || isMobileComposing) return;
  const text = editor.text;
  if (mobileInputEl.value !== text) {
    mobileInputEl.value = text;
  }
  const offset = editor.cursorOffset;
  if (
    mobileInputEl.selectionStart !== offset ||
    mobileInputEl.selectionEnd !== offset
  ) {
    mobileInputEl.setSelectionRange?.(offset, offset);
  }
}

function syncMobileMode() {
  const mobile = isMobileEnvironment({
    userAgentData: navigator.userAgentData,
    userAgent: navigator.userAgent,
    matchMedia: typeof window.matchMedia === "function" ? window.matchMedia.bind(window) : undefined,
    innerWidth: window.innerWidth,
  });
  editor.setInsertOnly(mobile);
  document.documentElement.classList.toggle("is-mobile", mobile);
  syncVisualViewport();
  if (mobile) {
    syncMobileInputFromEditor();
  } else {
    isMobileComposing = false;
    if (mobileInputEl && document.activeElement === mobileInputEl) {
      mobileInputEl.value = "";
      mobileInputEl.blur();
    }
  }
}

function syncEditorFromMobileInput() {
  if (!mobileInputEl || !editor.insertOnly) return;
  const text = mobileInputEl.value;
  const caret = mobileInputEl.selectionStart ?? text.length;
  const textChanged = editor.replaceTextFromInput(text, caret);
  if (textChanged) markChanged();
  render();
}

function caretPointFromClient(clientX, clientY) {
  if (typeof document.caretPositionFromPoint === "function") {
    const pos = document.caretPositionFromPoint(clientX, clientY);
    if (pos) return { node: pos.offsetNode, offset: pos.offset };
  }
  if (typeof document.caretRangeFromPoint === "function") {
    const range = document.caretRangeFromPoint(clientX, clientY);
    if (range) return { node: range.startContainer, offset: range.startOffset };
  }
  return null;
}

function handleBufferClick(event) {
  if (modal) return;
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const rowEl = target?.closest?.(".buffer-row");

  if (!rowEl || rowEl.dataset.line === undefined) {
    const lastLine = editor.lines.length - 1;
    editor.setCursor(lastLine, editor.lines[lastLine].length);
    syncMobileInputFromEditor();
    render();
    if (editor.insertOnly) {
      focusMobileInput(mobileInputEl, document.activeElement);
    }
    return;
  }

  const lineIndex = Number(rowEl.dataset.line);
  const lineEl = rowEl.querySelector(".line");
  const lineLength = editor.lines[lineIndex]?.length ?? 0;

  let col = 0;
  if (!target.closest(".gutter") && lineEl) {
    const point = caretPointFromClient(event.clientX, event.clientY);
    const resolved = point
      ? nodeOffsetToColumn(lineEl, point.node, point.offset, lineLength)
      : null;
    col = resolved !== null ? resolved : lineLength;
  }

  editor.setCursor(lineIndex, col);
  syncMobileInputFromEditor();
  render();
  if (editor.insertOnly) {
    focusMobileInput(mobileInputEl, document.activeElement);
  }
}

function renderBufferRow(gutterText, lineEl, isCurrent, lineIndex = null) {
  const rowEl = document.createElement("div");
  rowEl.className = "buffer-row";
  if (lineIndex !== null) rowEl.dataset.line = String(lineIndex);
  const gutterEl = document.createElement("span");
  gutterEl.className = isCurrent ? "gutter current" : "gutter";
  gutterEl.textContent = gutterText;
  rowEl.append(gutterEl, lineEl);
  return rowEl;
}

function render() {
  updateTitle();
  renderStatus();
  syncChromeOffsets();

  const lines = editor.lines;
  const numbers = relativeLineNumbers(lines.length, editor.line);
  const fragment = document.createDocumentFragment();

  for (let index = 0; index < lines.length; index++) {
    const isCurrent = index === editor.line;
    fragment.appendChild(
      renderBufferRow(
        String(numbers[index]),
        renderLine(lines[index], isCurrent),
        isCurrent,
        index,
      ),
    );
  }

  const scrollTop = getScrollTop();
  bufferEl.replaceChildren(fragment);

  const lineHeight = viewportLineHeight();
  const tailHeight = computeScrollTailHeight(
    availableEditorHeight(),
    lineHeight,
  );
  const fillerCount = Math.max(0, Math.floor(tailHeight / lineHeight));
  const tailEl = document.createElement("div");
  tailEl.className = "buffer-tail";
  for (let index = 0; index < fillerCount; index++) {
    const emptyLine = document.createElement("span");
    emptyLine.className = "line";
    tailEl.appendChild(renderBufferRow("~", emptyLine, false));
  }
  bufferEl.appendChild(tailEl);
  setScrollTop(scrollTop);
  scrollCursorIntoView();
  syncMobileInputPosition();
}

function saveNow() {
  return sync.saveNow();
}

function markChanged() {
  sync.noteChanged();
}

function handleEditorKey(key) {
  const previousMode = editor.mode;
  const previousText = editor.text;
  const halfPage = key === "Ctrl+d" || key === "Ctrl+u";
  if (halfPage) editor.setHalfPageLines(viewportHalfPageLines());
  const action = editor.handleKey(key);
  const textChanged = editor.text !== previousText;

  if (key === "T" && previousMode === MODES.NORMAL) toggleTheme();

  if (textChanged) markChanged();
  render();

  if (halfPage && previousMode === MODES.NORMAL) {
    scrollHalfPage(key === "Ctrl+d" ? 1 : -1, editor.lastCount);
  }

  if (previousMode === MODES.INSERT && editor.mode === MODES.NORMAL) {
    saveNow();
  }

  if (action === ACTIONS.OPEN_PICKER) openPicker();
  else if (action === ACTIONS.OPEN_SHORTCUTS) openShortcuts();
  else if (action === ACTIONS.RENAME_NOTE) renameCurrentNote();
  else if (action === ACTIONS.DELETE_NOTE) deleteCurrentNote();
  else if (action === ACTIONS.SAVE) saveNow();
  else if (action === ACTIONS.CENTER_LINE) centerCursorLine();
}

function keyFromEvent(event) {
  if (event.ctrlKey || event.metaKey) {
    const lower = event.key.toLowerCase();
    if (lower === "p") return "Ctrl+p";
    if (lower === "s") return "Ctrl+s";
    if (lower === "w" && event.ctrlKey && !event.metaKey) return "Ctrl+w";
    if (event.key === "Backspace" && event.ctrlKey && !event.metaKey) {
      return "Ctrl+Backspace";
    }
    if (lower === "c" && event.ctrlKey && !event.metaKey) return "Ctrl+c";
    if (lower === "u" && event.ctrlKey && !event.metaKey) return "Ctrl+u";
    if (lower === "d" && event.ctrlKey && !event.metaKey) return "Ctrl+d";
    return null;
  }
  if (event.altKey) return null;
  return event.key;
}

function isEditorKey(key) {
  if (
    key === "Ctrl+p" ||
    key === "Ctrl+s" ||
    key === "Ctrl+w" ||
    key === "Ctrl+Backspace" ||
    key === "Ctrl+c" ||
    key === "Ctrl+u" ||
    key === "Ctrl+d"
  ) {
    return true;
  }
  return key.length === 1 || HANDLED_NAMED_KEYS.has(key);
}

function modalAriaLabel(kind) {
  if (kind === "picker") return "Note picker";
  if (kind === "copy") return "Copy note";
  return "Shortcuts";
}

function openModal({ kind, notes = [], placeholder }) {
  modal = { kind, notes, query: "", highlighted: 0, items: [] };
  modalSearchEl.value = "";
  modalSearchEl.placeholder = placeholder;
  modalSearchEl.hidden = kind === "copy";
  modalManualEl.hidden = true;
  modalListEl.hidden = false;
  modalHintEl.hidden = true;
  modalHintEl.textContent = "";
  overlayEl.hidden = false;
  modalEl.setAttribute("aria-label", modalAriaLabel(kind));
  renderModal();
  if (kind !== "copy") modalSearchEl.focus();
}

function closeModal() {
  modal = null;
  overlayEl.hidden = true;
  modalListEl.replaceChildren();
  modalListEl.hidden = false;
  modalManualEl.hidden = true;
  modalHintEl.hidden = true;
  modalHintEl.textContent = "";
  modalSearchEl.hidden = false;
  modalSearchEl.blur();
  copyManualTextEl.value = "";
  copyManualTextEl.blur();
}

function buildModalItems() {
  if (!modal) return [];
  if (modal.kind === "copy") return COPY_OPTIONS;
  if (modal.kind === "shortcuts") {
    const actions = filterItems(SHORTCUT_ACTIONS, modal.query).map((item) => ({
      type: "action",
      action: item.action,
      section: "Actions",
      label: `${item.keys.padEnd(20)} ${item.description}`,
    }));
    const shortcuts = filterItems(SHORTCUTS, modal.query).map((item) => ({
      type: "shortcut",
      section: "Shortcuts",
      label: `${item.keys.padEnd(20)} ${item.description}`,
    }));
    return [...actions, ...shortcuts];
  }

  const names = modal.notes.map((note) => note.name);
  const items = filterItems(names, modal.query).map((name) => ({
    type: "note",
    label: name,
    name,
  }));
  const query = modal.query.trim();
  if (query && !names.includes(query)) {
    items.push({ type: "create", label: `+ create "${query}"`, name: query });
  }
  return items;
}

function setModalQuery(value) {
  if (!modal) return;
  modal.query = value;
  modal.highlighted = 0;
  renderModal();
}

function renderModal() {
  if (!modal) {
    overlayEl.hidden = true;
    return;
  }
  if (modal.kind === "copy" && modal.manual) {
    renderCopyManual();
    return;
  }
  overlayEl.hidden = false;
  modalSearchEl.hidden = modal.kind === "copy";
  modalListEl.hidden = false;
  modalManualEl.hidden = true;
  modalHintEl.hidden = modal.kind !== "picker";
  modalHintEl.textContent = modal.kind === "picker" ? "Ctrl+x delete highlighted note" : "";

  const items = buildModalItems();
  modal.items = items;
  if (modal.highlighted >= items.length) {
    modal.highlighted = Math.max(0, items.length - 1);
  }

  const fragment = document.createDocumentFragment();
  let lastSection = null;
  items.forEach((item, index) => {
    if (item.section && item.section !== lastSection) {
      const sectionEl = document.createElement("li");
      sectionEl.className = "modal-section";
      sectionEl.textContent = item.section;
      fragment.appendChild(sectionEl);
      lastSection = item.section;
    }
    if (modal.kind === "copy") {
      const itemEl = document.createElement("li");
      itemEl.className = "modal-item copy-item";
      const buttonEl = document.createElement("button");
      buttonEl.type = "button";
      buttonEl.className = "copy-option";
      buttonEl.dataset.format = item.format;
      if (index === modal.highlighted) buttonEl.classList.add("highlighted");
      const labelEl = document.createElement("span");
      labelEl.className = "copy-label";
      labelEl.textContent = item.label;
      const hintEl = document.createElement("span");
      hintEl.className = "copy-hint";
      hintEl.textContent = item.hint;
      buttonEl.append(labelEl, hintEl);
      buttonEl.addEventListener("click", () => {
        modal.highlighted = index;
        activateModalItem(item);
      });
      itemEl.appendChild(buttonEl);
      fragment.appendChild(itemEl);
      return;
    }
    const itemEl = document.createElement("li");
    itemEl.className = "modal-item";
    if (item.type === "note" || item.type === "create") {
      itemEl.classList.add("picker-item");
    }
    if (item.type === "action") {
      itemEl.classList.add("action-item");
    }
    if (index === modal.highlighted) itemEl.classList.add("highlighted");
    itemEl.textContent = item.label;
    itemEl.addEventListener("click", () => {
      modal.highlighted = index;
      activateModalItem(item);
    });
    fragment.appendChild(itemEl);
  });

  if (items.length === 0) {
    const emptyEl = document.createElement("li");
    emptyEl.className = "modal-item";
    emptyEl.textContent =
      modal.kind === "picker"
        ? "No notes yet - type a name to create one"
        : "No matching actions or shortcuts";
    fragment.appendChild(emptyEl);
  }

  modalListEl.replaceChildren(fragment);
  if (modal.kind === "copy") {
    modalListEl
      .querySelector(".copy-option.highlighted")
      ?.focus({ preventScroll: true });
  }
}

function renderCopyManual() {
  overlayEl.hidden = false;
  modalSearchEl.hidden = true;
  modalListEl.hidden = true;
  modalHintEl.hidden = true;
  modalHintEl.textContent = "";
  modalManualEl.hidden = false;
  copyManualTextEl.value = modal.manualText;
  copyManualTextEl.focus({ preventScroll: true });
  copyManualTextEl.select();
}

function showCopyManual(text) {
  modal = {
    kind: "copy",
    notes: [],
    query: "",
    highlighted: 0,
    items: [],
    manual: true,
    manualText: text,
  };
  modalEl.setAttribute("aria-label", modalAriaLabel("copy"));
  renderModal();
}

async function activateModalItem(
  item = modal?.items?.[modal?.highlighted],
) {
  if (!modal || !item) return;
  if (item.type === "note") {
    const opened = await openNote(item.name);
    if (opened) closeModal();
  } else if (item.type === "create") {
    const created = await createNote(item.name);
    if (created) closeModal();
  } else if (item.type === "copy") {
    copyNote(item.format);
  } else if (item.type === "action") {
    const action = item.action;
    closeModal();
    if (action === "toggle-theme") {
      toggleTheme();
    } else if (action === ACTIONS.SAVE) {
      await saveNow();
    } else if (action === ACTIONS.OPEN_PICKER) {
      await openPicker();
    } else if (action === ACTIONS.RENAME_NOTE) {
      await renameCurrentNote();
    } else if (action === ACTIONS.DELETE_NOTE) {
      await deleteCurrentNote();
    }
  }
}

function moveModalHighlight(delta) {
  if (!modal) return;
  const count = modal.items.length;
  if (count === 0) return;
  modal.highlighted = (modal.highlighted + delta + count) % count;
  renderModal();
}

function feedbackForCopy(format, copied) {
  if (format === "linkedin") return "Copied for LinkedIn";
  if (format === "whatsapp") return "Copied for WhatsApp";
  if (format === "rich") {
    return copied === "plain"
      ? "Copied as plain text (rich text not available)"
      : "Copied as rich text";
  }
  return "Copied plain text";
}

function copyNote(format) {
  clearCopyFeedback();
  const markdown = editor.text;
  if (markdown.trim() === "") {
    closeModal();
    showCopyFeedback("Note is empty");
    return;
  }

  let text = markdown;
  let html = "";
  if (format === "linkedin") {
    text = toUnicodeText(markdown);
  } else if (format === "whatsapp") {
    text = toWhatsAppText(markdown);
  } else if (format === "rich") {
    html = toRichHtml(markdown);
  }

  closeModal();
  const attempt = ++copyAttempt;
  copyToClipboard({ text, html }).then((result) => {
    if (attempt !== copyAttempt) return;
    if (!result.ok) {
      showCopyManual(text);
      return;
    }
    showCopyFeedback(feedbackForCopy(format, result.copied));
  });
}

function openCopyModal() {
  if (modal) return;
  if (editor.insertOnly) syncEditorFromMobileInput();
  mobileInputEl?.blur();
  openModal({ kind: "copy", placeholder: "" });
}

async function openNote(name) {
  try {
    const note = await requestJson(`/api/notes/${encodeURIComponent(name)}`);
    editor.setContent(note.content ?? "");
    sync.adoptNote(note);
    syncMobileInputFromEditor();
    render();
    return true;
  } catch (error) {
    setSaveStatus(`open failed: ${error.message}`);
    return false;
  }
}

async function createNote(name) {
  try {
    const created = await requestJson(
      "/api/notes",
      jsonOptions("POST", { name, content: "" }),
    );
    editor.setContent(created.content ?? "");
    sync.adoptNote(created);
    syncMobileInputFromEditor();
    render();
    return true;
  } catch (error) {
    setSaveStatus(`create failed: ${error.message}`);
    return false;
  }
}

async function openLastOpenedOrPicker() {
  try {
    const data = await requestJson("/api/last-opened");
    if (data?.name && (await openNote(data.name))) return;
  } catch {
    // Fall back to the picker when the last opened note cannot be loaded.
  }
  await openPicker();
}

async function openPicker() {
  if (sync.isDirty()) {
    const saved = await saveNow();
    if (!saved) return;
  }
  let notes = [];
  try {
    const data = await requestJson("/api/notes");
    notes = Array.isArray(data?.notes) ? data.notes : [];
  } catch (error) {
    setSaveStatus(`could not load notes: ${error.message}`);
  }
  openModal({
    kind: "picker",
    notes,
    placeholder: "Search notes or create new...",
  });
}

function openShortcuts() {
  openModal({
    kind: "shortcuts",
    placeholder: "Search actions and shortcuts...",
  });
}

async function renameCurrentNote() {
  if (!sync.currentName) return;
  const answer = window.prompt("Rename note", sync.currentName);
  if (answer === null) return;
  const newName = answer.trim();
  if (!newName || newName === sync.currentName) return;

  if (sync.isDirty()) {
    const saved = await saveNow();
    if (!saved) return;
  }

  const oldName = sync.currentName;
  try {
    const renamed = await requestJson(
      `/api/notes/${encodeURIComponent(oldName)}`,
      jsonOptions("PATCH", { newName }),
    );
    if (sync.currentName === oldName) {
      sync.noteRenamed(renamed);
    }
  } catch (error) {
    setSaveStatus(`rename failed: ${error.message}`);
  }
}

async function deleteNote(name) {
  if (!name) return false;
  if (!window.confirm(`Delete "${name}"?`)) return false;
  const isCurrent = sync.currentName === name;
  if (isCurrent) {
    if (sync.isDirty()) {
      const saved = await saveNow();
      if (!saved) return false;
    }
    sync.forgetNote();
  }
  try {
    await requestJson(`/api/notes/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  } catch (error) {
    if (isCurrent) await openNote(name);
    setSaveStatus(`delete failed: ${error.message}`);
    return false;
  }
  if (isCurrent) {
    editor.setContent("");
    syncMobileInputFromEditor();
    render();
  }
  setSaveStatus(`deleted "${name}"`);
  return true;
}

async function deleteCurrentNote() {
  const name = sync.currentName;
  if (!name) return;
  if (!(await deleteNote(name))) return;
  await openPicker();
}

async function deleteNoteFromPicker(name) {
  if (!(await deleteNote(name))) return;
  if (!modal || modal.kind !== "picker") return;
  modal.notes = modal.notes.filter((note) => note.name !== name);
  renderModal();
}

document.addEventListener("keydown", (event) => {
  if (modal) {
    if (modal.kind === "copy" && modal.manual) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
      } else if (event.key === "Tab") {
        event.preventDefault();
        const next =
          event.shiftKey
            ? document.activeElement === copyManualTextEl
              ? copyManualCloseEl
              : copyManualTextEl
            : document.activeElement === copyManualCloseEl
              ? copyManualTextEl
              : copyManualCloseEl;
        next.focus({ preventScroll: true });
      }
      return;
    }
    if (modal.kind === "copy" && event.key === "Tab") {
      event.preventDefault();
      moveModalHighlight(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal();
    } else if (
      modal.kind === "picker" &&
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.key.toLowerCase() === "x"
    ) {
      event.preventDefault();
      const item = modal.items[modal.highlighted];
      if (item?.type === "note") deleteNoteFromPicker(item.name);
    } else if (
      modal.kind !== "copy" &&
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      (event.key.toLowerCase() === "w" || event.key === "Backspace")
    ) {
      event.preventDefault();
      const value = modalSearchEl.value;
      const start = modalSearchEl.selectionStart ?? value.length;
      const result = deleteWordBackward(value, start);
      modalSearchEl.value = result.text;
      modalSearchEl.setSelectionRange?.(result.index, result.index);
      setModalQuery(result.text);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveModalHighlight(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveModalHighlight(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      activateModalItem();
    }
    return;
  }

  if (event.isComposing || event.key === "Process" || event.keyCode === 229) {
    return;
  }

  const key = keyFromEvent(event);
  if (editor.insertOnly && event.target === mobileInputEl) {
    if (key === "Ctrl+s" || key === "Ctrl+p") {
      event.preventDefault();
      handleEditorKey(key);
    }
    return;
  }
  if (key === "Tab") {
    if (editor.mode !== MODES.COMMAND) return;
    event.preventDefault();
    handleEditorKey(key);
    return;
  }
  if (key === null || !isEditorKey(key)) return;
  event.preventDefault();
  handleEditorKey(key);
});

if (mobileInputEl) {
  mobileInputEl.addEventListener("compositionstart", () => {
    isMobileComposing = true;
  });

  mobileInputEl.addEventListener("compositionupdate", () => {
    if (modal || !editor.insertOnly) return;
    isMobileComposing = true;
    syncEditorFromMobileInput();
  });

  mobileInputEl.addEventListener("input", () => {
    if (modal || !editor.insertOnly) return;
    syncEditorFromMobileInput();
  });

  mobileInputEl.addEventListener("compositionend", () => {
    isMobileComposing = false;
    if (modal || !editor.insertOnly) return;
    syncEditorFromMobileInput();
  });
}

modalSearchEl.addEventListener("input", () => {
  setModalQuery(modalSearchEl.value);
});

overlayEl.addEventListener("click", (event) => {
  if (event.target === overlayEl) closeModal();
});

bufferEl.addEventListener("click", handleBufferClick);

copyButtonEl.addEventListener("click", () => openCopyModal());
shortcutsButtonEl.addEventListener("click", () => openShortcuts());
copyManualCloseEl.addEventListener("click", () => closeModal());

window.addEventListener("beforeunload", (event) => {
  if (sync.isDirty() || sync.isSaving()) {
    event.preventDefault();
    event.returnValue = "";
  }
});

window.addEventListener("focus", () => {
  sync.refresh();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") sync.refresh();
});

setInterval(() => {
  if (document.visibilityState === "visible") sync.refresh();
}, 5000);

window.addEventListener("resize", () => {
  charWidth = 0;
  syncMobileMode();
  render();
});

if (window.visualViewport) {
  const handleViewportChange = () => {
    syncVisualViewport();
    syncMobileInputPosition();
  };
  window.visualViewport.addEventListener("resize", () => {
    handleViewportChange();
    if (document.activeElement === mobileInputEl) {
      scrollCursorIntoView();
    }
  });
  window.visualViewport.addEventListener("scroll", handleViewportChange);
}

applyStoredTheme();
syncMobileMode();
render();
openLastOpenedOrPicker();
