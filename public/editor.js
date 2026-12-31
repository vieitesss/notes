export const MODES = Object.freeze({
  NORMAL: "NORMAL",
  INSERT: "INSERT",
  SEARCH: "SEARCH",
  COMMAND: "COMMAND",
});

export const ACTIONS = Object.freeze({
  OPEN_PICKER: "open-picker",
  OPEN_SHORTCUTS: "open-shortcuts",
  RENAME_NOTE: "rename-note",
  DELETE_NOTE: "delete-note",
  SAVE: "save",
  CENTER_LINE: "center-line",
});

export const COMMANDS = Object.freeze(["w", "delete", "help"]);

export function completeCommand(input) {
  const query = String(input ?? "");
  if (!query) return query;
  const matches = COMMANDS.filter((command) => command.startsWith(query));
  if (matches.length === 0) return query;
  if (matches.length === 1) return matches[0];
  let prefix = matches[0];
  for (const match of matches.slice(1)) {
    while (!match.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

export const MOBILE_BREAKPOINT = 768;

const MOBILE_UA_RE =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;

export function isMobileEnvironment({
  userAgentData,
  userAgent = "",
  matchMedia,
  innerWidth,
} = {}) {
  if (userAgentData?.mobile === true) return true;
  if (typeof matchMedia === "function" && matchMedia("(pointer: coarse)")?.matches) {
    return true;
  }
  if (MOBILE_UA_RE.test(String(userAgent))) return true;
  if (typeof matchMedia === "function") {
    return Boolean(matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)?.matches);
  }
  if (Number.isFinite(innerWidth)) {
    return innerWidth <= MOBILE_BREAKPOINT;
  }
  return false;
}

export function focusMobileInput(inputEl, activeElement) {
  if (!inputEl) return false;
  if (activeElement === inputEl) {
    inputEl.blur?.();
  }
  try {
    inputEl.focus({ preventScroll: true });
  } catch {
    inputEl.focus();
  }
  return true;
}

export function computeScrollTopForCursor(scrollTop, containerRect, cursorRect) {
  if (!containerRect || !cursorRect) return scrollTop;
  if (cursorRect.top < containerRect.top) {
    return Math.max(0, scrollTop - (containerRect.top - cursorRect.top));
  }
  if (cursorRect.bottom > containerRect.bottom) {
    return scrollTop + (cursorRect.bottom - containerRect.bottom);
  }
  return scrollTop;
}

export function computeScrollTopForCenter(
  scrollTop,
  containerRect,
  cursorRect,
  maxScrollTop = Infinity,
) {
  const base = Number.isFinite(scrollTop) ? scrollTop : 0;
  const limit = Number.isFinite(maxScrollTop)
    ? Math.max(0, maxScrollTop)
    : Infinity;
  const clamp = (value) => Math.min(Math.max(0, value), limit);
  if (!containerRect || !cursorRect) return clamp(base);
  const cursorCenter = (cursorRect.top + cursorRect.bottom) / 2;
  const containerCenter = (containerRect.top + containerRect.bottom) / 2;
  if (!Number.isFinite(cursorCenter) || !Number.isFinite(containerCenter)) {
    return clamp(base);
  }
  return clamp(base + (cursorCenter - containerCenter));
}

export function computeScrollTailHeight(viewportHeight, lineHeight) {
  const height = Number(viewportHeight);
  const rowHeight = Number(lineHeight);
  if (!Number.isFinite(height) || !Number.isFinite(rowHeight)) return 0;
  if (height <= 0 || rowHeight <= 0) return 0;
  return Math.max(0, height - rowHeight);
}

export function halfPageLinesForViewport(viewportHeight, lineHeight) {
  const height = Number(viewportHeight);
  const rowHeight = Number(lineHeight);
  if (!Number.isFinite(height) || !Number.isFinite(rowHeight)) return 1;
  if (height <= 0 || rowHeight <= 0) return 1;
  return Math.max(1, Math.floor(height / rowHeight / 2));
}

export function computeVisualViewport(
  visualViewport,
  innerHeight,
  layoutHeight = innerHeight,
) {
  const height = Number.isFinite(visualViewport?.height)
    ? visualViewport.height
    : Number.isFinite(innerHeight)
      ? innerHeight
      : 0;
  const top = Number.isFinite(visualViewport?.offsetTop)
    ? visualViewport.offsetTop
    : 0;
  const baseHeight = Number.isFinite(layoutHeight) ? layoutHeight : height;
  const bottom = Math.max(0, baseHeight - (top + height));
  return { top, height, bottom };
}

export function computeMobileInputPosition(cursorRect, viewportRect) {
  const minTop = viewportRect?.top ?? 0;
  const minLeft = viewportRect?.left ?? 0;
  const maxTop = Math.max(minTop, minTop + (viewportRect?.height ?? 0) - 1);
  const maxLeft = Math.max(minLeft, minLeft + (viewportRect?.width ?? 0) - 1);
  const rawTop = Number.isFinite(cursorRect?.top) ? cursorRect.top : minTop;
  const rawLeft = Number.isFinite(cursorRect?.left) ? cursorRect.left : minLeft;
  return {
    top: Math.min(Math.max(rawTop, minTop), maxTop),
    left: Math.min(Math.max(rawLeft, minLeft), maxLeft),
  };
}

export function keyFromBeforeInput(event) {
  const inputType = event?.inputType;
  if (inputType === "deleteContentBackward") return "Backspace";
  if (inputType === "insertLineBreak" || inputType === "insertParagraph") {
    return "Enter";
  }
  return null;
}

export function keysFromInputText(text) {
  if (!text) return [];
  const normalized = String(text).replace(/\r\n?/g, "\n");
  const keys = [];
  for (const ch of normalized) {
    keys.push(ch === "\n" ? "Enter" : ch);
  }
  return keys;
}

export function deleteWordBackward(text, index = String(text ?? "").length) {
  const value = String(text ?? "");
  const cursor = Math.min(
    Math.max(0, Number.isFinite(index) ? Math.floor(index) : value.length),
    value.length,
  );
  let start = cursor;
  while (start > 0 && isSpace(value[start - 1])) start -= 1;
  while (start > 0 && !isSpace(value[start - 1])) start -= 1;
  return {
    text: value.slice(0, start) + value.slice(cursor),
    index: start,
  };
}

// Vim-style forward word deletion within a single line (never joins lines).
// Word classes: whitespace, keyword characters, and punctuation. `dw` deletes
// to the start of the next word with `count` steps, or to end of line. `cw`
// changes to the end of the current word and leaves trailing whitespace alone;
// when the cursor starts on whitespace, `cw` behaves like `dw` (deletes the
// whitespace up to the next word or end of line).
export function deleteWordForward(
  text,
  index = 0,
  { count = 1, change = false } = {},
) {
  const value = String(text ?? "");
  const start = Math.min(
    Math.max(0, Number.isFinite(index) ? Math.floor(index) : 0),
    value.length,
  );
  const steps = Math.max(1, Number.isFinite(count) ? Math.floor(count) : 1);
  if (start >= value.length) return { text: value, index: start };

  const startClass = wordClassAt(value, start);
  let end = start;
  if (change && startClass !== WORD_CLASS_SPACE) {
    end = advanceOverWordRun(value, start, startClass);
    for (let step = 1; step < steps && end < value.length; step++) {
      let next = end;
      while (
        next < value.length &&
        wordClassAt(value, next) === WORD_CLASS_SPACE
      ) {
        next += 1;
      }
      if (next >= value.length) break;
      end = advanceOverWordRun(value, next, wordClassAt(value, next));
    }
  } else {
    for (let step = 0; step < steps && end < value.length; step++) {
      const next = nextWordStart(value, end);
      if (next <= end) break;
      end = next;
    }
  }

  if (end <= start) return { text: value, index: start };
  return {
    text: value.slice(0, start) + value.slice(end),
    index: start,
  };
}

export function nodeOffsetToColumn(lineEl, targetNode, targetOffset, lineLength) {
  let col = 0;

  function nodeLogicalLength(node) {
    if (node.nodeType === 3) return (node.nodeValue ?? "").length;
    if (node.classList?.contains("cursor")) {
      if (node.classList.contains("insert")) return 0;
      return col < lineLength ? 1 : 0;
    }
    return (node.textContent ?? "").length;
  }

  const children = lineEl.childNodes;
  if (targetNode === lineEl) {
    const limit = Math.min(Math.max(0, targetOffset), children.length);
    for (let i = 0; i < limit; i++) {
      col += nodeLogicalLength(children[i]);
    }
    return Math.min(col, lineLength);
  }

  for (const child of children) {
    if (child === targetNode) {
      if (child.nodeType === 3) {
        return Math.min(col + Math.max(0, targetOffset), lineLength);
      }
      return Math.min(
        col + (targetOffset > 0 ? nodeLogicalLength(child) : 0),
        lineLength,
      );
    }
    if (typeof child.contains === "function" && child.contains(targetNode)) {
      if (child.classList?.contains("cursor") && !child.classList.contains("insert")) {
        return Math.min(
          col + (col < lineLength ? Math.min(Math.max(0, targetOffset), 1) : 0),
          lineLength,
        );
      }
      return Math.min(col + Math.max(0, targetOffset), lineLength);
    }
    col += nodeLogicalLength(child);
  }

  return null;
}

export function relativeLineNumbers(lineCount, cursorLine) {
  const count = Math.max(0, Math.floor(lineCount));
  if (count === 0) return [];
  const current = Math.min(Math.max(0, Math.floor(cursorLine)), count - 1);
  return Array.from({ length: count }, (_, index) =>
    index === current ? current + 1 : Math.abs(index - current),
  );
}

export function formatPosition(line, col, lineCount) {
  const total = Math.max(1, Math.floor(Number(lineCount) || 0));
  const index = Math.min(Math.max(0, Math.floor(Number(line) || 0)), total - 1);
  const column = Math.max(0, Math.floor(Number(col) || 0));
  const percent = total === 1 ? 100 : Math.round((index / (total - 1)) * 100);
  return `${index + 1}:${column + 1} ${percent}%`;
}

export function truncateMiddle(text, maxChars) {
  const value = String(text ?? "");
  if (!Number.isFinite(maxChars)) return "";
  const limit = Math.floor(maxChars);
  if (limit <= 0) return "";
  if (value.length <= limit) return value;
  if (limit <= 3) return value.slice(0, limit);
  const keep = limit - 3;
  const left = Math.ceil(keep / 2);
  const right = keep - left;
  return value.slice(0, left) + "..." + (right > 0 ? value.slice(-right) : "");
}

export function filterItems(items, query) {
  const list = Array.isArray(items) ? items : [];
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return list.slice();
  return list.filter((item) => {
    const text =
      typeof item === "string"
        ? item
        : Object.values(item ?? {})
            .map(String)
            .join(" ");
    return text.toLowerCase().includes(needle);
  });
}

function normalizeLines(text) {
  return String(text ?? "").split("\n");
}

function isSpace(char) {
  return /\s/.test(char);
}

const WORD_CLASS_SPACE = 0;
const WORD_CLASS_KEYWORD = 1;
const WORD_CLASS_PUNCT = 2;
const KEYWORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function wordClassAt(text, index) {
  const char = text[index];
  if (char === undefined || isSpace(char)) return WORD_CLASS_SPACE;
  return KEYWORD_CHAR_RE.test(char) ? WORD_CLASS_KEYWORD : WORD_CLASS_PUNCT;
}

function advanceOverWordRun(text, index, wordClass) {
  let cursor = index;
  while (cursor < text.length && wordClassAt(text, cursor) === wordClass) {
    cursor += 1;
  }
  return cursor;
}

function nextWordStart(text, index) {
  if (index >= text.length) return text.length;
  let cursor = index;
  const wordClass = wordClassAt(text, cursor);
  if (wordClass !== WORD_CLASS_SPACE) {
    cursor = advanceOverWordRun(text, cursor, wordClass);
  }
  while (cursor < text.length && wordClassAt(text, cursor) === WORD_CLASS_SPACE) {
    cursor += 1;
  }
  return cursor;
}

export class Editor {
  constructor(text = "", { insertOnly = false } = {}) {
    this._lines = [""];
    this._line = 0;
    this._col = 0;
    this._insertOnly = Boolean(insertOnly);
    this._mode = this._insertOnly ? MODES.INSERT : MODES.NORMAL;
    this._undoStack = [];
    this._pending = "";
    this._count = "";
    this._lastCount = 1;
    this._searchQuery = "";
    this._lastSearch = "";
    this._searchOrigin = null;
    this._commandQuery = "";
    this._insertDirty = false;
    this._halfPageLines = 10;
    this.setContent(text);
  }

  get insertOnly() {
    return this._insertOnly;
  }

  get halfPageLines() {
    return this._halfPageLines;
  }

  setHalfPageLines(lines) {
    const value = Math.floor(Number(lines));
    this._halfPageLines = Number.isFinite(value) && value > 0 ? value : 1;
  }

  setInsertOnly(enabled) {
    this._insertOnly = Boolean(enabled);
    if (this._insertOnly && this._mode !== MODES.INSERT) {
      this._pending = "";
      this._count = "";
      this._searchQuery = "";
      this._searchOrigin = null;
      this._commandQuery = "";
      this._insertDirty = false;
      this._mode = MODES.INSERT;
    }
  }

  setCursor(line, col) {
    this._pending = "";
    this._count = "";
    this._setCursor(line, col);
    this._wantedCol = this._col;
  }

  replaceTextFromInput(text, caretOffset = String(text ?? "").length) {
    const raw = String(text ?? "");
    const rawCaret = Number.isFinite(caretOffset)
      ? Math.min(Math.max(0, Math.floor(caretOffset)), raw.length)
      : raw.length;
    const normalized = raw.replace(/\r\n?/g, "\n");
    const normalizedCaret = raw.slice(0, rawCaret).replace(/\r\n?/g, "\n").length;
    const changed = normalized !== this.text;
    if (changed) {
      this._lines = normalizeLines(normalized);
      this._insertDirty = true;
    }
    const { line, col } = this._fromOffset(normalizedCaret);
    this._pending = "";
    this._count = "";
    this._setCursor(line, col);
    this._wantedCol = this._col;
    return changed;
  }

  get mode() {
    return this._mode;
  }

  get line() {
    return this._line;
  }

  get col() {
    return this._col;
  }

  get cursorOffset() {
    return this._toOffset(this._line, this._col);
  }

  get lines() {
    return this._lines.slice();
  }

  get text() {
    return this._lines.join("\n");
  }

  get searchQuery() {
    return this._searchQuery;
  }

  get commandQuery() {
    return this._commandQuery;
  }

  get lastSearch() {
    return this._lastSearch;
  }

  get lastCount() {
    return this._lastCount;
  }

  setContent(text) {
    this._lines = normalizeLines(text);
    this._line = 0;
    this._col = 0;
    this._wantedCol = 0;
    this._mode = this._insertOnly ? MODES.INSERT : MODES.NORMAL;
    this._undoStack = [];
    this._pending = "";
    this._count = "";
    this._lastCount = 1;
    this._searchQuery = "";
    this._lastSearch = "";
    this._searchOrigin = null;
    this._commandQuery = "";
    this._insertDirty = false;
  }

  handleKey(rawKey) {
    let key = rawKey;
    if (key === "Esc") key = "Escape";
    if (key === "Ctrl+c") key = "Escape";
    if (key === "Space") key = " ";
    if (key === "Ctrl+s") {
      if (this._mode === MODES.NORMAL) {
        this._pending = "";
        this._count = "";
      }
      return ACTIONS.SAVE;
    }

    // Vertical moves and `$` keep their own wanted column; other keys reset it.
    this._keepWantedCol = false;
    const action = this._dispatchKey(key);
    if (!this._keepWantedCol && action === null) this._wantedCol = this._col;
    return action;
  }

  _dispatchKey(key) {
    if (this._mode === MODES.INSERT) return this._handleInsert(key);
    if (this._mode === MODES.SEARCH) return this._handleSearch(key);
    if (this._mode === MODES.COMMAND) return this._handleCommand(key);
    return this._handleNormal(key);
  }

  _handleNormal(key) {
    if (key === "Escape") {
      this._pending = "";
      this._count = "";
      return null;
    }

    if (
      this._pending === "" &&
      ((key >= "1" && key <= "9") || (key === "0" && this._count !== ""))
    ) {
      this._count += key;
      return null;
    }

    const pending = this._pending;
    this._pending = "";

    if (pending === "g" && key === "g") {
      const count = this._consumeCount();
      this._lastCount = count;
      this._gotoLine(count);
      return null;
    }
    if (pending === "d" && key === "d") {
      const count = this._consumeCount();
      this._lastCount = count;
      this._deleteLine(count);
      return null;
    }
    if (pending === "d" && key === "w") {
      const count = this._consumeCount();
      this._lastCount = count;
      this._deleteWordForward(count);
      return null;
    }
    if (pending === "c" && key === "w") {
      const count = this._consumeCount();
      this._lastCount = count;
      this._changeWordForward(count);
      return null;
    }
    if (pending === "z" && key === "z") {
      const count = this._consumeCount();
      this._lastCount = count;
      return ACTIONS.CENTER_LINE;
    }
    if (
      pending === "g" ||
      pending === "d" ||
      pending === "c" ||
      pending === "z"
    ) {
      this._count = "";
    }

    if (key === "g" || key === "d" || key === "c" || key === "z") {
      this._pending = key;
      return null;
    }

    const hasCount = this._count !== "";
    const count = this._consumeCount();
    this._lastCount = count;

    switch (key) {
      case "h":
      case "ArrowLeft":
        this._moveHorizontal(-1, count);
        return null;
      case "l":
      case "ArrowRight":
        this._moveHorizontal(1, count);
        return null;
      case "j":
      case "ArrowDown":
        this._moveVertical(1, count);
        return null;
      case "k":
      case "ArrowUp":
        this._moveVertical(-1, count);
        return null;
      case "w":
        this._moveWordForward(count);
        return null;
      case "b":
        this._moveWordBackward(count);
        return null;
      case "e":
        this._moveWordEnd(count);
        return null;
      case "0":
        this._col = 0;
        return null;
      case "$":
        if (count > 1) this._moveVertical(count - 1);
        this._col = this._maxNormalCol(this._line);
        this._wantedCol = Infinity;
        this._keepWantedCol = true;
        return null;
      case "gg":
        this._gotoLine(count);
        return null;
      case "G":
        this._setCursor(hasCount ? count - 1 : this._lines.length - 1, 0);
        return null;
      case "i":
        this._enterInsert(this._line, this._col);
        return null;
      case "a":
        this._enterInsert(this._line, Math.min(this._col + 1, this._lineLength()));
        return null;
      case "I":
        this._enterInsert(this._line, 0);
        return null;
      case "A":
        this._enterInsert(this._line, this._lineLength());
        return null;
      case "o":
        this._openLineBelow();
        return null;
      case "O":
        this._openLineAbove();
        return null;
      case "C":
        this._changeToEndOfLine();
        return null;
      case "S":
        this._clearCurrentLine();
        return null;
      case "x":
        this._deleteChar(count);
        return null;
      case "s":
        this._substitute(count);
        return null;
      case "dd":
        this._deleteLine(count);
        return null;
      case "u":
        this._undo(count);
        return null;
      case "Ctrl+d":
        this._moveHalfPage(1, count);
        return null;
      case "Ctrl+u":
        this._moveHalfPage(-1, count);
        return null;
      case "/":
        this._enterSearch();
        return null;
      case "n":
        this._searchJump(1, count);
        return null;
      case "N":
        this._searchJump(-1, count);
        return null;
      case " ":
      case "Ctrl+p":
        return ACTIONS.OPEN_PICKER;
      case "R":
        return ACTIONS.RENAME_NOTE;
      case ":":
        this._enterCommand();
        return null;
      case "?":
        return ACTIONS.OPEN_SHORTCUTS;
      default:
        return null;
    }
  }

  _handleInsert(key) {
    if (key === "Escape") {
      if (this._insertOnly) return null;
      if (!this._insertDirty) this._undoStack.pop();
      if (this._insertDirty && this._col > 0) this._col -= 1;
      this._col = Math.min(this._col, this._maxNormalCol(this._line));
      this._mode = MODES.NORMAL;
      this._insertDirty = false;
      return null;
    }
    if (key === "Enter") {
      this._insertNewline();
      return null;
    }
    if (key === "Backspace") {
      this._backspace();
      return null;
    }
    if (key === "Ctrl+w" || key === "Ctrl+Backspace") {
      this._deleteWordBackward();
      return null;
    }
    if (key === "ArrowLeft") {
      this._moveHorizontal(-1);
      return null;
    }
    if (key === "ArrowRight") {
      this._moveHorizontal(1);
      return null;
    }
    if (key === "ArrowUp") {
      this._moveVertical(-1);
      return null;
    }
    if (key === "ArrowDown") {
      this._moveVertical(1);
      return null;
    }
    if (typeof key === "string" && key.length === 1) {
      this._insertText(key);
    }
    return null;
  }

  _handleCommand(key) {
    if (key === "Escape") {
      this._commandQuery = "";
      this._mode = MODES.NORMAL;
      return null;
    }
    if (key === "Enter") {
      const command = this._commandQuery.trim();
      this._commandQuery = "";
      this._mode = MODES.NORMAL;
      if (command === "w") return ACTIONS.SAVE;
      if (command === "delete") return ACTIONS.DELETE_NOTE;
      if (command === "help") return ACTIONS.OPEN_SHORTCUTS;
      return null;
    }
    if (key === "Backspace") {
      if (this._commandQuery.length > 0) {
        this._commandQuery = this._commandQuery.slice(0, -1);
      } else {
        this._mode = MODES.NORMAL;
      }
      return null;
    }
    if (key === "Ctrl+w" || key === "Ctrl+Backspace") {
      this._commandQuery = deleteWordBackward(this._commandQuery).text;
      return null;
    }
    if (key === "Tab") {
      this._commandQuery = completeCommand(this._commandQuery);
      return null;
    }
    if (typeof key === "string" && key.length === 1) {
      this._commandQuery += key;
    }
    return null;
  }

  _handleSearch(key) {
    if (key === "Escape") {
      if (this._searchOrigin) {
        this._line = this._searchOrigin.line;
        this._col = this._searchOrigin.col;
      }
      this._searchOrigin = null;
      this._searchQuery = "";
      this._mode = MODES.NORMAL;
      return null;
    }
    if (key === "Enter") {
      const query = this._searchQuery;
      this._searchOrigin = null;
      this._searchQuery = "";
      this._mode = MODES.NORMAL;
      if (query) {
        this._lastSearch = query;
        this._searchJump(1);
      }
      return null;
    }
    if (key === "Backspace") {
      this._searchQuery = this._searchQuery.slice(0, -1);
      return null;
    }
    if (key === "Ctrl+w" || key === "Ctrl+Backspace") {
      this._searchQuery = deleteWordBackward(this._searchQuery).text;
      return null;
    }
    if (typeof key === "string" && key.length === 1) {
      this._searchQuery += key;
    }
    return null;
  }

  _lineLength(line = this._line) {
    return this._lines[line]?.length ?? 0;
  }

  _maxNormalCol(line = this._line) {
    return Math.max(0, this._lineLength(line) - 1);
  }

  _maxColForCurrentMode(line = this._line) {
    return this._mode === MODES.INSERT ? this._lineLength(line) : this._maxNormalCol(line);
  }

  _setCursor(line, col) {
    this._line = Math.min(Math.max(0, line), this._lines.length - 1);
    this._col = Math.min(Math.max(0, col), this._maxColForCurrentMode(this._line));
  }

  _moveHorizontal(delta, count = 1) {
    const max = this._maxColForCurrentMode(this._line);
    this._col = Math.min(Math.max(0, this._col + delta * count), max);
  }

  _moveVertical(delta, count = 1) {
    const target = this._line + delta * count;
    this._line = Math.min(Math.max(0, target), this._lines.length - 1);
    this._col = Math.min(this._wantedCol, this._maxColForCurrentMode(this._line));
    this._keepWantedCol = true;
  }

  _moveHalfPage(direction, count = 1) {
    this._moveVertical(direction * this._halfPageLines, count);
  }

  _toOffset(line, col) {
    let offset = 0;
    for (let i = 0; i < line; i++) offset += this._lines[i].length + 1;
    return offset + col;
  }

  _fromOffset(offset) {
    let remaining = Math.max(0, offset);
    for (let i = 0; i < this._lines.length; i++) {
      const length = this._lines[i].length;
      if (remaining <= length) return { line: i, col: remaining };
      remaining -= length + 1;
    }
    const last = this._lines.length - 1;
    return { line: last, col: this._lines[last].length };
  }

  _setNormalOffset(offset) {
    const { line, col } = this._fromOffset(offset);
    this._setCursor(line, Math.min(col, this._maxNormalCol(line)));
  }

  _moveWordForward(count = 1) {
    const flat = this.text;
    if (!flat) return;
    for (let step = 0; step < count; step++) {
      const beforeLine = this._line;
      const beforeCol = this._col;
      let index = this._toOffset(this._line, this._col);
      if (index < flat.length && !isSpace(flat[index])) {
        while (index < flat.length && !isSpace(flat[index])) index += 1;
      }
      while (index < flat.length && isSpace(flat[index])) index += 1;
      if (index >= flat.length) index = flat.length - 1;
      this._setNormalOffset(index);
      if (this._line === beforeLine && this._col === beforeCol) break;
    }
  }

  _moveWordBackward(count = 1) {
    const flat = this.text;
    if (!flat) return;
    for (let step = 0; step < count; step++) {
      const beforeLine = this._line;
      const beforeCol = this._col;
      let index = this._toOffset(this._line, this._col);
      if (index <= 0) break;
      index -= 1;
      while (index > 0 && isSpace(flat[index])) index -= 1;
      while (index > 0 && !isSpace(flat[index - 1])) index -= 1;
      this._setNormalOffset(index);
      if (this._line === beforeLine && this._col === beforeCol) break;
    }
  }

  _moveWordEnd(count = 1) {
    const flat = this.text;
    if (!flat) return;
    for (let step = 0; step < count; step++) {
      const beforeLine = this._line;
      const beforeCol = this._col;
      let index = this._toOffset(this._line, this._col);
      if (index >= flat.length - 1) {
        this._setNormalOffset(flat.length - 1);
        break;
      }
      index += 1;
      while (index < flat.length && isSpace(flat[index])) index += 1;
      if (index >= flat.length) {
        this._setNormalOffset(flat.length - 1);
      } else {
        while (index + 1 < flat.length && !isSpace(flat[index + 1])) index += 1;
        this._setNormalOffset(index);
      }
      if (this._line === beforeLine && this._col === beforeCol) break;
    }
  }

  _snapshot() {
    this._undoStack.push({
      lines: this._lines.slice(),
      line: this._line,
      col: this._col,
    });
  }

  _enterInsertMode() {
    this._mode = MODES.INSERT;
    this._pending = "";
    this._count = "";
    this._insertDirty = false;
  }

  _enterInsert(line, col) {
    this._snapshot();
    this._line = line;
    this._col = col;
    this._enterInsertMode();
  }

  _openLineBelow() {
    this._snapshot();
    this._lines.splice(this._line + 1, 0, "");
    this._line += 1;
    this._col = 0;
    this._enterInsertMode();
    this._insertDirty = true;
  }

  _openLineAbove() {
    this._snapshot();
    this._lines.splice(this._line, 0, "");
    this._col = 0;
    this._enterInsertMode();
    this._insertDirty = true;
  }

  _changeToEndOfLine() {
    this._snapshot();
    const lineText = this._lines[this._line];
    this._lines[this._line] = lineText.slice(0, this._col);
    this._enterInsertMode();
    if (this._col < lineText.length) this._insertDirty = true;
  }

  _clearCurrentLine() {
    this._snapshot();
    const lineText = this._lines[this._line];
    this._lines[this._line] = "";
    this._col = 0;
    this._enterInsertMode();
    if (lineText.length > 0) this._insertDirty = true;
  }

  _insertText(char) {
    const lineText = this._lines[this._line];
    this._lines[this._line] =
      lineText.slice(0, this._col) + char + lineText.slice(this._col);
    this._col += char.length;
    this._insertDirty = true;
  }

  _insertNewline() {
    const lineText = this._lines[this._line];
    const before = lineText.slice(0, this._col);
    const after = lineText.slice(this._col);
    this._lines.splice(this._line, 1, before, after);
    this._line += 1;
    this._col = 0;
    this._insertDirty = true;
  }

  _backspace() {
    if (this._col > 0) {
      const lineText = this._lines[this._line];
      this._lines[this._line] =
        lineText.slice(0, this._col - 1) + lineText.slice(this._col);
      this._col -= 1;
      this._insertDirty = true;
      return;
    }
    if (this._line > 0) {
      const previous = this._lines[this._line - 1];
      const current = this._lines[this._line];
      this._lines[this._line - 1] = previous + current;
      this._lines.splice(this._line, 1);
      this._line -= 1;
      this._col = previous.length;
      this._insertDirty = true;
    }
  }

  _deleteWordBackward() {
    if (this._col === 0) {
      this._backspace();
      return;
    }
    const result = deleteWordBackward(this._lines[this._line], this._col);
    this._lines[this._line] = result.text;
    this._col = result.index;
    this._insertDirty = true;
  }

  _deleteChar(count = 1) {
    const lineText = this._lines[this._line];
    if (!lineText || this._col >= lineText.length) return;
    this._snapshot();
    const end = Math.min(lineText.length, this._col + count);
    this._lines[this._line] = lineText.slice(0, this._col) + lineText.slice(end);
    this._col = Math.min(this._col, this._maxNormalCol(this._line));
  }

  _substitute(count = 1) {
    const lineText = this._lines[this._line];
    const deleteCount = Math.max(1, Math.floor(Number(count) || 1));
    const hasChar = this._col < lineText.length;
    this._snapshot();
    if (hasChar) {
      const end = Math.min(lineText.length, this._col + deleteCount);
      this._lines[this._line] =
        lineText.slice(0, this._col) + lineText.slice(end);
    }
    this._col = Math.min(this._col, this._lines[this._line].length);
    this._enterInsertMode();
    if (hasChar) this._insertDirty = true;
  }

  _deleteWordForward(count = 1) {
    const lineText = this._lines[this._line];
    const result = deleteWordForward(lineText, this._col, { count });
    if (result.text === lineText) return;
    this._snapshot();
    this._lines[this._line] = result.text;
    this._col = Math.min(this._col, this._maxNormalCol(this._line));
  }

  _changeWordForward(count = 1) {
    const lineText = this._lines[this._line];
    const result = deleteWordForward(lineText, this._col, {
      count,
      change: true,
    });
    this._snapshot();
    this._lines[this._line] = result.text;
    this._col = Math.min(result.index, this._lines[this._line].length);
    const changed = result.text !== lineText;
    this._enterInsertMode();
    if (changed) this._insertDirty = true;
  }

  _deleteLine(count = 1) {
    const removeCount = Math.min(count, this._lines.length);
    if (removeCount <= 0) return;
    this._snapshot();
    if (removeCount >= this._lines.length) {
      this._lines = [""];
      this._line = 0;
      this._col = 0;
      return;
    }
    this._lines.splice(this._line, removeCount);
    this._line = Math.min(this._line, this._lines.length - 1);
    this._col = Math.min(this._col, this._maxNormalCol(this._line));
  }

  _undo(count = 1) {
    for (let step = 0; step < count; step++) {
      const state = this._undoStack.pop();
      if (!state) break;
      this._lines = state.lines.slice();
      this._line = Math.min(state.line, this._lines.length - 1);
      this._col = Math.min(state.col, this._maxNormalCol(this._line));
      this._mode = this._insertOnly ? MODES.INSERT : MODES.NORMAL;
      this._pending = "";
      this._count = "";
      this._insertDirty = false;
    }
  }

  _enterSearch() {
    this._searchOrigin = { line: this._line, col: this._col };
    this._searchQuery = "";
    this._pending = "";
    this._count = "";
    this._mode = MODES.SEARCH;
  }

  _enterCommand() {
    this._commandQuery = "";
    this._pending = "";
    this._count = "";
    this._mode = MODES.COMMAND;
  }

  _searchMatches(query) {
    if (!query) return [];
    const matches = [];
    for (let line = 0; line < this._lines.length; line++) {
      const lineText = this._lines[line];
      let index = lineText.indexOf(query);
      while (index !== -1) {
        matches.push({ line, col: index });
        index = lineText.indexOf(query, index + 1);
      }
    }
    return matches;
  }

  _searchJump(direction, count = 1) {
    if (!this._lastSearch) return;
    const matches = this._searchMatches(this._lastSearch);
    if (matches.length === 0) return;

    for (let step = 0; step < count; step++) {
      const beforeLine = this._line;
      const beforeCol = this._col;
      if (direction > 0) {
        const next = matches.find(
          (match) =>
            match.line > this._line ||
            (match.line === this._line && match.col > this._col),
        );
        const target = next ?? matches[0];
        this._setCursor(target.line, target.col);
      } else {
        let previous = null;
        for (const match of matches) {
          if (
            match.line < this._line ||
            (match.line === this._line && match.col < this._col)
          ) {
            previous = match;
          }
        }
        const target = previous ?? matches[matches.length - 1];
        this._setCursor(target.line, target.col);
      }
      if (this._line === beforeLine && this._col === beforeCol) break;
    }
  }

  _consumeCount() {
    if (!this._count) return 1;
    const value = Number(this._count);
    this._count = "";
    if (!Number.isFinite(value) || value < 1) return 1;
    return Math.min(Math.floor(value), 100000);
  }

  _gotoLine(count) {
    this._setCursor(count - 1, 0);
  }
}
