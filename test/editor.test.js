import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS,
  Editor,
  MOBILE_BREAKPOINT,
  MODES,
  computeMobileInputPosition,
  computeScrollTailHeight,
  computeScrollTopForCenter,
  computeScrollTopForCursor,
  computeVisualViewport,
  deleteWordBackward,
  deleteWordForward,
  filterItems,
  focusMobileInput,
  formatPosition,
  halfPageLinesForViewport,
  isMobileEnvironment,
  keyFromBeforeInput,
  keysFromInputText,
  nodeOffsetToColumn,
  relativeLineNumbers,
  truncateMiddle,
} from "../public/editor.js";

function press(editor, ...keys) {
  let action = null;
  for (const key of keys) action = editor.handleKey(key);
  return action;
}

test("relativeLineNumbers shows absolute number on cursor line and distance elsewhere", () => {
  assert.deepEqual(relativeLineNumbers(4, 1), [1, 2, 1, 2]);
  assert.deepEqual(relativeLineNumbers(3, 0), [1, 1, 2]);
  assert.deepEqual(relativeLineNumbers(3, 2), [2, 1, 3]);
  assert.deepEqual(relativeLineNumbers(0, 0), []);
});

test("truncateMiddle only truncates overflowing text and cuts in the middle", () => {
  assert.equal(truncateMiddle("short", 10), "short");
  assert.equal(truncateMiddle("exactly8", 8), "exactly8");
  assert.equal(truncateMiddle("abcdefghij", 7), "ab...ij");
  assert.equal(truncateMiddle("abcdefghij", 4), "a...");
  assert.equal(truncateMiddle("abcdefghij", 0), "");
});

test("truncateMiddle floors non-integer limits and rejects non-finite limits", () => {
  assert.equal(truncateMiddle("abcdefghij", 4.9), "a...");
  assert.equal(truncateMiddle("abcdefghij", NaN), "");
});

test("filterItems matches case-insensitively across strings and object fields", () => {
  const notes = ["shopping", "ideas", "work"];
  assert.deepEqual(filterItems(notes, "SHOP"), ["shopping"]);
  assert.deepEqual(filterItems(notes, "  "), notes);
  assert.deepEqual(filterItems(notes, "nope"), []);

  const shortcuts = [
    { keys: "i", description: "insert before cursor" },
    { keys: "dd", description: "delete line" },
  ];
  assert.deepEqual(filterItems(shortcuts, "delete"), [shortcuts[1]]);
  assert.deepEqual(filterItems(shortcuts, "insert"), [shortcuts[0]]);
});

test("Ctrl+d and Ctrl+u move half a page and clamp at buffer edges", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
  const editor = new Editor(lines);
  editor.setHalfPageLines(4);
  press(editor, "l", "l");
  assert.deepEqual([editor.line, editor.col], [0, 2]);

  press(editor, "Ctrl+d");
  assert.deepEqual([editor.line, editor.col], [4, 2]);
  press(editor, "Ctrl+d");
  assert.deepEqual([editor.line, editor.col], [8, 2]);
  press(editor, "Ctrl+u");
  assert.deepEqual([editor.line, editor.col], [4, 2]);

  press(editor, "Ctrl+u", "Ctrl+u");
  assert.deepEqual([editor.line, editor.col], [0, 2]);
  press(editor, "G", "Ctrl+d");
  assert.equal(editor.line, 29);
  press(editor, "gg", "Ctrl+u");
  assert.equal(editor.line, 0);

  editor.setHalfPageLines(0);
  assert.equal(editor.halfPageLines, 1);
});

test("halfPageLinesForViewport returns half the visible rows with a floor of one", () => {
  assert.equal(halfPageLinesForViewport(440, 22), 10);
  assert.equal(halfPageLinesForViewport(23, 22), 1);
  assert.equal(halfPageLinesForViewport(0, 22), 1);
  assert.equal(halfPageLinesForViewport(100, 0), 1);
  assert.equal(halfPageLinesForViewport(NaN, 22), 1);
});

test("normal mode moves with h j k l and arrow keys", () => {
  const editor = new Editor("abc\ndef\nghi");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "l");
  assert.deepEqual([editor.line, editor.col], [0, 1]);
  press(editor, "h");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "j");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "k");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "h", "k");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
});

test("normal mode moves to line start, line end, first line and last line", () => {
  const editor = new Editor("one two\nthree\nfour five");
  press(editor, "$");
  assert.deepEqual([editor.line, editor.col], [0, 6]);
  press(editor, "0");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "G");
  assert.deepEqual([editor.line, editor.col], [2, 0]);
  press(editor, "g", "g");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
});

test("normal mode word motions w b e move between words and lines", () => {
  const editor = new Editor("one two three");
  press(editor, "w");
  assert.deepEqual([editor.line, editor.col], [0, 4]);
  press(editor, "w");
  assert.deepEqual([editor.line, editor.col], [0, 8]);

  press(editor, "b");
  assert.deepEqual([editor.line, editor.col], [0, 4]);
  press(editor, "b");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "e");
  assert.deepEqual([editor.line, editor.col], [0, 2]);
  press(editor, "e");
  assert.deepEqual([editor.line, editor.col], [0, 6]);

  const multiline = new Editor("one\ntwo");
  press(multiline, "w");
  assert.deepEqual([multiline.line, multiline.col], [1, 0]);
});

test("insert mode types text, handles Enter, Backspace and returns to normal on Escape", () => {
  const editor = new Editor("abc");
  press(editor, "i");
  assert.equal(editor.mode, MODES.INSERT);
  press(editor, "X", "Y");
  assert.equal(editor.text, "XYabc");
  assert.equal(editor.col, 2);

  press(editor, "Enter");
  assert.equal(editor.text, "XY\nabc");
  assert.deepEqual([editor.line, editor.col], [1, 0]);

  press(editor, "Backspace");
  assert.equal(editor.text, "XYabc");
  assert.deepEqual([editor.line, editor.col], [0, 2]);

  press(editor, "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.col, 1);
});

test("backspace joins lines and does nothing at the start of the buffer", () => {
  const editor = new Editor("ab\ncd");
  press(editor, "G", "i");
  assert.equal(editor.mode, MODES.INSERT);
  press(editor, "Backspace");
  assert.equal(editor.text, "abcd");
  assert.deepEqual([editor.line, editor.col], [0, 2]);

  press(editor, "Escape", "0", "i", "Backspace");
  assert.equal(editor.text, "abcd");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
});

test("Ctrl+w in insert mode deletes the previous word and joins lines at column 0", () => {
  const editor = new Editor("one two   three");
  press(editor, "A", "Ctrl+w");
  assert.equal(editor.text, "one two   ");
  assert.deepEqual([editor.line, editor.col], [0, 10]);

  press(editor, "Ctrl+w");
  assert.equal(editor.text, "one ");
  assert.deepEqual([editor.line, editor.col], [0, 4]);

  press(editor, "Ctrl+w");
  assert.equal(editor.text, "");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "Escape", "u");
  assert.equal(editor.text, "one two   three");

  const multiline = new Editor("alpha\nbeta");
  press(multiline, "j", "i", "Ctrl+w");
  assert.equal(multiline.text, "alphabeta");
  assert.deepEqual([multiline.line, multiline.col], [0, 5]);

  const atStart = new Editor("hello");
  press(atStart, "i", "Ctrl+w", "Escape");
  assert.equal(atStart.text, "hello");
  assert.deepEqual([atStart.line, atStart.col], [0, 0]);

  const normalMode = new Editor("hello world");
  press(normalMode, "$", "Ctrl+w");
  assert.equal(normalMode.text, "hello world");
});

test("Ctrl+Backspace in insert mode deletes the previous word and joins lines at column 0", () => {
  const editor = new Editor("one two   three");
  press(editor, "A", "Ctrl+Backspace");
  assert.equal(editor.text, "one two   ");
  assert.deepEqual([editor.line, editor.col], [0, 10]);

  press(editor, "Ctrl+Backspace");
  assert.equal(editor.text, "one ");
  assert.deepEqual([editor.line, editor.col], [0, 4]);

  press(editor, "Ctrl+Backspace");
  assert.equal(editor.text, "");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "Escape", "u");
  assert.equal(editor.text, "one two   three");

  const multiline = new Editor("alpha\nbeta");
  press(multiline, "j", "i", "Ctrl+Backspace");
  assert.equal(multiline.text, "alphabeta");
  assert.deepEqual([multiline.line, multiline.col], [0, 5]);

  const normalMode = new Editor("hello world");
  press(normalMode, "$", "Ctrl+Backspace");
  assert.equal(normalMode.text, "hello world");
});

test("deleteWordBackward removes the word before the cursor", () => {
  assert.deepEqual(deleteWordBackward("one two   three", 15), {
    text: "one two   ",
    index: 10,
  });
  assert.deepEqual(deleteWordBackward("one two   ", 10), {
    text: "one ",
    index: 4,
  });
  assert.deepEqual(deleteWordBackward("  hi", 4), { text: "  ", index: 2 });
  assert.deepEqual(deleteWordBackward("abc def", 4), { text: "def", index: 0 });
  assert.deepEqual(deleteWordBackward("hello", 0), { text: "hello", index: 0 });
});

test("Ctrl+c escapes insert mode like Escape", () => {
  const editor = new Editor("abc");
  press(editor, "i", "X", "Ctrl+c");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.text, "Xabc");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "u");
  assert.equal(editor.text, "abc");

  const clean = new Editor("abc");
  press(clean, "x", "i", "Ctrl+c", "u");
  assert.equal(clean.text, "abc");
});

test("insert commands i a I A o O place the cursor correctly", () => {
  const insertBefore = new Editor("abc");
  press(insertBefore, "l", "i", "X");
  assert.equal(insertBefore.text, "aXbc");

  const appendAfter = new Editor("abc");
  press(appendAfter, "a", "X");
  assert.equal(appendAfter.text, "aXbc");

  const insertLineStart = new Editor("abc");
  press(insertLineStart, "l", "I", "X");
  assert.equal(insertLineStart.text, "Xabc");

  const appendLineEnd = new Editor("abc");
  press(appendLineEnd, "A", "X");
  assert.equal(appendLineEnd.text, "abcX");

  const openBelow = new Editor("one\ntwo");
  press(openBelow, "o", "m", "i", "d", "Enter", "e", "n", "d", "Escape");
  assert.equal(openBelow.text, "one\nmid\nend\ntwo");
  assert.deepEqual([openBelow.line, openBelow.col], [2, 2]);

  const openAbove = new Editor("one\ntwo");
  press(openAbove, "O", "t", "o", "p", "Escape");
  assert.equal(openAbove.text, "top\none\ntwo");
  assert.deepEqual([openAbove.line, openAbove.col], [0, 2]);
});

test("x deletes the character under the cursor", () => {
  const editor = new Editor("abc");
  press(editor, "x");
  assert.equal(editor.text, "bc");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "l", "x");
  assert.equal(editor.text, "b");

  const empty = new Editor("");
  press(empty, "x");
  assert.equal(empty.text, "");
});

test("dd deletes the current line", () => {
  const editor = new Editor("one\ntwo\nthree");
  press(editor, "j", "d", "d");
  assert.equal(editor.text, "one\nthree");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "d", "d");
  assert.equal(editor.text, "one");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  const single = new Editor("only");
  press(single, "dd");
  assert.equal(single.text, "");
});

test("u undoes character edits, line deletions and insert sessions", () => {
  const editor = new Editor("abc");
  press(editor, "x");
  assert.equal(editor.text, "bc");
  press(editor, "u");
  assert.equal(editor.text, "abc");

  press(editor, "A", "!", "?", "Escape");
  assert.equal(editor.text, "abc!?");
  press(editor, "u");
  assert.equal(editor.text, "abc");

  const deleted = new Editor("one\ntwo\nthree");
  press(deleted, "j", "dd");
  assert.equal(deleted.text, "one\nthree");
  press(deleted, "u");
  assert.equal(deleted.text, "one\ntwo\nthree");
});

test("escaping insert mode without editing does not push a no-op undo snapshot", () => {
  const editor = new Editor("abc");
  press(editor, "x");
  assert.equal(editor.text, "bc");
  press(editor, "i", "Escape", "u");
  assert.equal(editor.text, "abc");
});

test("escaping an unedited insert session at col > 0 keeps the cursor column", () => {
  const editor = new Editor("abc");
  press(editor, "l", "l");
  assert.deepEqual([editor.line, editor.col], [0, 2]);
  press(editor, "i");
  assert.equal(editor.mode, MODES.INSERT);
  press(editor, "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.deepEqual([editor.line, editor.col], [0, 2]);
});

test("search mode / Enter, n and N move between matches and wrap", () => {
  const editor = new Editor("foo bar foo\nfoo");
  press(editor, "/");
  assert.equal(editor.mode, MODES.SEARCH);
  assert.equal(editor.searchQuery, "");

  press(editor, "f", "o", "o");
  assert.equal(editor.searchQuery, "foo");
  press(editor, "Enter");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.searchQuery, "");
  assert.deepEqual([editor.line, editor.col], [0, 8]);

  press(editor, "n");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "n");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "N");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "N");
  assert.deepEqual([editor.line, editor.col], [0, 8]);
});

test("Ctrl+w in search mode deletes the previous word", () => {
  const editor = new Editor("foo bar foo");
  press(editor, "/", ..."foo bar", "Ctrl+w");
  assert.equal(editor.mode, MODES.SEARCH);
  assert.equal(editor.searchQuery, "foo ");
  press(editor, "Ctrl+w");
  assert.equal(editor.searchQuery, "");
});

test("search Escape cancels the query and restores the cursor", () => {
  const editor = new Editor("foo bar foo");
  press(editor, "l", "l", "l", "l");
  assert.deepEqual([editor.line, editor.col], [0, 4]);
  press(editor, "/", "b", "a", "Backspace", "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.searchQuery, "");
  assert.deepEqual([editor.line, editor.col], [0, 4]);
});

test("normal mode app actions are returned without mutating mode", () => {
  const editor = new Editor("abc");
  assert.equal(press(editor, " "), ACTIONS.OPEN_PICKER);
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(press(editor, "Ctrl+p"), ACTIONS.OPEN_PICKER);
  assert.equal(press(editor, "R"), ACTIONS.RENAME_NOTE);
  assert.equal(press(editor, "?"), ACTIONS.OPEN_SHORTCUTS);
  assert.equal(press(editor, "Ctrl+s"), ACTIONS.SAVE);
  assert.equal(editor.text, "abc");
});

test("colon commands run after Enter and return to normal mode", () => {
  const save = new Editor("abc");
  press(save, ":");
  assert.equal(save.mode, MODES.COMMAND);
  assert.equal(save.commandQuery, "");
  press(save, "w");
  assert.equal(save.commandQuery, "w");
  assert.equal(press(save, "Enter"), ACTIONS.SAVE);
  assert.equal(save.mode, MODES.NORMAL);
  assert.equal(save.commandQuery, "");
  assert.equal(save.text, "abc");

  const del = new Editor("abc");
  assert.equal(press(del, ":", ..."delete", "Enter"), ACTIONS.DELETE_NOTE);
  assert.equal(del.mode, MODES.NORMAL);

  const help = new Editor("abc");
  assert.equal(press(help, ":", ..."help", "Enter"), ACTIONS.OPEN_SHORTCUTS);
  assert.equal(help.mode, MODES.NORMAL);

  const unknown = new Editor("abc");
  assert.equal(press(unknown, ":", ..."nope", "Enter"), null);
  assert.equal(unknown.mode, MODES.NORMAL);
  assert.equal(unknown.text, "abc");
});

test("command mode edits the query with Backspace and cancels with Escape", () => {
  const editor = new Editor("abc");
  press(editor, ":", ..."delet", "Backspace");
  assert.equal(editor.commandQuery, "dele");
  press(editor, "Backspace", "Backspace", "Backspace", "Backspace");
  assert.equal(editor.commandQuery, "");
  press(editor, "Backspace");
  assert.equal(editor.mode, MODES.NORMAL);

  press(editor, ":", ..."delete", "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.commandQuery, "");
  assert.equal(editor.text, "abc");
});

test("Tab autocompletes colon commands in command mode", () => {
  const del = new Editor("abc");
  press(del, ":", "d", "e", "l", "Tab");
  assert.equal(del.mode, MODES.COMMAND);
  assert.equal(del.commandQuery, "delete");
  assert.equal(press(del, "Enter"), ACTIONS.DELETE_NOTE);

  const help = new Editor("abc");
  press(help, ":", "h", "Tab");
  assert.equal(help.commandQuery, "help");
  assert.equal(press(help, "Enter"), ACTIONS.OPEN_SHORTCUTS);

  const unknown = new Editor("abc");
  press(unknown, ":", "z", "Tab");
  assert.equal(unknown.commandQuery, "z");
  assert.equal(press(unknown, "Enter"), null);
  assert.equal(unknown.mode, MODES.NORMAL);
});

test("Delete key does nothing and colon is plain text in insert mode", () => {
  const editor = new Editor("abc");
  assert.equal(press(editor, "Delete"), null);
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.text, "abc");

  const insert = new Editor("ab");
  press(insert, "a", ":", "Delete");
  assert.equal(insert.mode, MODES.INSERT);
  assert.equal(insert.text, "a:b");
});

test("app action keys are plain text in insert and search modes", () => {
  const editor = new Editor("ab");
  press(editor, "a", "?", "R", " ");
  assert.equal(editor.text, "a?R b");
  assert.equal(editor.mode, MODES.INSERT);
  press(editor, "Escape");

  press(editor, "/", "?", "R", " ");
  assert.equal(editor.mode, MODES.SEARCH);
  assert.equal(editor.searchQuery, "?R ");
});

test("C truncates the line from the cursor and enters insert mode", () => {
  const editor = new Editor("one two\nthree");
  press(editor, "l", "l", "l");
  assert.deepEqual([editor.line, editor.col], [0, 3]);
  press(editor, "C");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, "one\nthree");
  assert.deepEqual([editor.line, editor.col], [0, 3]);
  press(editor, "X");
  assert.equal(editor.text, "oneX\nthree");
  press(editor, "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.deepEqual([editor.line, editor.col], [0, 3]);
  press(editor, "u");
  assert.equal(editor.text, "one two\nthree");
});

test("C on an already empty line leaves no undo snapshot", () => {
  const editor = new Editor("abc\n");
  press(editor, "G", "C");
  assert.equal(editor.mode, MODES.INSERT);
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "Escape");
  press(editor, "u");
  assert.equal(editor.text, "abc\n");
});

test("C keeps its undo snapshot and moves the cursor left when escaped immediately", () => {
  const editor = new Editor("abcdef");
  press(editor, "l", "l", "l", "C");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, "abc");
  assert.deepEqual([editor.line, editor.col], [0, 3]);
  press(editor, "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.deepEqual([editor.line, editor.col], [0, 2]);
  press(editor, "u");
  assert.equal(editor.text, "abcdef");

  const fromStart = new Editor("abc");
  press(fromStart, "C");
  assert.equal(fromStart.mode, MODES.INSERT);
  assert.equal(fromStart.text, "");
  assert.deepEqual([fromStart.line, fromStart.col], [0, 0]);
  press(fromStart, "Escape");
  assert.deepEqual([fromStart.line, fromStart.col], [0, 0]);
  press(fromStart, "u");
  assert.equal(fromStart.text, "abc");
});

test("typing after C can be undone together with the truncation", () => {
  const editor = new Editor("hello world");
  press(editor, "w", "C", ..."there", "Escape");
  assert.equal(editor.text, "hello there");
  press(editor, "u");
  assert.equal(editor.text, "hello world");
});

test("S clears the current line and enters insert mode", () => {
  const editor = new Editor("one\ntwo\nthree");
  press(editor, "j", "l");
  assert.deepEqual([editor.line, editor.col], [1, 1]);
  press(editor, "S");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, "one\n\nthree");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "T", "W", "O");
  assert.equal(editor.text, "one\nTWO\nthree");
  press(editor, "Escape");
  assert.deepEqual([editor.line, editor.col], [1, 2]);
  press(editor, "u");
  assert.equal(editor.text, "one\ntwo\nthree");
});

test("S on an already empty line leaves no undo snapshot", () => {
  const editor = new Editor("abc\n");
  press(editor, "G", "S");
  assert.equal(editor.mode, MODES.INSERT);
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "Escape", "u");
  assert.equal(editor.text, "abc\n");
});

test("S keeps its undo snapshot when escaped immediately", () => {
  const editor = new Editor("hello");
  press(editor, "S");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, "");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "u");
  assert.equal(editor.text, "hello");
});

test("C and S are plain text in insert and search modes", () => {
  const editor = new Editor("ab");
  press(editor, "a", "C", "S");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, "aCSb");
  press(editor, "Escape");

  press(editor, "/", "C", "S");
  assert.equal(editor.mode, MODES.SEARCH);
  assert.equal(editor.searchQuery, "CS");
});

test("setContent replaces the buffer and resets editor state", () => {
  const editor = new Editor("old");
  press(editor, "A", "!", "Escape");
  press(editor, "/", "o");
  editor.setContent("new\ntext");
  assert.equal(editor.text, "new\ntext");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  assert.equal(editor.searchQuery, "");
});

test("vertical moves / keep the wanted column across shorter lines", () => {
  const editor = new Editor("a".repeat(20) + "\n\nabc\n" + "b".repeat(20));
  press(editor, "G", ..."l".repeat(10), "k");
  assert.deepEqual([editor.line, editor.col], [2, 2]);
  press(editor, "k");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "k");
  assert.deepEqual([editor.line, editor.col], [0, 10]);
});

test("vertical moves / a horizontal move resets the wanted column", () => {
  const editor = new Editor("a".repeat(20) + "\nabc\n" + "b".repeat(20));
  press(editor, ..."l".repeat(10), "j", "h", "j");
  assert.deepEqual([editor.line, editor.col], [2, 1]);
});

test("vertical moves / $ sticks to the end of each line", () => {
  const editor = new Editor("abc\n\nabcdefgh");
  press(editor, "$", "j", "j");
  assert.deepEqual([editor.line, editor.col], [2, 7]);
});

test("vertical moves / arrows keep the wanted column in insert mode", () => {
  const editor = new Editor("abcdef\n\nabcdef");
  press(editor, "A", "ArrowDown", "ArrowDown");
  assert.deepEqual([editor.line, editor.col], [2, 6]);
});

test("isMobileEnvironment detects mobile signals and falls back to small-screen breakpoint", () => {
  assert.equal(isMobileEnvironment({ userAgentData: { mobile: true }, innerWidth: 1400 }), true);
  assert.equal(
    isMobileEnvironment({
      matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }),
      innerWidth: 1400,
    }),
    true,
  );
  assert.equal(
    isMobileEnvironment({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", innerWidth: 1400 }),
    true,
  );
  assert.equal(
    isMobileEnvironment({
      matchMedia: (q) => ({ matches: q === `(max-width: ${MOBILE_BREAKPOINT}px)` }),
      innerWidth: 500,
    }),
    true,
  );
  assert.equal(isMobileEnvironment({ innerWidth: MOBILE_BREAKPOINT }), true);
  assert.equal(isMobileEnvironment({ innerWidth: MOBILE_BREAKPOINT + 1 }), false);
  assert.equal(
    isMobileEnvironment({
      userAgentData: { mobile: false },
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      matchMedia: () => ({ matches: false }),
      innerWidth: 1280,
    }),
    false,
  );
});

test("insertOnly mode forces insert mode and prevents leaving it", () => {
  const editor = new Editor("hello", { insertOnly: true });
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.insertOnly, true);

  press(editor, "a", "b", "Escape");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, "abhello");
  assert.deepEqual([editor.line, editor.col], [0, 2]);

  editor.setContent("next note");
  assert.equal(editor.mode, MODES.INSERT);
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  editor.setInsertOnly(false);
  assert.equal(editor.insertOnly, false);
  press(editor, "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
});

test("setInsertOnly(true) forces insert mode from normal and search modes", () => {
  const editor = new Editor("foo bar");
  assert.equal(editor.mode, MODES.NORMAL);
  press(editor, "/", "f");
  assert.equal(editor.mode, MODES.SEARCH);

  editor.setInsertOnly(true);
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.searchQuery, "");
  press(editor, "Escape");
  assert.equal(editor.mode, MODES.INSERT);
});

test("setCursor moves cursor to exact position, clamps bounds, and updates wantedCol", () => {
  const editor = new Editor("short\nlonger line\nx", { insertOnly: true });
  editor.setCursor(1, 11);
  assert.deepEqual([editor.line, editor.col], [1, 11]);

  // Clamps out of bounds
  editor.setCursor(99, 99);
  assert.deepEqual([editor.line, editor.col], [2, 1]);
  editor.setCursor(-5, -3);
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  // Updates wantedCol for vertical movement
  editor.setCursor(1, 5);
  press(editor, "ArrowUp");
  assert.deepEqual([editor.line, editor.col], [0, 5]);

  // Normal mode clamps to lineLength - 1
  const normalEditor = new Editor("abc\ndef");
  normalEditor.setCursor(0, 3);
  assert.deepEqual([normalEditor.line, normalEditor.col], [0, 2]);
});

test("nodeOffsetToColumn maps DOM text/element offsets to logical columns", () => {
  const textNode = (value) => ({ nodeType: 3, nodeValue: value });
  const span = (classes, children = []) => ({
    nodeType: 1,
    classList: { contains: (c) => classes.includes(c) },
    childNodes: children,
    textContent: children.map((c) => c.nodeValue ?? c.textContent ?? "").join(""),
    contains(node) {
      return node === this || children.some((c) => c === node || c.contains?.(node));
    },
  });

  // Non-current line (e.g. wrapped line with single text node)
  const plainText = textNode("hello world wrapped");
  const plainLine = span(["line"], [plainText]);
  assert.equal(nodeOffsetToColumn(plainLine, plainText, 12, 19), 12);
  assert.equal(nodeOffsetToColumn(plainLine, plainLine, 1, 19), 19);

  // Current line in INSERT mode: "hel" + <span class="cursor insert"> + "lo world"
  const before = textNode("hel");
  const insertCursor = span(["cursor", "insert"]);
  const after = textNode("lo world");
  const insertLine = span(["line"], [before, insertCursor, after]);
  assert.equal(nodeOffsetToColumn(insertLine, before, 2, 11), 2);
  assert.equal(nodeOffsetToColumn(insertLine, after, 5, 11), 8);
  assert.equal(nodeOffsetToColumn(insertLine, insertLine, 3, 11), 11);

  // Current line in NORMAL mode: "he" + <span class="cursor">l</span> + "lo"
  const nBefore = textNode("he");
  const nCursorText = textNode("l");
  const nCursor = span(["cursor"], [nCursorText]);
  const nAfter = textNode("lo");
  const normalLine = span(["line"], [nBefore, nCursor, nAfter]);
  assert.equal(nodeOffsetToColumn(normalLine, nBefore, 1, 5), 1);
  assert.equal(nodeOffsetToColumn(normalLine, nCursorText, 0, 5), 2);
  assert.equal(nodeOffsetToColumn(normalLine, nAfter, 1, 5), 4);

  // Empty line in NORMAL mode: <span class="cursor"> </span>
  const emptyCursorText = textNode(" ");
  const emptyCursor = span(["cursor"], [emptyCursorText]);
  const emptyLine = span(["line"], [emptyCursor]);
  assert.equal(nodeOffsetToColumn(emptyLine, emptyCursorText, 1, 0), 0);
});

test("focusMobileInput focuses with preventScroll and blurs first if already active", () => {
  assert.equal(focusMobileInput(null, null), false);

  const calls = [];
  const input = {
    blur() {
      calls.push("blur");
    },
    focus(opts) {
      calls.push(["focus", opts]);
    },
  };

  assert.equal(focusMobileInput(input, null), true);
  assert.deepEqual(calls, [["focus", { preventScroll: true }]]);

  calls.length = 0;
  assert.equal(focusMobileInput(input, input), true);
  assert.deepEqual(calls, ["blur", ["focus", { preventScroll: true }]]);
});

test("keyFromBeforeInput maps soft-keyboard delete and newline inputTypes", () => {
  assert.equal(keyFromBeforeInput({ inputType: "deleteContentBackward" }), "Backspace");
  assert.equal(keyFromBeforeInput({ inputType: "insertLineBreak" }), "Enter");
  assert.equal(keyFromBeforeInput({ inputType: "insertParagraph" }), "Enter");
  assert.equal(keyFromBeforeInput({ inputType: "insertText" }), null);
  assert.equal(keyFromBeforeInput(null), null);
});

test("keysFromInputText converts soft-keyboard text and newlines into editor keys", () => {
  assert.deepEqual(keysFromInputText(""), []);
  assert.deepEqual(keysFromInputText("hi\nthere\r\n!"), [
    "h",
    "i",
    "Enter",
    "t",
    "h",
    "e",
    "r",
    "e",
    "Enter",
    "!",
  ]);
});

test("computeScrollTopForCursor preserves scroll when cursor is visible and scrolls minimally otherwise", () => {
  const container = { top: 40, bottom: 440 };

  // Cursor inside viewport: preserve scrollTop
  assert.equal(computeScrollTopForCursor(200, container, { top: 100, bottom: 122 }), 200);
  assert.equal(computeScrollTopForCursor(200, container, { top: 40, bottom: 440 }), 200);

  // Cursor above viewport: scroll up just enough
  assert.equal(computeScrollTopForCursor(200, container, { top: 15, bottom: 37 }), 175);
  assert.equal(computeScrollTopForCursor(10, container, { top: 0, bottom: 22 }), 0);

  // Cursor below viewport: scroll down just enough
  assert.equal(computeScrollTopForCursor(200, container, { top: 430, bottom: 452 }), 212);

  // Missing rects: preserve scrollTop
  assert.equal(computeScrollTopForCursor(123, container, null), 123);
  assert.equal(computeScrollTopForCursor(123, null, { top: 0, bottom: 20 }), 123);
});

test("formatPosition shows line, column and file percentage", () => {
  assert.equal(formatPosition(0, 0, 1), "1:1 100%");
  assert.equal(formatPosition(0, 0, 101), "1:1 0%");
  assert.equal(formatPosition(50, 4, 101), "51:5 50%");
  assert.equal(formatPosition(100, 0, 101), "101:1 100%");
  assert.equal(formatPosition(99, 0, 10), "10:1 100%");
});

test("computeMobileInputPosition tracks cursor and clamps within the visual viewport", () => {
  const viewport = { top: 0, left: 0, width: 390, height: 420 };

  // Cursor inside viewport
  assert.deepEqual(
    computeMobileInputPosition({ top: 180, left: 120 }, viewport),
    { top: 180, left: 120 },
  );

  // Cursor outside viewport gets clamped inside
  assert.deepEqual(
    computeMobileInputPosition({ top: -50, left: -10 }, viewport),
    { top: 0, left: 0 },
  );
  assert.deepEqual(
    computeMobileInputPosition({ top: 600, left: 500 }, viewport),
    { top: 419, left: 389 },
  );

  // Visual viewport with non-zero offset
  assert.deepEqual(
    computeMobileInputPosition({ top: 10, left: 50 }, { top: 30, left: 0, width: 390, height: 300 }),
    { top: 30, left: 50 },
  );

  // Missing cursor falls back to viewport origin
  assert.deepEqual(
    computeMobileInputPosition(null, { top: 20, left: 10, width: 390, height: 300 }),
    { top: 20, left: 10 },
  );
});

test("count prefix repeats vertical and horizontal motions", () => {
  const lines = Array.from({ length: 12 }, (_, i) => `line-${i} x`).join("\n");
  const editor = new Editor(lines);

  press(editor, "3", "j");
  assert.deepEqual([editor.line, editor.col], [3, 0]);
  press(editor, "2", "k");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "2", "0", "j");
  assert.deepEqual([editor.line, editor.col], [11, 0]);
  press(editor, "9", "9", "k");
  assert.deepEqual([editor.line, editor.col], [0, 0]);

  press(editor, "4", "l");
  assert.deepEqual([editor.line, editor.col], [0, 4]);
  press(editor, "9", "9", "l");
  assert.equal(editor.col, "line-0 x".length - 1);
  press(editor, "3", "h");
  assert.equal(editor.col, "line-0 x".length - 4);
  press(editor, "0");
  assert.equal(editor.col, 0);
});

test("count buffer resets after a command or Escape", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `line-${i}`).join("\n");
  const editor = new Editor(lines);

  press(editor, "3", "j");
  assert.equal(editor.line, 3);
  press(editor, "j");
  assert.equal(editor.line, 4);

  press(editor, "3", "Escape", "j");
  assert.equal(editor.line, 5);
});

test("count prefix repeats word motions", () => {
  const editor = new Editor("one two three four five six");

  press(editor, "2", "w");
  assert.equal(editor.col, 8);
  press(editor, "2", "w");
  assert.equal(editor.col, 19);
  press(editor, "2", "b");
  assert.equal(editor.col, 8);
  press(editor, "2", "e");
  assert.equal(editor.col, 17);
  press(editor, "9", "9", "w");
  assert.equal(editor.col, 26);
});

test("count prefix targets lines with gg, G and $", () => {
  const editor = new Editor("aa\nbbb\ncccc\nddddd");

  press(editor, "2", "g", "g");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "3", "G");
  assert.deepEqual([editor.line, editor.col], [2, 0]);
  press(editor, "9", "9", "G");
  assert.deepEqual([editor.line, editor.col], [3, 0]);

  press(editor, "g", "g");
  press(editor, "2", "$");
  assert.deepEqual([editor.line, editor.col], [1, 2]);
  press(editor, "1", "0", "$");
  assert.deepEqual([editor.line, editor.col], [3, 4]);
});

test("count prefix repeats half page motions", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
  const editor = new Editor(lines);
  editor.setHalfPageLines(4);

  press(editor, "2", "Ctrl+d");
  assert.equal(editor.line, 8);
  assert.equal(editor.lastCount, 2);
  press(editor, "3", "Ctrl+u");
  assert.equal(editor.line, 0);
});

test("count prefix repeats search jumps", () => {
  const editor = new Editor("foo bar foo\nfoo");
  press(editor, "/", "f", "o", "o", "Enter");
  assert.deepEqual([editor.line, editor.col], [0, 8]);

  press(editor, "2", "n");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "2", "N");
  assert.deepEqual([editor.line, editor.col], [0, 8]);
});

test("count prefix repeats x with a single undo snapshot", () => {
  const editor = new Editor("abcdef");
  press(editor, "3", "x");
  assert.equal(editor.text, "def");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "u");
  assert.equal(editor.text, "abcdef");

  press(editor, "2", "x");
  assert.equal(editor.text, "cdef");
  press(editor, "9", "9", "x");
  assert.equal(editor.text, "");
  press(editor, "u");
  assert.equal(editor.text, "cdef");
  press(editor, "u");
  assert.equal(editor.text, "abcdef");
});

test("count prefix deletes multiple lines with dd", () => {
  const editor = new Editor("a\nb\nc\nd");
  press(editor, "j");
  press(editor, "2", "d", "d");
  assert.equal(editor.text, "a\nd");
  assert.deepEqual([editor.line, editor.col], [1, 0]);
  press(editor, "u");
  assert.equal(editor.text, "a\nb\nc\nd");
  assert.deepEqual([editor.line, editor.col], [1, 0]);

  const solo = new Editor("only\nsecond");
  press(solo, "9", "9", "d", "d");
  assert.equal(solo.text, "");
  assert.deepEqual([solo.line, solo.col], [0, 0]);
  press(solo, "u");
  assert.equal(solo.text, "only\nsecond");
});

test("count prefix repeats undo", () => {
  const editor = new Editor("abc");
  press(editor, "x", "x", "x");
  assert.equal(editor.text, "");
  press(editor, "2", "u");
  assert.equal(editor.text, "bc");
  press(editor, "u");
  assert.equal(editor.text, "abc");
});

test("counts are plain text in insert and search modes", () => {
  const editor = new Editor("x");
  press(editor, "i", "3", "2", "Escape");
  assert.equal(editor.text, "32x");

  press(editor, "/", "3", "Enter");
  assert.equal(editor.lastSearch, "3");
  assert.equal(editor.mode, MODES.NORMAL);
});

test("s deletes the character under the cursor and enters insert mode", () => {
  const editor = new Editor("abc");
  press(editor, "s");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, "bc");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "X");
  assert.equal(editor.text, "Xbc");
  press(editor, "Escape");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "u");
  assert.equal(editor.text, "abc");
});

test("s handles the last character, empty lines and counts without crashing", () => {
  const last = new Editor("abc");
  press(last, "$");
  press(last, "s");
  assert.equal(last.mode, MODES.INSERT);
  assert.equal(last.text, "ab");
  assert.deepEqual([last.line, last.col], [0, 2]);
  press(last, "Z");
  assert.equal(last.text, "abZ");
  press(last, "Escape");
  assert.equal(last.mode, MODES.NORMAL);
  assert.deepEqual([last.line, last.col], [0, 2]);
  press(last, "u");
  assert.equal(last.text, "abc");

  const clamped = new Editor("abc");
  clamped.setCursor(0, 99);
  assert.equal(clamped.col, 2);
  press(clamped, "s");
  assert.equal(clamped.mode, MODES.INSERT);
  assert.equal(clamped.text, "ab");

  const empty = new Editor("");
  press(empty, "s");
  assert.equal(empty.mode, MODES.INSERT);
  assert.equal(empty.text, "");
  assert.deepEqual([empty.line, empty.col], [0, 0]);
  press(empty, "Escape");
  assert.equal(empty.mode, MODES.NORMAL);
  press(empty, "u");
  assert.equal(empty.text, "");

  const counted = new Editor("abcdef");
  press(counted, "3", "s");
  assert.equal(counted.mode, MODES.INSERT);
  assert.equal(counted.text, "def");
  assert.deepEqual([counted.line, counted.col], [0, 0]);
});

test("deleteWordForward models single-line Vim word classes for dw and cw", () => {
  assert.deepEqual(deleteWordForward("one two three", 0), {
    text: "two three",
    index: 0,
  });
  assert.deepEqual(deleteWordForward("foo bar", 4, { change: true }), {
    text: "foo ",
    index: 4,
  });
  assert.deepEqual(deleteWordForward("foo.bar", 0), {
    text: ".bar",
    index: 0,
  });
  assert.deepEqual(deleteWordForward("  foo", 0, { change: true }), {
    text: "foo",
    index: 0,
  });
  assert.deepEqual(deleteWordForward("", 0), { text: "", index: 0 });
});

test("dw deletes to the start of the next word on the same line and stays normal", () => {
  const editor = new Editor("one two three");
  press(editor, "d", "w");
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.text, "two three");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "u");
  assert.equal(editor.text, "one two three");

  const mid = new Editor("one two");
  press(mid, "l", "d", "w");
  assert.equal(mid.text, "otwo");
  assert.deepEqual([mid.line, mid.col], [0, 1]);

  const counted = new Editor("foo bar baz");
  press(counted, "2", "d", "w");
  assert.equal(counted.text, "baz");
  assert.equal(counted.mode, MODES.NORMAL);
  assert.equal(counted.lastCount, 2);
});

test("dw handles line ends, whitespace, punctuation, empty lines and clamped cursor", () => {
  const lastWord = new Editor("foo bar\nbaz qux");
  press(lastWord, "w", "d", "w");
  assert.equal(lastWord.text, "foo \nbaz qux");
  assert.equal(lastWord.mode, MODES.NORMAL);
  assert.deepEqual([lastWord.line, lastWord.col], [0, 3]);

  const trailing = new Editor("foo bar  ");
  press(trailing, "w", "d", "w");
  assert.equal(trailing.text, "foo ");
  assert.deepEqual([trailing.line, trailing.col], [0, 3]);

  const spaces = new Editor("foo   bar");
  press(spaces, "l", "l", "l", "d", "w");
  assert.equal(spaces.text, "foobar");
  assert.deepEqual([spaces.line, spaces.col], [0, 3]);

  const punct = new Editor("foo.bar baz");
  press(punct, "d", "w");
  assert.equal(punct.text, ".bar baz");
  press(punct, "d", "w");
  assert.equal(punct.text, "bar baz");

  const empty = new Editor("\nfoo");
  press(empty, "d", "w");
  assert.equal(empty.text, "\nfoo");
  assert.equal(empty.mode, MODES.NORMAL);

  const singleChar = new Editor("ab");
  press(singleChar, "$", "d", "w");
  assert.equal(singleChar.text, "a");
  assert.deepEqual([singleChar.line, singleChar.col], [0, 0]);
});

test("cw deletes to end of word, keeps trailing whitespace, and enters insert mode", () => {
  const editor = new Editor("one two");
  press(editor, "c", "w");
  assert.equal(editor.mode, MODES.INSERT);
  assert.equal(editor.text, " two");
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  press(editor, "X");
  assert.equal(editor.text, "X two");
  press(editor, "Escape", "u");
  assert.equal(editor.text, "one two");

  const lastWord = new Editor("foo bar\nbaz");
  press(lastWord, "w", "c", "w");
  assert.equal(lastWord.mode, MODES.INSERT);
  assert.equal(lastWord.text, "foo \nbaz");
  assert.deepEqual([lastWord.line, lastWord.col], [0, 4]);
  press(lastWord, "X");
  assert.equal(lastWord.text, "foo X\nbaz");
  press(lastWord, "Escape");
  assert.equal(lastWord.mode, MODES.NORMAL);
  assert.deepEqual([lastWord.line, lastWord.col], [0, 4]);
});

test("cw handles leading/interior whitespace, punctuation, counts and empty lines", () => {
  const leading = new Editor("  foo");
  press(leading, "c", "w");
  assert.equal(leading.mode, MODES.INSERT);
  assert.equal(leading.text, "foo");
  assert.deepEqual([leading.line, leading.col], [0, 0]);
  press(leading, "X");
  assert.equal(leading.text, "Xfoo");
  press(leading, "Escape");

  const spaces = new Editor("foo   bar");
  press(spaces, "l", "l", "l", "c", "w");
  assert.equal(spaces.mode, MODES.INSERT);
  assert.equal(spaces.text, "foobar");
  assert.deepEqual([spaces.line, spaces.col], [0, 3]);

  const punct = new Editor("foo.bar");
  press(punct, "c", "w");
  assert.equal(punct.mode, MODES.INSERT);
  assert.equal(punct.text, ".bar");
  assert.deepEqual([punct.line, punct.col], [0, 0]);
  press(punct, "Escape", "u");
  assert.equal(punct.text, "foo.bar");

  const counted = new Editor("foo bar baz");
  press(counted, "2", "c", "w");
  assert.equal(counted.mode, MODES.INSERT);
  assert.equal(counted.text, " baz");
  assert.deepEqual([counted.line, counted.col], [0, 0]);
  press(counted, "X");
  assert.equal(counted.text, "X baz");

  const empty = new Editor("");
  press(empty, "c", "w");
  assert.equal(empty.mode, MODES.INSERT);
  assert.equal(empty.text, "");
  press(empty, "Escape", "u");
  assert.equal(empty.text, "");
});

test("deleteWordForward counts multiple word classes for dw and cw", () => {
  assert.deepEqual(deleteWordForward("foo.bar baz", 0, { count: 2 }), {
    text: "bar baz",
    index: 0,
  });
  assert.deepEqual(
    deleteWordForward("foo.bar baz", 0, { count: 2, change: true }),
    { text: "bar baz", index: 0 },
  );
  assert.deepEqual(
    deleteWordForward("foo bar baz", 0, { count: 2, change: true }),
    { text: " baz", index: 0 },
  );
});

test("zz requests cursor centering without changing text or mode", () => {
  const editor = new Editor("one\ntwo\nthree");
  press(editor, "j");
  assert.equal(press(editor, "z"), null);
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(press(editor, "z"), ACTIONS.CENTER_LINE);
  assert.equal(editor.mode, MODES.NORMAL);
  assert.equal(editor.text, "one\ntwo\nthree");
  assert.deepEqual([editor.line, editor.col], [1, 0]);

  const cancelled = new Editor("one\ntwo");
  press(cancelled, "z", "j");
  assert.deepEqual([cancelled.line, cancelled.col], [1, 0]);
  assert.equal(cancelled.mode, MODES.NORMAL);

  const counted = new Editor("abc");
  assert.equal(press(counted, "2", "z", "z"), ACTIONS.CENTER_LINE);
  assert.equal(counted.lastCount, 2);
});

test("computeScrollTopForCenter centers the cursor rect and clamps to scroll bounds", () => {
  const container = { top: 40, bottom: 440 };
  assert.equal(
    computeScrollTopForCenter(200, container, { top: 100, bottom: 122 }),
    71,
  );
  assert.equal(
    computeScrollTopForCenter(72, container, { top: 229, bottom: 251 }),
    72,
  );
  assert.equal(
    computeScrollTopForCenter(10, container, { top: 0, bottom: 22 }),
    0,
  );
  assert.equal(
    computeScrollTopForCenter(2000, container, { top: 430, bottom: 452 }, 250),
    250,
  );
  assert.equal(computeScrollTopForCenter(123, container, null), 123);
  assert.equal(computeScrollTopForCenter(123, null, { top: 0, bottom: 20 }), 123);
});

test("computeScrollTailHeight reserves viewport height minus one line for scrolling past end", () => {
  assert.equal(computeScrollTailHeight(440, 22), 418);
  assert.equal(computeScrollTailHeight(22, 22), 0);
  assert.equal(computeScrollTailHeight(10, 22), 0);
  assert.equal(computeScrollTailHeight(0, 22), 0);
  assert.equal(computeScrollTailHeight(440, 0), 0);
  assert.equal(computeScrollTailHeight(NaN, 22), 0);
});

test("computeVisualViewport tracks offsetTop, height and layout-relative bottom offset", () => {
  // No visualViewport API: falls back to innerHeight / layoutHeight
  assert.deepEqual(computeVisualViewport(null, 800, 800), {
    top: 0,
    height: 800,
    bottom: 0,
  });

  // Keyboard open under resizes-visual (layout stays 800, visual shrinks to 480)
  assert.deepEqual(
    computeVisualViewport({ offsetTop: 0, height: 480 }, 480, 800),
    { top: 0, height: 480, bottom: 320 },
  );

  // Scrolled visual viewport with keyboard open
  assert.deepEqual(
    computeVisualViewport({ offsetTop: 40, height: 440 }, 440, 800),
    { top: 40, height: 440, bottom: 320 },
  );

  // Keyboard open under resizes-content (layout shrinks with visual viewport)
  assert.deepEqual(
    computeVisualViewport({ offsetTop: 0, height: 480 }, 480, 480),
    { top: 0, height: 480, bottom: 0 },
  );

  // Never returns negative bottom offset
  assert.deepEqual(
    computeVisualViewport({ offsetTop: 10, height: 820 }, 800, 800),
    { top: 10, height: 820, bottom: 0 },
  );
});

test("cursorOffset and replaceTextFromInput sync mobile autocomplete replacements without appending", () => {
  const editor = new Editor("", { insertOnly: true });
  assert.equal(editor.cursorOffset, 0);

  // User types "Ill" on mobile keyboard
  assert.equal(editor.replaceTextFromInput("Ill", 3), true);
  assert.equal(editor.text, "Ill");
  assert.deepEqual([editor.line, editor.col], [0, 3]);
  assert.equal(editor.cursorOffset, 3);
  assert.equal(editor.mode, MODES.INSERT);

  // Keyboard replaces "Ill" with suggestion "I'll" (must replace, not append "IllI'll")
  assert.equal(editor.replaceTextFromInput("I'll", 4), true);
  assert.equal(editor.text, "I'll");
  assert.deepEqual([editor.line, editor.col], [0, 4]);
  assert.equal(editor.cursorOffset, 4);

  // Re-syncing identical text moves cursor without reporting a text change
  assert.equal(editor.replaceTextFromInput("I'll", 2), false);
  assert.deepEqual([editor.line, editor.col], [0, 2]);
  assert.equal(editor.cursorOffset, 2);

  // Multi-line text with CRLF normalization preserves logical caret offset
  assert.equal(editor.replaceTextFromInput("I'll\r\nbe back", 9), true);
  assert.equal(editor.text, "I'll\nbe back");
  assert.deepEqual([editor.line, editor.col], [1, 3]);
  assert.equal(editor.cursorOffset, 8);

  // Out-of-bounds caret offsets clamp cleanly
  assert.equal(editor.replaceTextFromInput("hi", -5), true);
  assert.deepEqual([editor.line, editor.col], [0, 0]);
  assert.equal(editor.replaceTextFromInput("hi", 999), false);
  assert.deepEqual([editor.line, editor.col], [0, 2]);
});
