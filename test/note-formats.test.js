import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toRichHtml,
  toUnicodeText,
  toWhatsAppText,
} from "../public/note-formats.js";

test("empty or whitespace-only input returns empty string in every form", () => {
  for (const form of [toUnicodeText, toWhatsAppText, toRichHtml]) {
    assert.equal(form(""), "");
    assert.equal(form("   \n\t\n "), "");
  }
});

test("unicode form styles bold, italic and bold-italic without splitting accents", () => {
  assert.equal(
    toUnicodeText("**Canción** de *mañana*"),
    "\u{1D5D6}\u{1D5EE}\u{1D5FB}\u{1D5F0}\u{1D5F6}\u{1D5FC}\u{0301}\u{1D5FB} de \u{1D62E}\u{1D622}\u{1D62F}\u{0303}\u{1D622}\u{1D62F}\u{1D622}",
  );
  assert.equal(
    toUnicodeText("¿Qué tal, **señor Muñoz**?"),
    "¿Qué tal, \u{1D600}\u{1D5F2}\u{1D5FB}\u{0303}\u{1D5FC}\u{1D5FF} \u{1D5E0}\u{1D602}\u{1D5FB}\u{0303}\u{1D5FC}\u{1D607}?",
  );
  assert.equal(
    toUnicodeText("***bi***"),
    "\u{1D657}\u{1D65E}",
  );
  assert.equal(
    toUnicodeText("**bold *it* end**"),
    "\u{1D5EF}\u{1D5FC}\u{1D5F9}\u{1D5F1} \u{1D65E}\u{1D669} \u{1D5F2}\u{1D5FB}\u{1D5F1}",
  );
});

test("unicode form passes bold Hangul through unchanged", () => {
  assert.equal(toUnicodeText("**한**"), "한");
});

test("unicode form styles the base of NFD input and keeps its combining marks", () => {
  assert.equal(toUnicodeText("**e\u0301**"), "\u{1D5F2}\u0301");
});

test("unicode form maps bold and italic digits according to the available alphabets", () => {
  assert.equal(
    toUnicodeText("**A1**"),
    "\u{1D5D4}\u{1D7ED}",
  );
  assert.equal(toUnicodeText("*A1*"), "\u{1D608}1");
  assert.equal(
    toUnicodeText("***A1***"),
    "\u{1D63C}\u{1D7ED}",
  );
});

test("unicode form strikes each visible grapheme and combines with bold and italic", () => {
  assert.equal(toUnicodeText("~~abc~~"), "a\u0336b\u0336c\u0336");
  assert.equal(
    toUnicodeText("**~~ab~~**"),
    "\u{1D5EE}\u0336\u{1D5EF}\u0336",
  );
  assert.equal(toUnicodeText("*~~á~~*"), "\u{1D622}\u{0301}\u0336");
  assert.equal(toUnicodeText("~~😀~~"), "😀\u0336");
  assert.equal(toUnicodeText("~~👩‍👩‍👧‍👦~~"), "👩‍👩‍👧‍👦\u0336");
});

test("unicode form makes every heading bold and emphasis inside bold-italic", () => {
  for (let level = 1; level <= 6; level += 1) {
    assert.equal(toUnicodeText(`${"#".repeat(level)} A`), "\u{1D5D4}");
  }
  assert.equal(
    toUnicodeText("# Title"),
    "\u{1D5E7}\u{1D5F6}\u{1D601}\u{1D5F9}\u{1D5F2}",
  );
  assert.equal(
    toUnicodeText("## Hello *world*"),
    "\u{1D5DB}\u{1D5F2}\u{1D5F9}\u{1D5F9}\u{1D5FC} \u{1D66C}\u{1D664}\u{1D667}\u{1D661}\u{1D659}",
  );
});

test("unicode form renders tight lists, real numbers and nested indentation", () => {
  assert.equal(toUnicodeText("- a\n- b"), "• a\n• b");
  assert.equal(toUnicodeText("3. three\n4. four"), "3. three\n4. four");
  assert.equal(
    toUnicodeText("- a\n  - b\n    - c"),
    "• a\n  • b\n    • c",
  );
  assert.equal(toUnicodeText("1. one\n   - sub"), "1. one\n  • sub");
  assert.equal(toUnicodeText("- [x] done\n- [ ] todo"), "☑ done\n☐ todo");
  assert.equal(toUnicodeText("- one\n\n- two"), "• one\n\u200b\n• two");
});

test("unicode form renders links and images while leaving URLs unstyled", () => {
  assert.equal(
    toUnicodeText("[text](https://example.com)"),
    "text (https://example.com)",
  );
  assert.equal(
    toUnicodeText("[https://example.com](https://example.com)"),
    "https://example.com",
  );
  assert.equal(
    toUnicodeText("<https://example.com>"),
    "https://example.com",
  );
  assert.equal(toUnicodeText("<me@example.com>"), "mailto:me@example.com");
  assert.equal(
    toUnicodeText("[me@example.com](mailto:me@example.com)"),
    "mailto:me@example.com",
  );
  assert.equal(
    toUnicodeText("**[click](https://x.com)**"),
    "\u{1D5F0}\u{1D5F9}\u{1D5F6}\u{1D5F0}\u{1D5F8} (https://x.com)",
  );
  assert.equal(
    toUnicodeText("~~[hi](https://x.com)~~"),
    "h\u0336i\u0336 (https://x.com)",
  );
  assert.equal(
    toUnicodeText("![alt](https://img.example/x.png)"),
    "alt (https://img.example/x.png)",
  );
});

test("unicode form keeps code unchanged and without styling", () => {
  assert.equal(toUnicodeText("`**not bold**`"), "**not bold**");
  assert.equal(toUnicodeText("**`code`**"), "code");
  assert.equal(toUnicodeText("`a < b &amp; c`"), "a < b &amp; c");
  assert.equal(
    toUnicodeText("```js\nconst x = 1;\n```"),
    "const x = 1;",
  );
  assert.equal(
    toUnicodeText("```\nline1\nline2\n```"),
    "line1\nline2",
  );
});

test("unicode form prefixes blockquotes and draws rules", () => {
  assert.equal(
    toUnicodeText("> quote\n> next"),
    "> quote\n> next",
  );
  assert.equal(
    toUnicodeText("one\n\n---\n\ntwo"),
    "one\n\u200b\n\u2014\u2014\u2014\n\u200b\ntwo",
  );
});

test("unicode form renders tables with bold headers and pipe separators", () => {
  assert.equal(
    toUnicodeText("| Name | Age |\n| --- | --- |\n| Ana | 30 |"),
    "\u{1D5E1}\u{1D5EE}\u{1D5FA}\u{1D5F2} | \u{1D5D4}\u{1D5F4}\u{1D5F2}\nAna | 30",
  );
});

test("unicode form separates blocks with one protected blank line and no trailing blank lines", () => {
  assert.equal(toUnicodeText("one\n\n\n\ntwo"), "one\n\u200b\ntwo");
  assert.equal(toUnicodeText("one\n\n"), "one");
  assert.equal(
    toUnicodeText("# Title\n\npara\n\n- a\n- b"),
    "\u{1D5E7}\u{1D5F6}\u{1D601}\u{1D5F9}\u{1D5F2}\n\u200b\npara\n\u200b\n• a\n• b",
  );
});

test("unicode form keeps blank lines from being stripped when pasted", () => {
  assert.equal(toUnicodeText("one\n\ntwo"), "one\n\u200b\ntwo");
  assert.equal(
    toUnicodeText("one\n\ntwo\n\nthree"),
    "one\n\u200b\ntwo\n\u200b\nthree",
  );
});

test("unicode form shows entities and backslash escapes literally and keeps raw HTML", () => {
  assert.equal(
    toUnicodeText("Escaped &amp; &lt; and \\*star\\*"),
    "Escaped & < and *star*",
  );
  assert.equal(
    toUnicodeText("&copy; &nbsp; &#x1F600;"),
    "© \u00a0 😀",
  );
  assert.equal(toUnicodeText("a <b>raw</b> b"), "a <b>raw</b> b");
  assert.equal(toUnicodeText("<div>raw</div>"), "<div>raw</div>");
});

test("whatsapp form uses WhatsApp markup with canonical nesting", () => {
  assert.equal(
    toWhatsAppText("**bold** *italic* ~~strike~~ ***both***"),
    "*bold* _italic_ ~strike~ *_both_*",
  );
  assert.equal(toWhatsAppText("**_both_**"), "*_both_*");
  assert.equal(
    toWhatsAppText("**bold *it* end**"),
    "*bold _it_ end*",
  );
  assert.equal(
    toWhatsAppText("*italic **bold** end*"),
    "_italic *bold* end_",
  );
});

test("whatsapp form keeps accents untouched and emits single heading markers", () => {
  assert.equal(
    toWhatsAppText("**Canción** de *mañana*"),
    "*Canción* de _mañana_",
  );
  assert.equal(
    toWhatsAppText("¿Qué tal, **señor Muñoz**?"),
    "¿Qué tal, *señor Muñoz*?",
  );
  assert.equal(toWhatsAppText("# Title"), "*Title*");
  assert.equal(toWhatsAppText("# **Hello**"), "*Hello*");
  assert.equal(toWhatsAppText("## Hello *world*"), "*Hello _world_*");
});

test("whatsapp form wraps each line of multi-line emphasis and hugs markers", () => {
  assert.equal(
    toWhatsAppText("**line1\nline2**"),
    "*line1*\n*line2*",
  );
  assert.equal(
    toWhatsAppText("~~a\nb~~"),
    "~a~\n~b~",
  );
  assert.equal(
    toWhatsAppText("**bold *it* end**"),
    "*bold _it_ end*",
  );
  assert.equal(
    toWhatsAppText("- [x] done\n- [ ] todo"),
    "☑ done\n☐ todo",
  );
});

test("whatsapp form renders code with backticks and fenced code blocks", () => {
  assert.equal(
    toWhatsAppText("use `x = 1` now"),
    "use `x = 1` now",
  );
  assert.equal(toWhatsAppText("**`code`**"), "*`code`*");
  assert.equal(
    toWhatsAppText("```js\nconst x = 1;\n```"),
    "```\nconst x = 1;\n```",
  );
  assert.equal(
    toWhatsAppText("```\nline1\nline2\n```"),
    "```\nline1\nline2\n```",
  );
});

test("whatsapp form keeps block layout for lists, quotes, rules and tables", () => {
  assert.equal(toWhatsAppText("- a\n- b"), "- a\n- b");
  assert.equal(toWhatsAppText("3. three\n4. four"), "3. three\n4. four");
  assert.equal(
    toWhatsAppText("- a\n  - b\n    - c"),
    "- a\n  - b\n    - c",
  );
  assert.equal(toWhatsAppText("- one\n\n- two"), "- one\n\n- two");
  assert.equal(toWhatsAppText("> quote\n> next"), "> quote\n> next");
  assert.equal(toWhatsAppText("one\n\n---\n\ntwo"), "one\n\n———\n\ntwo");
  assert.equal(
    toWhatsAppText("| Name | Age |\n| --- | --- |\n| Ana | 30 |"),
    "*Name* | *Age*\nAna | 30",
  );
});

test("whatsapp form keeps link, image, entity and raw HTML layout", () => {
  assert.equal(
    toWhatsAppText("[text](https://example.com)"),
    "text (https://example.com)",
  );
  assert.equal(
    toWhatsAppText("**[click](https://x.com)**"),
    "*click* (https://x.com)",
  );
  assert.equal(
    toWhatsAppText("![alt](https://img.example/x.png)"),
    "alt (https://img.example/x.png)",
  );
  assert.equal(
    toWhatsAppText("Escaped &amp; &lt; and \\*star\\*"),
    "Escaped & < and *star*",
  );
  assert.equal(toWhatsAppText("a <b>raw</b> b"), "a <b>raw</b> b");
  assert.equal(toWhatsAppText("one\n\n\n\ntwo"), "one\n\ntwo");
  assert.equal(toWhatsAppText("one\n\n"), "one");
});

test("rich HTML renders paragraphs with strong, em and del nesting", () => {
  assert.equal(
    toRichHtml("Hello **bold** and *italic* and ~~gone~~"),
    "<p>Hello <strong>bold</strong> and <em>italic</em> and <del>gone</del></p>",
  );
  assert.equal(
    toRichHtml("***both***"),
    "<p><em><strong>both</strong></em></p>",
  );
  assert.equal(
    toRichHtml("**bold *it* end**"),
    "<p><strong>bold <em>it</em> end</strong></p>",
  );
  assert.equal(
    toRichHtml("*italic **bold** end*"),
    "<p><em>italic <strong>bold</strong> end</em></p>",
  );
});

test("rich HTML keeps style tags closed before breaks", () => {
  assert.equal(
    toRichHtml("~~a~~\nb"),
    "<p><del>a</del><br>b</p>",
  );
  assert.equal(
    toRichHtml("**x**\ny"),
    "<p><strong>x</strong><br>y</p>",
  );
});

test("rich HTML renders every heading level with an inline font-size", () => {
  const expected = [
    '<h1 style="font-size: 32px">A</h1>',
    '<h2 style="font-size: 26px">A</h2>',
    '<h3 style="font-size: 22px">A</h3>',
    '<h4 style="font-size: 18px">A</h4>',
    '<h5 style="font-size: 16px">A</h5>',
    '<h6 style="font-size: 14px">A</h6>',
  ];
  for (let level = 1; level <= 6; level += 1) {
    assert.equal(toRichHtml(`${"#".repeat(level)} A`), expected[level - 1]);
  }
  assert.equal(
    toRichHtml("## Hello *world*"),
    '<h2 style="font-size: 26px">Hello <em>world</em></h2>',
  );
});

test("rich HTML renders links and images with escaped attributes and safe schemes", () => {
  assert.equal(
    toRichHtml("[text](https://example.com)"),
    '<p><a href="https://example.com">text</a></p>',
  );
  assert.equal(
    toRichHtml("<https://example.com>"),
    '<p><a href="https://example.com">https://example.com</a></p>',
  );
  assert.equal(
    toRichHtml("<me@example.com>"),
    '<p><a href="mailto:me@example.com">me@example.com</a></p>',
  );
  assert.equal(
    toRichHtml("[call](tel:+34600000000)"),
    '<p><a href="tel:+34600000000">call</a></p>',
  );
  assert.equal(
    toRichHtml("[x](https://example.com/?a=1&b=2)"),
    '<p><a href="https://example.com/?a=1&amp;b=2">x</a></p>',
  );
  assert.equal(
    toRichHtml("**[click](https://x.com)**"),
    '<p><strong><a href="https://x.com">click</a></strong></p>',
  );
  assert.equal(
    toRichHtml("![alt](https://img.example/x.png)"),
    '<p><img src="https://img.example/x.png" alt="alt"></p>',
  );
  assert.equal(
    toRichHtml('![a "b"](https://img.example/x.png?a=1&b=2)'),
    '<p><img src="https://img.example/x.png?a=1&amp;b=2" alt="a &quot;b&quot;"></p>',
  );
});

test("rich HTML renders unsafe link and image schemes as text only", () => {
  assert.equal(toRichHtml("[click](javascript:alert(1))"), "<p>click</p>");
  assert.equal(toRichHtml("[data](data:text/html,hi)"), "<p>data</p>");
  assert.equal(toRichHtml("[file](file:///etc/passwd)"), "<p>file</p>");
  assert.equal(toRichHtml("![alt](javascript:alert(1))"), "<p>alt</p>");
});

test("rich HTML renders lists with ul, ol, li, nesting and tasks", () => {
  assert.equal(
    toRichHtml("- a\n- b"),
    "<ul>\n<li>a</li>\n<li>b</li>\n</ul>",
  );
  assert.equal(
    toRichHtml("- a\n  - b\n    - c"),
    "<ul>\n<li>a<ul>\n<li>b<ul>\n<li>c</li>\n</ul>\n</li>\n</ul>\n</li>\n</ul>",
  );
  assert.equal(
    toRichHtml("1. one\n2. two"),
    "<ol>\n<li>one</li>\n<li>two</li>\n</ol>",
  );
  assert.equal(
    toRichHtml("3. three\n4. four"),
    '<ol start="3">\n<li>three</li>\n<li>four</li>\n</ol>',
  );
  assert.equal(
    toRichHtml("- [x] done\n- [ ] todo"),
    "<ul>\n<li>☑ done</li>\n<li>☐ todo</li>\n</ul>",
  );
  assert.equal(
    toRichHtml("- one\n\n- two"),
    "<ul>\n<li><p>one</p>\n</li>\n<li><p>two</p>\n</li>\n</ul>",
  );
});

test("rich HTML renders inline code, code blocks, quotes, breaks and rules", () => {
  assert.equal(
    toRichHtml("`a < b & c`"),
    "<p><code>a &lt; b &amp; c</code></p>",
  );
  assert.equal(
    toRichHtml("```js\nconst x = 1;\n```"),
    '<pre><code class="language-js">const x = 1;\n</code></pre>',
  );
  assert.equal(
    toRichHtml("```\nif (a < b) {}\n```"),
    "<pre><code>if (a &lt; b) {}\n</code></pre>",
  );
  assert.equal(
    toRichHtml("> quote\n> next"),
    "<blockquote>\n<p>quote<br>next</p>\n</blockquote>",
  );
  assert.equal(toRichHtml("one\ntwo"), "<p>one<br>two</p>");
  assert.equal(
    toRichHtml("one\n\n---\n\ntwo"),
    "<p>one</p>\n<hr>\n<p>two</p>",
  );
});

test("rich HTML renders tables with header and body rows", () => {
  assert.equal(
    toRichHtml("| Name | Age |\n| --- | --- |\n| Ana | 30 |"),
    "<table>\n<thead>\n<tr>\n<th>Name</th>\n<th>Age</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>Ana</td>\n<td>30</td>\n</tr>\n</tbody></table>",
  );
});

test("rich HTML escapes raw HTML and decodes entities and backslash escapes", () => {
  assert.equal(
    toRichHtml("a <b>raw</b> b"),
    "<p>a &lt;b&gt;raw&lt;/b&gt; b</p>",
  );
  assert.equal(
    toRichHtml("<script>alert(1)</script>"),
    "&lt;script&gt;alert(1)&lt;/script&gt;",
  );
  assert.equal(
    toRichHtml('<div onclick="x">raw &amp;</div>'),
    "&lt;div onclick=&quot;x&quot;&gt;raw &amp;amp;&lt;/div&gt;",
  );
  assert.equal(
    toRichHtml("Escaped &amp; &lt; and \\*star\\*"),
    "<p>Escaped &amp; &lt; and *star*</p>",
  );
  assert.equal(
    toRichHtml("# Title\n\npara"),
    '<h1 style="font-size: 32px">Title</h1>\n<p>para</p>',
  );
});

test("unicode form handles umlaut, cedilla and bold-italic accents", () => {
  assert.equal(toUnicodeText("**ü** *ç*"), "\u{1D602}\u{0308} \u{1D624}\u{0327}");
  assert.equal(toUnicodeText("***á***"), "\u{1D656}\u{0301}");
  assert.equal(toUnicodeText("~~`code`~~"), "code");
});

test("lists indent nested ordered items two spaces per level", () => {
  assert.equal(
    toUnicodeText("- a\n  1. one\n  2. two"),
    "• a\n  1. one\n  2. two",
  );
  assert.equal(
    toUnicodeText("1. one\n   1. sub"),
    "1. one\n  1. sub",
  );
});

test("text lists indent continuation lines, paragraphs and code under item text", () => {
  assert.equal(toUnicodeText("- first\n  second"), "• first\n  second");
  assert.equal(toWhatsAppText("- first\n  second"), "- first\n  second");
  assert.equal(
    toUnicodeText("- a\n  - b\n    continued"),
    "• a\n  • b\n    continued",
  );
  assert.equal(
    toUnicodeText("- first\n\n  second paragraph"),
    "• first\n\u200b\n  second paragraph",
  );
  assert.equal(
    toWhatsAppText("- first\n\n  second paragraph"),
    "- first\n\n  second paragraph",
  );
  assert.equal(
    toUnicodeText("- first\n\n  ```js\n  code()\n  ```"),
    "• first\n\u200b\n  code()",
  );
  assert.equal(
    toWhatsAppText("- first\n\n  ```js\n  code()\n  ```"),
    "- first\n\n  ```\n  code()\n  ```",
  );
});

test("named entities outside the table stay literal in text forms", () => {
  assert.equal(toUnicodeText("&doesnotexist; &mdash;"), "&doesnotexist; &mdash;");
  assert.equal(toWhatsAppText("&doesnotexist;"), "&doesnotexist;");
});

test("whatsapp form handles headings with both emphasis styles", () => {
  assert.equal(toWhatsAppText("# ***both***"), "*_both_*");
  assert.equal(
    toWhatsAppText("**see [link](https://x.com) now**"),
    "*see link* (https://x.com) *now*",
  );
});

test("rich HTML allows relative links and rejects entity-obfuscated schemes", () => {
  assert.equal(
    toRichHtml("[home](/notes)"),
    '<p><a href="/notes">home</a></p>',
  );
  assert.equal(
    toRichHtml("[x](javascript&colon;alert(1))"),
    "<p>x</p>",
  );
});
