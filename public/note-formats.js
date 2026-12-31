// Markdown lexer: marked v18.4.2 (public/vendor/marked.esm.js).
import { Marked, marked } from "./vendor/marked.esm.js";

const BOLD = 1;
const ITALIC = 2;
const STRIKE = 4;

const BOLD_UPPER = 0x1d5d4;
const BOLD_LOWER = 0x1d5ee;
const ITALIC_UPPER = 0x1d608;
const ITALIC_LOWER = 0x1d622;
const BOLD_ITALIC_UPPER = 0x1d63c;
const BOLD_ITALIC_LOWER = 0x1d656;
const BOLD_DIGIT = 0x1d7ec;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "©",
  colon: ":",
};

function decodeEntities(text) {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]*));/g,
    (match, decimal, hex, name) => {
      if (decimal !== undefined) {
        const cp = Number(decimal);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : "\ufffd";
      }
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : "\ufffd";
      }
      return Object.hasOwn(NAMED_ENTITIES, name)
        ? NAMED_ENTITIES[name]
        : match;
    },
  );
}

function parse(markdown) {
  return marked.lexer(markdown, { gfm: true, breaks: true });
}

function childTokens(token) {
  return token.tokens ?? [{ type: "text", text: token.text ?? "" }];
}

function buildInline(tokens, style) {
  const nodes = [];
  for (const token of tokens ?? []) {
    appendInlineToken(token, style, nodes);
  }
  return nodes;
}

function appendInlineToken(token, style, nodes) {
  switch (token.type) {
    case "strong":
      nodes.push(...buildInline(childTokens(token), style | BOLD));
      break;
    case "em":
      nodes.push(...buildInline(childTokens(token), style | ITALIC));
      break;
    case "del":
      nodes.push(...buildInline(childTokens(token), style | STRIKE));
      break;
    case "text":
      if (token.tokens) {
        nodes.push(...buildInline(token.tokens, style));
      } else {
        nodes.push({
          type: "text",
          text: decodeEntities(token.text ?? ""),
          style,
        });
      }
      break;
    case "escape":
      nodes.push({ type: "text", text: token.text ?? "", style });
      break;
    case "codespan":
      nodes.push({ type: "code", text: token.text ?? "", style });
      break;
    case "br":
      nodes.push({ type: "br" });
      break;
    case "html":
      nodes.push({
        type: "raw",
        text: token.text ?? token.raw ?? "",
        style,
      });
      break;
    case "link": {
      const href = decodeEntities(token.href ?? "");
      const text = token.text ?? "";
      const urlOnly =
        token.autolink === true ||
        text === token.href ||
        text === href ||
        href === `mailto:${text}`;
      nodes.push({
        type: "link",
        href,
        urlOnly,
        style,
        children: buildInline(token.tokens, style),
      });
      break;
    }
    case "image": {
      const href = decodeEntities(token.href ?? "");
      const altNodes = token.tokens
        ? buildInline(token.tokens, style)
        : [
            {
              type: "text",
              text: decodeEntities(token.text ?? ""),
              style,
            },
          ];
      nodes.push({ type: "image", href, style, altNodes });
      break;
    }
    case "checkbox":
      break;
    default:
      if (token.tokens) {
        nodes.push(...buildInline(token.tokens, style));
      } else if (token.text != null) {
        nodes.push({
          type: "text",
          text: decodeEntities(String(token.text)),
          style,
        });
      }
  }
}

function plainText(nodes) {
  let text = "";
  for (const node of nodes ?? []) {
    switch (node.type) {
      case "text":
      case "code":
      case "raw":
        text += node.text;
        break;
      case "br":
        text += "\n";
        break;
      case "link":
        text += plainText(node.children);
        break;
      case "image":
        text += plainText(node.altNodes);
        break;
    }
  }
  return text;
}

function nodesToRuns(nodes, runs) {
  for (const node of nodes) {
    switch (node.type) {
      case "text":
      case "code":
      case "raw":
        runs.push({
          kind: node.type === "code" ? "code" : "text",
          text: node.text,
          style: node.style,
          literal: node.type === "raw",
        });
        break;
      case "br":
        runs.push({ kind: "break" });
        break;
      case "link":
        if (node.urlOnly) {
          runs.push({ kind: "text", text: node.href, style: 0, url: true });
        } else {
          nodesToRuns(node.children, runs);
          runs.push({
            kind: "text",
            text: ` (${node.href})`,
            style: 0,
            url: true,
          });
        }
        break;
      case "image": {
        const alt = plainText(node.altNodes);
        nodesToRuns(node.altNodes, runs);
        runs.push({
          kind: "text",
          text: alt.length > 0 ? ` (${node.href})` : node.href,
          style: 0,
          url: true,
        });
        break;
      }
    }
  }
  return runs;
}

const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function isExtender(cp) {
  if (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  ) {
    return true;
  }
  return /\p{M}/u.test(String.fromCodePoint(cp));
}

function fallbackGraphemes(text) {
  const graphemes = [];
  let i = 0;
  while (i < text.length) {
    let end = i;
    const first = text.codePointAt(end);
    end += first > 0xffff ? 2 : 1;
    while (end < text.length) {
      const next = text.codePointAt(end);
      if (isExtender(next)) {
        end += next > 0xffff ? 2 : 1;
        continue;
      }
      if (next === 0x200d) {
        end += 1;
        if (end < text.length) {
          const after = text.codePointAt(end);
          end += after > 0xffff ? 2 : 1;
        }
        continue;
      }
      break;
    }
    graphemes.push(text.slice(i, end));
    i = end;
  }
  return graphemes;
}

function splitGraphemes(text) {
  if (!text) return [];
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
  }
  return fallbackGraphemes(text);
}

function applyStrike(text) {
  const parts = text.split(/(\r\n|\n|\r)/);
  return parts
    .map((part, index) =>
      index % 2 === 1
        ? part
        : splitGraphemes(part)
            .map((grapheme) => grapheme + "\u0336")
            .join(""),
    )
    .join("");
}

function mapMathAlphabet(text, style) {
  const bold = (style & BOLD) !== 0;
  const italic = (style & ITALIC) !== 0;
  let upperBase = BOLD_UPPER;
  let lowerBase = BOLD_LOWER;
  if (bold && italic) {
    upperBase = BOLD_ITALIC_UPPER;
    lowerBase = BOLD_ITALIC_LOWER;
  } else if (italic) {
    upperBase = ITALIC_UPPER;
    lowerBase = ITALIC_LOWER;
  }

  let out = "";
  for (const ch of text) {
    let cp = ch.codePointAt(0);
    let combining = "";
    if (cp > 0x7f) {
      const decomposed = ch.normalize("NFD");
      const base = decomposed.codePointAt(0);
      if (
        (base >= 0x41 && base <= 0x5a) ||
        (base >= 0x61 && base <= 0x7a)
      ) {
        cp = base;
        combining = decomposed.slice(String.fromCodePoint(base).length);
      }
    }
    if (cp >= 0x41 && cp <= 0x5a) {
      out += String.fromCodePoint(upperBase + (cp - 0x41)) + combining;
    } else if (cp >= 0x61 && cp <= 0x7a) {
      out += String.fromCodePoint(lowerBase + (cp - 0x61)) + combining;
    } else if (cp >= 0x30 && cp <= 0x39 && bold) {
      out += String.fromCodePoint(BOLD_DIGIT + (cp - 0x30));
    } else {
      out += ch;
    }
  }
  return out;
}

function styleUnicodeText(text, style) {
  if (!style) return text;
  const styled =
    style & (BOLD | ITALIC) ? mapMathAlphabet(text, style) : text;
  return style & STRIKE ? applyStrike(styled) : styled;
}

function renderUnicodeRuns(runs) {
  let out = "";
  for (const run of runs) {
    if (run.kind === "break") {
      out += "\n";
      continue;
    }
    if (run.kind === "code" || run.literal || run.url) {
      out += run.text;
      continue;
    }
    out += styleUnicodeText(run.text, run.style);
  }
  return out;
}

const WHATSAPP_MARKERS = [
  [BOLD, "*"],
  [ITALIC, "_"],
  [STRIKE, "~"],
];

function whatsappMarker(bit) {
  for (const [candidate, marker] of WHATSAPP_MARKERS) {
    if (candidate === bit) return marker;
  }
  return "";
}

function renderWhatsAppRuns(runs) {
  let out = "";
  let pending = "";
  const stack = [];

  const closeTo = (length) => {
    while (stack.length > length) {
      out += whatsappMarker(stack.pop());
    }
  };

  const transition = (style) => {
    const kept = stack.filter((bit) => (style & bit) !== 0);
    const additions = [];
    for (const [bit] of WHATSAPP_MARKERS) {
      if ((style & bit) !== 0 && !kept.includes(bit)) additions.push(bit);
    }
    const target = kept.concat(additions);
    let common = 0;
    while (
      common < stack.length &&
      common < target.length &&
      stack[common] === target[common]
    ) {
      common += 1;
    }
    closeTo(common);
    if (pending !== "") {
      out += pending;
      pending = "";
    }
    for (let index = common; index < target.length; index += 1) {
      const bit = target[index];
      out += whatsappMarker(bit);
      stack.push(bit);
    }
  };

  const lineBreak = () => {
    closeTo(0);
    out += pending;
    pending = "";
    out += "\n";
  };

  const appendText = (text, style) => {
    const lines = text.split(/(\r\n|\n|\r)/);
    for (let index = 0; index < lines.length; index += 1) {
      if (index % 2 === 1) {
        lineBreak();
        continue;
      }
      const parts = lines[index].match(/\s+|\S+/g) ?? [];
      for (const part of parts) {
        if (/^\s+$/.test(part)) {
          pending += part;
        } else {
          transition(style);
          out += part;
        }
      }
    }
  };

  for (const run of runs) {
    if (run.kind === "break") {
      lineBreak();
      continue;
    }
    let text = run.text;
    if (run.kind === "code") text = "`" + text + "`";
    appendText(text, run.style);
  }

  closeTo(0);
  out += pending;
  return out;
}

function inlineText(tokens, mode, baseStyle = 0) {
  const nodes = buildInline(tokens, baseStyle);
  const runs = nodesToRuns(nodes, []);
  return mode === "unicode"
    ? renderUnicodeRuns(runs)
    : renderWhatsAppRuns(runs);
}

function renderTableText(token, mode) {
  const rows = [];
  const renderCells = (cells, style) =>
    (cells ?? [])
      .map((cell) => {
        const tokens = cell.tokens ?? [
          { type: "text", text: cell.text ?? "" },
        ];
        return inlineText(tokens, mode, style);
      })
      .join(" | ");

  rows.push(renderCells(token.header, BOLD));
  for (const row of token.rows ?? []) {
    rows.push(renderCells(row, 0));
  }
  return rows.join("\n");
}

function renderListItemText(item, mode, depth, marker) {
  const indent = "  ".repeat(depth);
  const contentIndent = indent + "  ";
  const blocks = [];
  let gap = "\n";
  for (const token of item.tokens ?? []) {
    if (token.type === "space") {
      gap = "\n\n";
      continue;
    }
    if (token.type === "checkbox") continue;

    const isList = token.type === "list";
    const rendered = isList
      ? renderListText(token, mode, depth + 1)
      : renderBlockText(token, mode, depth);
    if (rendered === "") continue;
    blocks.push({
      isList,
      gap: blocks.length > 0 ? gap : "",
      lines: rendered.split("\n"),
    });
    gap = "\n";
  }

  let out = indent + marker;
  if (blocks.length === 0) return out;

  const first = blocks[0];
  const firstLine = first.lines[0] ?? "";
  if (first.isList) {
    out +=
      firstLine.startsWith(contentIndent)
        ? firstLine.slice(contentIndent.length)
        : firstLine;
    for (let index = 1; index < first.lines.length; index += 1) {
      out += "\n" + first.lines[index];
    }
  } else {
    out += firstLine;
    for (let index = 1; index < first.lines.length; index += 1) {
      const line = first.lines[index];
      out += "\n" + (line === "" ? "" : contentIndent + line);
    }
  }

  for (let blockIndex = 1; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex];
    out += block.gap;
    if (block.isList) {
      out += block.lines.join("\n");
    } else {
      out += block.lines
        .map((line) => (line === "" ? "" : contentIndent + line))
        .join("\n");
    }
  }
  return out;
}

function renderListText(token, mode, depth) {
  let number = Number(token.start);
  if (!Number.isFinite(number)) number = 1;
  const items = [];
  for (const item of token.items ?? []) {
    let marker;
    if (item.task) {
      marker = item.checked ? "☑ " : "☐ ";
    } else if (token.ordered) {
      marker = `${number}. `;
    } else {
      marker = mode === "whatsapp" ? "- " : "• ";
    }
    if (token.ordered) number += 1;
    items.push(renderListItemText(item, mode, depth, marker));
  }
  return items.join(token.loose ? "\n\n" : "\n");
}

function renderBlockText(token, mode, depth) {
  switch (token.type) {
    case "heading":
      return inlineText(childTokens(token), mode, BOLD);
    case "paragraph":
      return inlineText(childTokens(token), mode, 0);
    case "text":
      if (token.tokens) return inlineText(token.tokens, mode, 0);
      return decodeEntities(token.text ?? "");
    case "code": {
      if (mode === "unicode") return token.text ?? "";
      const text = token.text ?? "";
      const body = text.endsWith("\n") ? text : text + "\n";
      return "```\n" + body + "```";
    }
    case "blockquote": {
      const inner = renderBlocksText(token.tokens, mode);
      return inner
        .split("\n")
        .map((line) => "> " + line)
        .join("\n");
    }
    case "hr":
      return "\u2014\u2014\u2014";
    case "table":
      return renderTableText(token, mode);
    case "list":
      return renderListText(token, mode, depth);
    case "html":
      return token.text ?? token.raw ?? "";
    case "br":
      return "\n";
    default:
      if (token.tokens) return inlineText(token.tokens, mode, 0);
      return token.text != null ? decodeEntities(String(token.text)) : "";
  }
}

function renderBlocksText(tokens, mode) {
  const blocks = [];
  for (const token of tokens ?? []) {
    if (token.type === "space") continue;
    const rendered = renderBlockText(token, mode, 0);
    if (rendered !== "") blocks.push(rendered);
  }
  return blocks.join("\n\n");
}

const HEADING_SIZES = [32, 26, 22, 18, 16, 14];
const SAFE_URL_SCHEMES = new Set(["http", "https", "mailto", "tel"]);

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isSafeUrl(url) {
  const probe = String(url).trim().replace(/[\u0000-\u0020]+/g, "");
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(probe);
  if (!match) return true;
  return SAFE_URL_SCHEMES.has(match[1].toLowerCase());
}

const htmlEngine = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text ?? "");
    },
    heading({ tokens, depth }) {
      const level = Math.min(6, Math.max(1, Number(depth) || 1));
      const size = HEADING_SIZES[level - 1];
      return `<h${level} style="font-size: ${size}px">${this.parser.parseInline(tokens ?? [])}</h${level}>\n`;
    },
    checkbox({ checked }) {
      return checked ? "☑ " : "☐ ";
    },
    link({ href, title, text, tokens, autolink }) {
      const label =
        autolink || !tokens
          ? escapeHtml(text ?? "")
          : this.parser.parseInline(tokens);
      const decodedHref = decodeEntities(href ?? "");
      if (!isSafeUrl(decodedHref)) return label;
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(decodedHref)}"${titleAttr}>${label}</a>`;
    },
    image({ href, title, text, tokens }) {
      const altTokens = tokens ?? [{ type: "text", text: text ?? "" }];
      const alt = plainText(buildInline(altTokens, 0));
      const decodedHref = decodeEntities(href ?? "");
      if (!isSafeUrl(decodedHref)) return escapeHtml(alt);
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<img src="${escapeHtml(decodedHref)}" alt="${escapeHtml(alt)}"${titleAttr}>`;
    },
  },
});

export function toUnicodeText(markdown) {
  if (typeof markdown !== "string" || markdown.trim() === "") return "";
  const text = renderBlocksText(parse(markdown), "unicode");
  // LinkedIn and X strip empty lines on paste; a zero-width space keeps them.
  return text.replace(/\n(?=\n)/g, "\n\u200b");
}

export function toWhatsAppText(markdown) {
  if (typeof markdown !== "string" || markdown.trim() === "") return "";
  return renderBlocksText(parse(markdown), "whatsapp");
}

export function toRichHtml(markdown) {
  if (typeof markdown !== "string" || markdown.trim() === "") return "";
  const html = htmlEngine.parse(markdown);
  return html.endsWith("\n") ? html.slice(0, -1) : html;
}
