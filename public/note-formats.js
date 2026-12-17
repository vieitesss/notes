// Markdown lexer: marked v18.4.2 (public/vendor/marked.esm.js).
import { marked } from "./vendor/marked.esm.js";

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
  iexcl: "¡",
  cent: "¢",
  pound: "£",
  curren: "¤",
  yen: "¥",
  brvbar: "¦",
  sect: "§",
  uml: "\u00a8",
  copy: "©",
  ordf: "ª",
  laquo: "«",
  not: "¬",
  shy: "\u00ad",
  reg: "®",
  macr: "\u00af",
  deg: "°",
  plusmn: "±",
  sup2: "²",
  sup3: "³",
  acute: "\u00b4",
  micro: "µ",
  para: "¶",
  middot: "·",
  cedil: "\u00b8",
  sup1: "¹",
  ordm: "º",
  raquo: "»",
  frac14: "¼",
  frac12: "½",
  frac34: "¾",
  iquest: "¿",
  times: "×",
  divide: "÷",
  Agrave: "À",
  Aacute: "Á",
  Acirc: "Â",
  Atilde: "Ã",
  Auml: "Ä",
  Aring: "Å",
  AElig: "Æ",
  Ccedil: "Ç",
  Egrave: "È",
  Eacute: "É",
  Ecirc: "Ê",
  Euml: "Ë",
  Igrave: "Ì",
  Iacute: "Í",
  Icirc: "Î",
  Iuml: "Ï",
  ETH: "Ð",
  Ntilde: "Ñ",
  Ograve: "Ò",
  Oacute: "Ó",
  Ocirc: "Ô",
  Otilde: "Õ",
  Ouml: "Ö",
  Oslash: "Ø",
  Ugrave: "Ù",
  Uacute: "Ú",
  Ucirc: "Û",
  Uuml: "Ü",
  Yacute: "Ý",
  THORN: "Þ",
  szlig: "ß",
  agrave: "à",
  aacute: "á",
  acirc: "â",
  atilde: "ã",
  auml: "ä",
  aring: "å",
  aelig: "æ",
  ccedil: "ç",
  egrave: "è",
  eacute: "é",
  ecirc: "ê",
  euml: "ë",
  igrave: "ì",
  iacute: "í",
  icirc: "î",
  iuml: "ï",
  eth: "ð",
  ntilde: "ñ",
  ograve: "ò",
  oacute: "ó",
  ocirc: "ô",
  otilde: "õ",
  ouml: "ö",
  oslash: "ø",
  ugrave: "ù",
  uacute: "ú",
  ucirc: "û",
  uuml: "ü",
  yacute: "ý",
  thorn: "þ",
  yuml: "ÿ",
  OElig: "Œ",
  oelig: "œ",
  Scaron: "Š",
  scaron: "š",
  Yuml: "Ÿ",
  fnof: "ƒ",
  circ: "ˆ",
  tilde: "˜",
  ensp: "\u2002",
  emsp: "\u2003",
  thinsp: "\u2009",
  zwnj: "\u200c",
  zwj: "\u200d",
  lrm: "\u200e",
  rlm: "\u200f",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  sbquo: "‚",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  dagger: "†",
  Dagger: "‡",
  bull: "•",
  hellip: "…",
  permil: "‰",
  prime: "′",
  Prime: "″",
  lsaquo: "‹",
  rsaquo: "›",
  oline: "‾",
  frasl: "⁄",
  euro: "€",
  trade: "™",
  larr: "←",
  uarr: "↑",
  rarr: "→",
  darr: "↓",
  harr: "↔",
  crarr: "↵",
  lArr: "⇐",
  uArr: "⇑",
  rArr: "⇒",
  dArr: "⇓",
  hArr: "⇔",
  forall: "∀",
  part: "∂",
  exist: "∃",
  empty: "∅",
  nabla: "∇",
  isin: "∈",
  notin: "∉",
  ni: "∋",
  prod: "∏",
  sum: "∑",
  minus: "−",
  lowast: "∗",
  radic: "√",
  prop: "∝",
  infin: "∞",
  ang: "∠",
  and: "∧",
  or: "∨",
  cap: "∩",
  cup: "∪",
  int: "∫",
  there4: "∴",
  sim: "∼",
  cong: "≅",
  asymp: "≈",
  ne: "≠",
  equiv: "≡",
  le: "≤",
  ge: "≥",
  sub: "⊂",
  sup: "⊃",
  nsub: "⊄",
  sube: "⊆",
  supe: "⊇",
  oplus: "⊕",
  otimes: "⊗",
  perp: "⊥",
  sdot: "⋅",
  lceil: "⌈",
  rceil: "⌉",
  lfloor: "⌊",
  rfloor: "⌋",
  lang: "〈",
  rang: "〉",
  loz: "◊",
  spades: "♠",
  clubs: "♣",
  hearts: "♥",
  diams: "♦",
  colon: ":",
  Tab: "\t",
  NewLine: "\n",
  excl: "!",
  num: "#",
  dollar: "$",
  percnt: "%",
  lpar: "(",
  rpar: ")",
  ast: "*",
  plus: "+",
  comma: ",",
  period: ".",
  sol: "/",
  semi: ";",
  quest: "?",
  commat: "@",
  lsqb: "[",
  bsol: "\\",
  rsqb: "]",
  Hat: "^",
  lowbar: "_",
  grave: "`",
  lcub: "{",
  vert: "|",
  rcub: "}",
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
  const decomposed = text.normalize("NFD");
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
  for (const ch of decomposed) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x41 && cp <= 0x5a) {
      out += String.fromCodePoint(upperBase + (cp - 0x41));
    } else if (cp >= 0x61 && cp <= 0x7a) {
      out += String.fromCodePoint(lowerBase + (cp - 0x61));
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

function renderListItemText(item, mode, depth) {
  const parts = [];
  let gap = "\n";
  for (const token of item.tokens ?? []) {
    if (token.type === "space") {
      gap = "\n\n";
      continue;
    }
    if (token.type === "checkbox") continue;

    const rendered =
      token.type === "list"
        ? renderListText(token, mode, depth + 1)
        : renderBlockText(token, mode, depth);
    if (rendered === "") continue;
    if (parts.length > 0) parts.push(gap);
    parts.push(rendered);
    gap = "\n";
  }
  return parts.join("");
}

function renderListText(token, mode, depth) {
  const indent = "  ".repeat(depth);
  let number = Number(token.start);
  if (!Number.isFinite(number)) number = 1;
  const items = [];
  for (const item of token.items ?? []) {
    const content = renderListItemText(item, mode, depth);
    let marker;
    if (item.task) {
      marker = item.checked ? "☑ " : "☐ ";
    } else if (token.ordered) {
      marker = `${number}. `;
    } else {
      marker = mode === "whatsapp" ? "- " : "• ";
    }
    if (token.ordered) number += 1;
    const lines = content.split("\n");
    items.push(indent + marker + lines.join("\n"));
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
      return "```" + (token.lang ?? "") + "\n" + body + "```";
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

function htmlTagFor(bit) {
  if (bit === BOLD) return "strong";
  if (bit === ITALIC) return "em";
  return "del";
}

function renderHtmlNodes(nodes) {
  let out = "";
  const stack = [];

  const closeTo = (length) => {
    while (stack.length > length) {
      out += `</${htmlTagFor(stack.pop())}>`;
    }
  };

  const transition = (style) => {
    const kept = stack.filter((bit) => (style & bit) !== 0);
    const additions = [];
    for (const bit of [BOLD, ITALIC, STRIKE]) {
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
    for (let index = common; index < target.length; index += 1) {
      const bit = target[index];
      out += `<${htmlTagFor(bit)}>`;
      stack.push(bit);
    }
  };

  const renderNode = (node) => {
    switch (node.type) {
      case "text":
        transition(node.style);
        out += escapeHtml(node.text);
        break;
      case "code":
        transition(node.style);
        out += `<code>${escapeHtml(node.text)}</code>`;
        break;
      case "raw":
        transition(node.style);
        out += escapeHtml(node.text);
        break;
      case "br":
        out += "<br>";
        break;
      case "link": {
        transition(node.style);
        const saved = stack.length;
        const safe = isSafeUrl(node.href);
        if (safe) out += `<a href="${escapeHtml(node.href)}">`;
        for (const child of node.children) renderNode(child);
        closeTo(saved);
        if (safe) out += "</a>";
        break;
      }
      case "image": {
        transition(node.style);
        const saved = stack.length;
        const alt = plainText(node.altNodes);
        if (isSafeUrl(node.href)) {
          out += `<img src="${escapeHtml(node.href)}" alt="${escapeHtml(alt)}">`;
        } else {
          out += escapeHtml(alt);
        }
        closeTo(saved);
        break;
      }
    }
  };

  for (const node of nodes) renderNode(node);
  closeTo(0);
  return out;
}

function inlineHtml(tokens, baseStyle = 0) {
  return renderHtmlNodes(buildInline(tokens, baseStyle));
}

function renderListItemHtml(item) {
  const parts = [];
  for (const token of item.tokens ?? []) {
    if (token.type === "space" || token.type === "checkbox") continue;
    switch (token.type) {
      case "text":
        parts.push(
          token.tokens
            ? inlineHtml(token.tokens, 0)
            : escapeHtml(decodeEntities(token.text ?? "")),
        );
        break;
      case "paragraph":
        parts.push(`<p>${inlineHtml(childTokens(token), 0)}</p>`);
        break;
      case "list":
        parts.push(renderListHtml(token));
        break;
      default:
        parts.push(renderBlockHtml(token));
    }
  }
  let content = parts.join("");
  if (item.task) {
    const box = item.checked ? "☑ " : "☐ ";
    content = content.startsWith("<p>")
      ? `<p>${box}${content.slice(3)}`
      : box + content;
  }
  return content;
}

function renderListHtml(token) {
  const tag = token.ordered ? "ol" : "ul";
  let attributes = "";
  if (token.ordered) {
    const start = Number(token.start);
    if (Number.isFinite(start) && start !== 1) {
      attributes = ` start="${start}"`;
    }
  }
  const items = (token.items ?? [])
    .map((item) => `<li>${renderListItemHtml(item)}</li>`)
    .join("");
  return `<${tag}${attributes}>${items}</${tag}>`;
}

function renderTableHtml(token) {
  const renderCells = (cells, tag) =>
    (cells ?? [])
      .map((cell) => {
        const tokens = cell.tokens ?? [
          { type: "text", text: cell.text ?? "" },
        ];
        return `<${tag}>${inlineHtml(tokens, 0)}</${tag}>`;
      })
      .join("");
  const head = `<thead><tr>${renderCells(token.header, "th")}</tr></thead>`;
  const bodyRows = (token.rows ?? [])
    .map((row) => `<tr>${renderCells(row, "td")}</tr>`)
    .join("");
  const body = bodyRows === "" ? "" : `<tbody>${bodyRows}</tbody>`;
  return `<table>${head}${body}</table>`;
}

function renderBlockHtml(token) {
  switch (token.type) {
    case "heading": {
      const depth = Math.min(6, Math.max(1, Number(token.depth) || 1));
      const size = HEADING_SIZES[depth - 1];
      return `<h${depth} style="font-size: ${size}px">${inlineHtml(childTokens(token), 0)}</h${depth}>`;
    }
    case "paragraph":
      return `<p>${inlineHtml(childTokens(token), 0)}</p>`;
    case "text":
      return token.tokens
        ? inlineHtml(token.tokens, 0)
        : escapeHtml(decodeEntities(token.text ?? ""));
    case "code":
      return `<pre><code>${escapeHtml(token.text ?? "")}</code></pre>`;
    case "blockquote": {
      const inner = renderHtmlBlocks(token.tokens);
      return `<blockquote>${inner}</blockquote>`;
    }
    case "hr":
      return "<hr>";
    case "table":
      return renderTableHtml(token);
    case "list":
      return renderListHtml(token);
    case "html":
      return `<p>${escapeHtml(token.text ?? token.raw ?? "")}</p>`;
    case "br":
      return "<br>";
    default:
      if (token.tokens) return `<p>${inlineHtml(token.tokens, 0)}</p>`;
      return escapeHtml(decodeEntities(token.text ?? ""));
  }
}

function renderHtmlBlocks(tokens) {
  const blocks = [];
  for (const token of tokens ?? []) {
    if (token.type === "space") continue;
    const rendered = renderBlockHtml(token);
    if (rendered !== "") blocks.push(rendered);
  }
  return blocks.join("\n");
}

export function toUnicodeText(markdown) {
  if (typeof markdown !== "string" || markdown.trim() === "") return "";
  return renderBlocksText(parse(markdown), "unicode");
}

export function toWhatsAppText(markdown) {
  if (typeof markdown !== "string" || markdown.trim() === "") return "";
  return renderBlocksText(parse(markdown), "whatsapp");
}

export function toRichHtml(markdown) {
  if (typeof markdown !== "string" || markdown.trim() === "") return "";
  return renderHtmlBlocks(parse(markdown));
}
