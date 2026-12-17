import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS,
  Editor,
  MODES,
  filterItems,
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
