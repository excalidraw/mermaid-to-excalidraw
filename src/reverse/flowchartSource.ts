/**
 * Where the pieces of a flowchart stand in its definition: each statement's
 * span, and in it each node reference (its id, shape and label spans) and
 * each link (its span and what it says), so a patch can change one label,
 * one arrow or one statement and leave every other character as it was.
 *
 * Only what is parsed with certainty is indexed. A statement this reader
 * doesn't understand (`@{ ... }` shapes, unusual ids) is `opaque`: its text
 * is kept, and a change that would touch it is not applied.
 */

export interface Span {
  start: number;
  end: number;
}

export interface NodeRef {
  id: string;
  idSpan: Span;
  /** The brackets with the label, `[Start]`; absent for a bare id */
  shape?: Span & { open: string; close: string };
  /** The label inside the brackets, quotes included when quoted */
  label?: Span & { text: string; quoted: boolean };
  /** Its `:::className` */
  cls?: Span;
}

/** Where a node reference ends: after its class, else its shape, else its id */
export const refEnd = (ref: NodeRef) =>
  ref.cls?.end ?? ref.shape?.end ?? ref.idSpan.end;

export interface LinkRef {
  span: Span;
  style: "solid" | "dashed" | "thick" | "invisible";
  head: boolean;
  /** The ends as written: `<`, `o` or `x` at the start, `>`, `o` or `x` at the end */
  startMark: string;
  endMark: string;
  label: string | null;
}

export type Statement =
  | {
      type: "chain";
      span: Span;
      line: number;
      /** Node groups (`A & B`), with a link between each two */
      groups: NodeRef[][];
      links: LinkRef[];
      /** The subgraph it's in */
      parent: string | null;
    }
  | {
      type: "subgraph";
      span: Span;
      line: number;
      id: string;
      title?: Span & { text: string; quoted: boolean };
      /** The span of its `end` statement */
      endSpan?: Span;
      parent: string | null;
    }
  | { type: "end"; span: Span; line: number; parent: string | null }
  | {
      type: "other";
      /** header, comment, classDef, class, style, linkStyle, click, direction */
      keyword: string;
      span: Span;
      line: number;
      /** The ids a `class`, `style` or `click` statement is about */
      ids: string[];
      parent: string | null;
    }
  | { type: "opaque"; span: Span; line: number; parent: string | null };

export interface FlowchartSource {
  text: string;
  statements: Statement[];
  /**
   * Why this reading may not be Mermaid's: a line it can't tell how
   * Mermaid reads (a comment inside a string left open, a shape or a
   * string opening again after a `}`). A patch refuses such a definition
   * rather than guess.
   */
  doubt?: string;
}

// Hyphens inside an id (`auth-api`), never a link's `--`
const ID = /[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*/y;

// Openers, longest first, and their closers
const SHAPES: [string, string][] = [
  ["(((", ")))"],
  ["((", "))"],
  ["([", "])"],
  ["[[", "]]"],
  ["[(", ")]"],
  ["{{", "}}"],
  ["[/", "/]"],
  ["[/", "\\]"],
  ["[\\", "\\]"],
  ["[\\", "/]"],
  // (an ellipse: a shape this patch doesn't rewrite)
  ["(-", "-)"],
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  [">", "]"],
];

/** The statements of a line: split at `;` outside quotes and brackets */
const splitStatements = (line: string, offset: number): Span[] => {
  const spans: Span[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      quoted = !quoted;
    } else if (!quoted && "([{".includes(c)) {
      depth++;
    } else if (!quoted && ")]}".includes(c)) {
      depth = Math.max(0, depth - 1);
    } else if (!quoted && depth === 0 && c === ";") {
      spans.push({ start: offset + start, end: offset + i });
      start = i + 1;
    }
  }
  spans.push({ start: offset + start, end: offset + line.length });
  return spans;
};

const skipSpaces = (s: string, i: number) => {
  while (i < s.length && (s[i] === " " || s[i] === "\t")) {
    i++;
  }
  return i;
};

/** A node reference at I of S, or null */
const parseNode = (
  s: string,
  i: number,
  base: number
): [NodeRef, number] | null => {
  ID.lastIndex = i;
  const m = ID.exec(s);
  if (!m) {
    return null;
  }
  const id = m[0];
  // `end` and `subgraph` are keywords, not nodes
  if (/^(end|subgraph)$/.test(id)) {
    return null;
  }
  let j = i + id.length;
  const ref: NodeRef = { id, idSpan: { start: base + i, end: base + j } };
  for (const [open, close] of SHAPES) {
    if (!s.startsWith(open, j)) {
      continue;
    }
    const inner = j + open.length;
    let labelEnd: number;
    let quoted = false;
    if (s[inner] === '"') {
      const q = s.indexOf('"', inner + 1);
      if (q < 0 || !s.startsWith(close, q + 1)) {
        continue;
      }
      labelEnd = q + 1;
      quoted = true;
    } else {
      labelEnd = s.indexOf(close, inner);
      if (labelEnd < 0) {
        continue;
      }
      // (`[/a\] --> B[/b/]`: the nearest closer of this opener ends it)
      if (
        SHAPES.some(([o, c]) => {
          if (o !== open || c === close) {
            return false;
          }
          const k = s.indexOf(c, inner);
          return k >= 0 && k < labelEnd;
        })
      ) {
        continue;
      }
    }
    const raw = s.slice(inner, labelEnd);
    ref.shape = {
      start: base + j,
      end: base + labelEnd + close.length,
      open,
      close,
    };
    ref.label = {
      start: base + inner,
      end: base + labelEnd,
      text: quoted ? raw.slice(1, -1) : raw.trim(),
      quoted,
    };
    j = labelEnd + close.length;
    break;
  }
  // `:::className`
  const cls = /^:::[A-Za-z0-9_-]+/.exec(s.slice(j));
  if (cls) {
    ref.cls = { start: base + j, end: base + j + cls[0].length };
    j += cls[0].length;
  }
  return [ref, j];
};

// A link: `-->`, `---`, `-.->`, `==>`, `~~~`, ends `<`, `o`, `x`, a label
// `|text|` after it or `-- text -->` inside it
const TEXT_LINK =
  /^(<|o|x)?(--|==|-\.)\s+([^-=.|>\s][^]*?)\s+(-{2,}|={2,}|-?\.+-)(>|o|x)?/;
const LINK = /^(<|o|x)?(-{2,}|={2,}|-\.+-|~{3,})(>|o|x)?(?:\|([^|]*)\|)?/;

const parseLink = (
  s: string,
  i: number,
  base: number
): [LinkRef, number] | null => {
  const rest = s.slice(i);
  const t = TEXT_LINK.exec(rest);
  const l = t ? null : LINK.exec(rest);
  if (!t && !l) {
    return null;
  }
  const m = (t ?? l)!;
  const body = t ? `${t[2]}${t[4]}` : l![2];
  const head = !!(t ? t[5] : l![3]);
  const style = body.startsWith("~")
    ? "invisible"
    : body.includes(".")
    ? "dashed"
    : body.startsWith("=")
    ? "thick"
    : "solid";
  const label = (t ? t[3] : l![4] ?? null)?.trim() ?? null;
  return [
    {
      span: { start: base + i, end: base + i + m[0].length },
      style,
      head,
      startMark: (t ? t[1] : l![1]) ?? "",
      endMark: (t ? t[5] : l![3]) ?? "",
      label: label ? label.replace(/^"(.*)"$/, "$1") : null,
    },
    i + m[0].length,
  ];
};

/** A chain `A[x] --> B & C -->|y| D`, or null when it isn't one we're sure of */
const parseChain = (s: string, base: number) => {
  const groups: NodeRef[][] = [];
  const links: LinkRef[] = [];
  let i = skipSpaces(s, 0);
  for (;;) {
    const group: NodeRef[] = [];
    for (;;) {
      const node = parseNode(s, i, base);
      if (!node) {
        return null;
      }
      group.push(node[0]);
      i = skipSpaces(s, node[1]);
      if (s[i] !== "&") {
        break;
      }
      // (`A&B` is one id to Mermaid: only `A & B` is two)
      if (!/\s/.test(s[i - 1] ?? "") || !/\s/.test(s[i + 1] ?? "")) {
        return null;
      }
      i = skipSpaces(s, i + 1);
    }
    groups.push(group);
    if (i >= s.length) {
      return { groups, links };
    }
    const link = parseLink(s, i, base);
    if (!link) {
      return null;
    }
    links.push(link[0]);
    i = skipSpaces(s, link[1]);
  }
};

/** The parent of what is in a subgraph this reader couldn't name */
export const UNKNOWN_SUBGRAPH = "\u0000unknown subgraph";

// (a keyword before a space, or `accTitle:`; `click[x]`, `click-a` are nodes)
// (`direction` only before a direction, `accTitle` only before `:`: a
// bare `direction` and `accTitle{x}` are nodes)
const KEYWORDS =
  /^(?:(classDef|class|style|linkStyle|click)(?=\s|$)|(direction)(?=\s+(?:TB|BT|RL|LR|TD)\b)|(accTitle)(?=\s*:(?!::))|(accDescr)(?=\s*(?::(?!::)|\{)))/;

// Accessibility text in a statement: `accTitle: x` and `accDescr: x` run
// to the end of the line, `;` included; `accDescr {` to its `}`
const ACC = /(?:^|;)\s*(?:(accTitle|accDescr)\s*:(?!::)|(accDescr)\s*\{)/;

// Mermaid reads any line holding `direction TB` as a direction statement
export const DIRECTION_LINE = /direction\s+(?:TB|BT|RL|LR|TD)/;

/** Where an inline `%%{ ... }%%` on LINE ends, or -1 */
const directiveEnd = (line: string) => {
  const close = line.indexOf("}%%");
  return close < 0 ? -1 : close + 3;
};

const quotes = (line: string) => (line.match(/"/g) ?? []).length;

/** LINE with what is in its strings blanked, an open one to the end */
const maskQuotes = (line: string) =>
  line.replace(/"[^"]*(?:"|$)/g, (m) => " ".repeat(m.length));

/**
 * Where `A@{ ... }`, read on with LINE, ends on it (after its `}`), or -1;
 * IN_STRING says whether a string is open as LINE starts, the result's as
 * it ends
 */
const braceEnds = (line: string, inString: boolean) => {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      inString = !inString;
    } else if (line[i] === "}" && !inString) {
      return { end: i + 1, inString };
    }
  }
  return { end: -1, inString };
};

/**
 * Front matter as Mermaid reads it: from a `---` line to the next `---` at
 * the same indent. FENCE is that indent while in it, else null; the result
 * is FENCE after RAW (MAY_OPEN: nothing but front matter came before)
 */
export const frontMatterStep = (
  raw: string,
  fence: string | null,
  mayOpen: boolean
) => {
  if (fence === null) {
    return mayOpen && raw.trim() === "---"
      ? raw.slice(0, raw.indexOf("-"))
      : null;
  }
  return raw.trimEnd() === `${fence}---` ? null : fence;
};

// (Mermaid drops a `%%` comment line before it reads, in a string too)
const COMMENT_LINE = /^\s*%%(?!\{)/;

/**
 * The lines of TEXT, a string left open (`A["`two\nlines`"]`) joined to the
 * lines it goes on over: a line inside it is not a statement
 */
const logicalLines = (text: string) => {
  const out: { text: string; lineNo: number }[] = [];
  let doubt: string | undefined;
  const doubtAt = (lineNo: number, why: string) => {
    doubt ??= `line ${lineNo + 1}: ${why}`;
  };
  let open: { text: string; lineNo: number } | null = null;
  // (open by `A@{` without its `}`, not by a quote)
  let brace = false;
  // (a string open inside it, `label: "two` to `lines" }`)
  let braceString = false;
  let frontMatter: string | null = null;
  let started = false;
  let directive = false;
  let accBlock = false;
  text.split("\n").forEach((line, lineNo) => {
    if (open) {
      open.text += `\n${line}`;
      if (COMMENT_LINE.test(line)) {
        // (Mermaid drops it; the statement read from the joined text
        // would not)
        doubtAt(lineNo, "a comment inside a string or shape left open");
        return;
      }
      if (brace) {
        const r = braceEnds(line, braceString);
        braceString = r.inString;
        if (r.end >= 0) {
          // (what follows its `}` may open a string or a shape again)
          const after = line.slice(r.end);
          if (/["%]|@\{|acc(?:Title|Descr)/.test(after)) {
            doubtAt(lineNo, "a string, shape or text opened after a `}`");
          }
          if (quotes(after) % 2) {
            brace = false;
          } else if (!/@\{[^}]*$/.test(maskQuotes(after))) {
            open = null;
          }
        }
      } else if (quotes(line) % 2) {
        open = null;
      }
      return;
    }
    const entry = { text: line, lineNo };
    out.push(entry);
    const fence = frontMatter;
    frontMatter = directive
      ? frontMatter
      : frontMatterStep(line, frontMatter, !started);
    if (fence !== null || frontMatter !== null) {
      return;
    }
    // (a directive's or an accessibility text's quotes open no string;
    // what follows its end on the line is read)
    let rest = line;
    if (accBlock) {
      const close = rest.indexOf("}");
      if (close < 0) {
        return;
      }
      accBlock = false;
      rest = rest.slice(close + 1);
    }
    // (Mermaid strips every directive: `%%{a}%% %%{b}%% A`)
    while (directive || rest.trim().startsWith("%%{")) {
      const end = directiveEnd(rest);
      directive = end < 0;
      if (directive) {
        return;
      }
      rest = rest.slice(end);
    }
    const t = rest.trim();
    if (!t || t.startsWith("%%")) {
      return;
    }
    started = true;
    // (an accessibility text in a string is none; `accDescr { a }` ends at
    // its `}`, its quotes literal, and what follows it is read)
    for (let acc = ACC.exec(maskQuotes(rest)); acc; ) {
      const before = rest.slice(0, acc.index);
      const close = acc[2] ? rest.indexOf("}", acc.index) : -1;
      if (close < 0) {
        accBlock = !!acc[2];
        rest = before;
        break;
      }
      rest = `${before};${rest.slice(close + 1)}`;
      acc = ACC.exec(maskQuotes(rest));
    }
    // (`A@{ label: "two` is read as an open string: it ends where the
    // string does, and Mermaid's `}` with it)
    if (quotes(rest) % 2) {
      if (/@\{/.test(maskQuotes(rest))) {
        // (whether the string ends in the shape, before its `}`, or
        // outside it)
        doubtAt(lineNo, "a string left open beside a `@{` shape");
      }
      open = entry;
      brace = false;
    } else if (/@\{[^}]*$/.test(maskQuotes(rest))) {
      open = entry;
      brace = true;
      braceString = false;
    }
  });
  const last = open as { lineNo: number } | null;
  if (last) {
    doubtAt(last.lineNo, "a string or shape never closed");
  }
  return { lines: out, doubt };
};

/** Index a flowchart definition */
export const indexFlowchart = (text: string): FlowchartSource => {
  const statements: Statement[] = [];
  const stack: Statement[] = [];
  const parent = () => {
    const top = stack[stack.length - 1];
    return top && top.type === "subgraph" ? top.id : null;
  };
  let unknown = 0;
  let offset = 0;
  let header = false;
  let frontMatter: string | null = null;
  let directive = false;
  let accBlock = false;
  let lateDoubt: string | undefined;
  const { lines, doubt } = logicalLines(text);
  lines.forEach(({ text: line, lineNo }) => {
    const lineStart = offset;
    offset += line.length + 1;
    const whole = { start: lineStart, end: lineStart + line.length };
    const fence = frontMatter;
    frontMatter = directive
      ? frontMatter
      : frontMatterStep(line, frontMatter, !header);
    if (fence !== null || frontMatter !== null) {
      statements.push({
        type: "other",
        keyword: "frontmatter",
        span: whole,
        line: lineNo,
        ids: [],
        parent: null,
      });
      return;
    }
    // Where the statements of the line start: after an `accDescr {` block
    // or a `%%{ ... }%%` directive ending on it
    let from = 0;
    if (accBlock) {
      const close = line.indexOf("}");
      accBlock = close < 0;
      const end = accBlock ? line.length : close + 1;
      statements.push({
        type: "other",
        keyword: "accDescr",
        span: { start: lineStart, end: lineStart + end },
        line: lineNo,
        ids: [],
        parent: parent(),
      });
      if (accBlock) {
        return;
      }
      from = end;
    }
    while (directive || line.slice(from).trim().startsWith("%%{")) {
      const close = directiveEnd(line.slice(from));
      directive = close < 0;
      const end = directive ? line.length : from + close;
      statements.push({
        type: "other",
        keyword: "directive",
        span: { start: lineStart + from, end: lineStart + end },
        line: lineNo,
        ids: [],
        parent: null,
      });
      if (directive) {
        return;
      }
      from = end;
    }
    const rest = line.slice(from);
    const restTrimmed = rest.trim();
    if (!restTrimmed || restTrimmed.startsWith("%%")) {
      if (restTrimmed) {
        statements.push({
          type: "other",
          keyword: "comment",
          span: from ? { start: lineStart + from, end: whole.end } : whole,
          line: lineNo,
          ids: [],
          parent: parent(),
        });
      }
      return;
    }
    if (
      header &&
      DIRECTION_LINE.test(rest.split("\n")[0]) &&
      // (an accessibility text at the start of the line is read first)
      !/^(?:accTitle|accDescr)\s*(?::(?!::)|\{)/.test(rest)
    ) {
      // (Mermaid reads the whole line as `direction`: what else is on it
      // is nothing to it, and nothing this patch touches)
      const span = {
        start: lineStart + from + (rest.length - rest.trimStart().length),
        end: whole.end - (rest.length - rest.trimEnd().length),
      };
      statements.push(
        /^direction\s+(?:TB|BT|RL|LR|TD)\s*;?\s*(?:%%.*)?$/.test(restTrimmed)
          ? {
              type: "other",
              keyword: "direction",
              span,
              line: lineNo,
              ids: [],
              parent: parent(),
            }
          : { type: "opaque", span, line: lineNo, parent: parent() }
      );
      return;
    }
    const spans = splitStatements(rest, lineStart + from);
    // (what Mermaid reads as `direction` after `accDescr { a }`)
    const opaqueAt = new Set<number>();
    for (let k = 0; k < spans.length; k++) {
      let span = spans[k];
      // (`accTitle: a; b` is one statement, to the end of the line)
      if (
        /^\s*(?:accTitle|accDescr)\s*:(?!::)/.test(
          text.slice(span.start, span.end)
        )
      ) {
        span = { start: span.start, end: whole.end };
        k = spans.length;
      } else if (/^\s*accDescr\s*\{/.test(text.slice(span.start, span.end))) {
        // (`accDescr { a } B`: its quotes literal, it ends at its `}`, and
        // what follows is read again)
        const close = text.indexOf("}", span.start);
        if (close < 0 || close >= whole.end) {
          span = { start: span.start, end: whole.end };
          k = spans.length;
        } else {
          span = { start: span.start, end: close + 1 };
          const tail = text.slice(close + 1, whole.end);
          // (Mermaid reads `end` at once after `}`, before a direction)
          const tailDirection = DIRECTION_LINE.test(tail.split("\n")[0]);
          if (tailDirection && /^end\b/.test(tail)) {
            // (Mermaid reads `end`, then the rest of the line as a
            // direction: what this index can't split the same way)
            lateDoubt ??= `line ${
              lineNo + 1
            }: a direction after \`accDescr { }end\``;
          }
          if (tailDirection && !/^end\b/.test(tail)) {
            // (Mermaid reads the rest of the line as `direction`)
            opaqueAt.add(close + 1);
            spans.splice(k + 1, spans.length, {
              start: close + 1,
              end: whole.end,
            });
          } else {
            spans.splice(
              k + 1,
              spans.length,
              ...splitStatements(tail, close + 1)
            );
          }
        }
      }
      const raw = text.slice(span.start, span.end);
      const lead = raw.length - raw.trimStart().length;
      const s = raw.trim();
      if (!s) {
        continue;
      }
      const at = {
        start: span.start + lead,
        end: span.start + lead + s.length,
      };
      const base = at.start;
      if (opaqueAt.has(span.start)) {
        statements.push({
          type: "opaque",
          span: at,
          line: lineNo,
          parent: parent(),
        });
        continue;
      }
      if (!header) {
        header = true;
        statements.push({
          type: "other",
          keyword: "header",
          span: at,
          line: lineNo,
          ids: [],
          parent: null,
        });
        continue;
      }
      const sub = /^subgraph\s+([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)\s*(.*)$/.exec(
        s
      );
      if (sub) {
        const rest = sub[2];
        const statement: Statement = {
          type: "subgraph",
          span: at,
          line: lineNo,
          id: sub[1],
          parent: parent(),
        };
        const titleAt = s.length - rest.length;
        const t = /^\[(.*)\]$/.exec(rest);
        if (t) {
          const quoted = /^".*"$/.test(t[1]);
          statement.title = {
            start: base + titleAt + 1,
            end: base + titleAt + 1 + t[1].length,
            text: quoted ? t[1].slice(1, -1) : t[1].trim(),
            quoted,
          };
        } else if (rest) {
          // (`subgraph Auth Tier`: Mermaid names it, not `Auth`)
          statements.push({
            type: "opaque",
            span: at,
            line: lineNo,
            parent: parent(),
          });
          stack.push({
            ...statement,
            id: `${UNKNOWN_SUBGRAPH} ${++unknown}`,
          });
          continue;
        }
        statements.push(statement);
        stack.push(statement);
        continue;
      }
      if (/^subgraph\b/.test(s)) {
        // A subgraph this reader doesn't name (`subgraph "A title"`): its
        // `end` must still close it, and what is in it has no known parent
        statements.push({
          type: "opaque",
          span: at,
          line: lineNo,
          parent: parent(),
        });
        stack.push({
          type: "subgraph",
          span: at,
          line: lineNo,
          // one of its own: two such subgraphs are not one
          id: `${UNKNOWN_SUBGRAPH} ${++unknown}`,
          parent: parent(),
        });
        continue;
      }
      if (s === "end") {
        const open = stack.pop();
        if (open && open.type === "subgraph") {
          open.endSpan = at;
        }
        statements.push({
          type: "end",
          span: at,
          line: lineNo,
          parent: parent(),
        });
        continue;
      }
      const match = KEYWORDS.exec(s);
      if (match) {
        const keyword = [
          match[0],
          match[1] ?? match[2] ?? match[3] ?? match[4],
        ];
        // (`accDescr {` goes on to its `}`)
        accBlock = /^accDescr\s*\{/.test(s) && !s.includes("}");
        const ids =
          keyword[1] === "class"
            ? s.split(/\s+/)[1]?.split(",") ?? []
            : keyword[1] === "style" || keyword[1] === "click"
            ? [s.split(/\s+/)[1] ?? ""]
            : [];
        statements.push({
          type: "other",
          keyword: keyword[1],
          span: at,
          line: lineNo,
          ids,
          parent: parent(),
        });
        continue;
      }
      const chain = parseChain(s, base);
      statements.push(
        chain
          ? {
              type: "chain",
              span: at,
              line: lineNo,
              ...chain,
              parent: parent(),
            }
          : { type: "opaque", span: at, line: lineNo, parent: parent() }
      );
    }
  });
  const why = doubt ?? lateDoubt;
  return why ? { text, statements, doubt: why } : { text, statements };
};

/**
 * Where each node, group and edge of a flowchart reading stands in its
 * definition: a node at every statement naming it, a subgraph at its
 * `subgraph` and `end`, the k-th edge between two nodes at the k-th such
 * edge of the source.
 */
export const attachSources = (
  graph: import("./common.js").ReverseGraph,
  source: FlowchartSource
) => {
  const lines = new Map<string, number[]>();
  const add = (id: string, line: number) => {
    const list = lines.get(id) ?? [];
    if (!list.includes(line)) {
      list.push(line);
    }
    lines.set(id, list);
  };
  const lineOf = (at: number) =>
    source.text.slice(0, at).split("\n").length - 1;
  for (const s of source.statements) {
    if (s.type === "chain") {
      s.groups.flat().forEach((r) => add(r.id, s.line));
    } else if (s.type === "subgraph") {
      add(s.id, s.line);
      if (s.endSpan) {
        add(s.id, lineOf(s.endSpan.start));
      }
    } else if (s.type === "other") {
      s.ids.forEach((id) => add(id, s.line));
    }
  }
  for (const node of [...graph.nodes, ...graph.groups]) {
    const at = lines.get(node.id);
    if (at) {
      node.source = { lines: at };
    }
  }
  const edges = sourceEdges(source);
  const seen = new Map<string, number>();
  for (const edge of graph.edges) {
    const key = `${edge.from} -> ${edge.to}`;
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    const at = edges.filter((e) => e.from === edge.from && e.to === edge.to)[k];
    if (at) {
      edge.source = { lines: [at.statement.line] };
    }
  }
  return graph;
};

/** The edges of the chains, in source order, as `[from, to, statement, link index]` */
export const sourceEdges = (source: FlowchartSource) => {
  const edges: {
    from: string;
    to: string;
    statement: Extract<Statement, { type: "chain" }>;
    link: number;
  }[] = [];
  for (const statement of source.statements) {
    if (statement.type !== "chain") {
      continue;
    }
    statement.links.forEach((link, i) => {
      // Mermaid draws no arrow for an invisible link
      if (link.style === "invisible") {
        return;
      }
      for (const a of statement.groups[i]) {
        for (const b of statement.groups[i + 1]) {
          edges.push({ from: a.id, to: b.id, statement, link: i });
        }
      }
    });
  }
  return edges;
};
