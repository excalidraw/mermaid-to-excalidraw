/**
 * The way back that keeps the source: `patchMermaid(definition, before,
 * after)` applies what changed between two readings of a scene to the
 * definition the scene was made from, one statement at a time, so comments,
 * `classDef`, `style`, `click`, ordering and formatting stay as they were.
 *
 * Flowcharts only, so far. Each change is applied or listed as not applied,
 * with the reason; a change is never dropped silently:
 *
 * - `unchanged`: nothing changed, `mermaid` is the definition byte for byte
 * - `applied`: every change applied
 * - `partial`: some applied, `unapplied` says which weren't and why
 * - `unsupported`: changes, none applied (or a diagram type without patching)
 *
 * A patch is checked against the scene by reading the patched Mermaid again
 * (`verifyPatch`); a caller writes it back only when that reading is the
 * scene's.
 */
import type { GraphNode, ReverseGraph, SceneElement } from "./common.js";
import { quoteLabel } from "./common.js";
import { diffDiagrams, type DiagramChange } from "./diff.js";
import {
  DIRECTION_LINE,
  indexFlowchart,
  refEnd,
  sourceEdges,
  type FlowchartSource,
  type NodeRef,
  type Span,
  type Statement,
} from "./flowchartSource.js";

export interface PatchResult {
  status: "unchanged" | "applied" | "partial" | "unsupported";
  /** The patched definition; null when nothing could be applied */
  mermaid: string | null;
  changes: DiagramChange[];
  applied: DiagramChange[];
  unapplied: { change: DiagramChange; reason: string }[];
}

class NotApplied extends Error {}

const OPEN: Record<string, [string, string]> = {
  box: ["[", "]"],
  round: ["(", ")"],
  diamond: ["{", "}"],
  circle: ["((", "))"],
  double: ["(((", ")))"],
};

/** What a reader calls the shape between OPEN and CLOSE */
const shapeOf = (open: string): string =>
  ({
    "[": "box",
    "(": "round",
    "{": "diamond",
    "((": "circle",
    "(((": "double",
  }[open] ?? "other");

const SAFE = /^[\w ,.!?'-]+$/;

// What Mermaid rewrites in a label, however it is quoted
const UNWRITABLE: [RegExp, string][] = [
  [DIRECTION_LINE, "Mermaid reads a line holding it as a direction"],
  [/<br\s*\/?>/i, "Mermaid reads `<br>` as a line break"],
  // (Mermaid's own icon pattern, with no word boundary)
  [/fa[bklrs]?:fa-[\w-]/, "Mermaid reads `fa:fa-` as an icon"],
];

// The tags Mermaid's label reader drops (pele's own list): `List<T>` stays
const HTML_TAGS = new Set(
  "a abbr address article aside audio b bdi bdo big blockquote body br button caption center cite code col colgroup data dd del details dfn dialog div dl dt em embed fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input ins kbd label legend li link main map mark meta meter nav noscript object ol optgroup option output p picture pre progress q rp rt ruby s samp script section select small source span strike strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track tt u ul var video wbr".split(
    " "
  )
);
const TAG = /<\/?([a-zA-Z][\w-]*)(?:\s[^<>]*)?\/?>/g;

const writable = (label: string) => {
  const refuse = (why: string) => {
    throw new NotApplied(`the label ${JSON.stringify(label)}: ${why}`);
  };
  for (const [re, why] of UNWRITABLE) {
    if (re.test(label)) {
      refuse(why);
    }
  }
  // (before it reads a diagram, Mermaid requotes `="..."` inside what
  // looks like a tag, `<U` on to the next `>`, out of the label too)
  if (/<\w[^>]*(?:="|$)/.test(label)) {
    refuse("Mermaid rewrites the quotes in what follows `<`");
  }
  for (const [, name] of label.matchAll(TAG)) {
    if (HTML_TAGS.has(name.toLowerCase())) {
      refuse("Mermaid reads its tags as markup");
    }
  }
  return label;
};

// (Mermaid refuses `[""]`: an empty label is a space)
const labelText = (label: string | undefined, quoted: boolean) =>
  label === undefined || !writable(label).trim()
    ? '" "'
    : !quoted && SAFE.test(label)
    ? label
    : `"${quoteLabel(label)}"`;

/**
 * A link's text. MARKS are the ends it was written with (`<-->`, `o--o`,
 * `x--x`): kept, and its end mark dropped or given back with the arrowhead.
 */
const linkText = (
  style: string,
  head: boolean,
  label?: string | null,
  marks: { startMark: string; endMark: string } = { startMark: "", endMark: "" }
) => {
  const end = head ? marks.endMark || ">" : "";
  const body =
    style === "dashed"
      ? "-.-"
      : style === "thick"
      ? end
        ? "=="
        : "==="
      : end
      ? "--"
      : "---";
  // (no arrowheads: no start mark either, `<===` is not a thick link)
  const op = end ? `${marks.startMark}${body}${end}` : body;
  return `${op}${label ? `|"${quoteLabel(writable(label))}"|` : ""}`;
};

/** Every subgraph ID may be in: through any of its mentions (Mermaid takes one) */
const ancestors = (source: FlowchartSource, id: string) => {
  const parentsOf = (x: string): (string | null)[] => {
    const sub = source.statements.find(
      (s) => s.type === "subgraph" && s.id === x
    );
    return sub
      ? [sub.parent]
      : refsOf(source, x).map((r) => r.statement.parent);
  };
  const out: string[] = [];
  const todo = [id];
  while (todo.length) {
    for (const p of parentsOf(todo.pop()!)) {
      if (p && !out.includes(p)) {
        out.push(p);
        todo.push(p);
      }
    }
  }
  return out;
};

/** A `linkStyle` with an index: removing an edge would move it onto another */
const guardLinkStyle = (source: FlowchartSource, what: string) => {
  if (
    source.statements.some(
      (s) =>
        s.type === "other" &&
        s.keyword === "linkStyle" &&
        !/^linkStyle\s+default\b/.test(
          source.text.slice(s.span.start, s.span.end)
        )
    )
  ) {
    throw new NotApplied(
      `${what} would renumber the edges a linkStyle statement points at`
    );
  }
};

const replace = (text: string, span: Span, by: string) =>
  text.slice(0, span.start) + by + text.slice(span.end);

const lineBounds = (text: string, span: Span) => {
  const start = text.lastIndexOf("\n", span.start - 1) + 1;
  const nl = text.indexOf("\n", span.end);
  return { start, end: nl < 0 ? text.length : nl };
};

/** Back from AT over spaces and tabs */
const backOverSpaces = (text: string, at: number) => {
  while (at > 0 && (text[at - 1] === " " || text[at - 1] === "\t")) {
    at--;
  }
  return at;
};

const indentAt = (text: string, at: number) => {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  return /^[ \t]*/.exec(text.slice(start))![0];
};

/** Remove a statement: its line when it's alone on it, else it and a `;` */
const removeStatement = (text: string, span: Span) => {
  const line = lineBounds(text, span);
  if (
    text.slice(line.start, line.end).trim() ===
    text.slice(span.start, span.end).trim()
  ) {
    return (
      text.slice(0, line.start) +
      text.slice(Math.min(text.length, line.end + 1))
    );
  }
  const after = /^\s*;/.exec(text.slice(span.end));
  if (after) {
    return text.slice(0, span.start) + text.slice(span.end + after[0].length);
  }
  const before = /;\s*$/.exec(text.slice(line.start, span.start));
  return before
    ? text.slice(0, span.start - before[0].length) + text.slice(span.end)
    : replace(text, span, "");
};

/** Insert LINES (no indent) at the end of subgraph PARENT, or of the diagram */
const insertLine = (
  source: FlowchartSource,
  parent: string | null,
  lines: string | string[]
) => {
  const { text } = source;
  const block = (indent: string) =>
    (Array.isArray(lines) ? lines : [lines])
      .map((l) => `${indent}${l}\n`)
      .join("");
  if (parent) {
    const sub = source.statements.find(
      (s): s is Extract<Statement, { type: "subgraph" }> =>
        s.type === "subgraph" && s.id === parent
    );
    if (!sub?.endSpan) {
      throw new NotApplied(`subgraph ${parent} not found in the source`);
    }
    const at = lineBounds(text, sub.endSpan).start;
    if (text.slice(at, sub.endSpan.start).trim()) {
      throw new NotApplied(`the end of subgraph ${parent} shares its line`);
    }
    const indent = `${indentAt(text, sub.span.start)}  `;
    return `${text.slice(0, at)}${block(indent)}${text.slice(at)}`;
  }
  const body = text.replace(/\s*$/, "");
  return `${body}\n${block("  ")}`;
};

const chains = (source: FlowchartSource) =>
  source.statements.filter(
    (s): s is Extract<Statement, { type: "chain" }> => s.type === "chain"
  );

const refsOf = (source: FlowchartSource, id: string) =>
  chains(source).flatMap((s) =>
    s.groups
      .flat()
      .filter((r) => r.id === id)
      .map((ref) => ({ ref, statement: s }))
  );

/** A node mentioned in a statement this reader couldn't parse: changes to it aren't safe */
const guardOpaque = (source: FlowchartSource, id: string) => {
  // `id` as a whole id: not a part of `auth-api`, yet in `A-->B`
  const re = new RegExp(
    `(?<![A-Za-z0-9_]|[A-Za-z0-9_]-)${id.replace(
      /[^\w-]/g,
      "\\$&"
    )}(?![A-Za-z0-9_]|-[A-Za-z0-9_])`
  );
  if (
    source.statements.some(
      (s) =>
        s.type === "opaque" &&
        re.test(source.text.slice(s.span.start, s.span.end))
    )
  ) {
    throw new NotApplied(`${id} is in a statement this patch doesn't read`);
  }
};

const declaration = (node: GraphNode) => {
  const [open, close] = OPEN[node.shape] ?? OPEN.box;
  return `${node.id}${open}${labelText(node.label, false)}${close}`;
};

const refText = (text: string, ref: NodeRef) =>
  text.slice(ref.idSpan.start, refEnd(ref));

// One change, applied to TEXT, answering the new text
interface Context {
  removedNodes: Set<string>;
  /** Subgraphs unwrapped: a mention left of one would make it a node */
  removedGroups: Set<string>;
  /** Every change of the patch */
  changes: DiagramChange[];
  /** Edges removed so far, per `from -> to` */
  removedEdges: Map<string, number>;
}

const applyChange = (
  text: string,
  change: DiagramChange,
  before: ReverseGraph,
  { removedNodes, removedGroups, removedEdges, changes }: Context
): string => {
  const source = indexFlowchart(text);
  const { entity, op, id } = change;
  if (entity === "node" || entity === "group") {
    const node = change.node;
    if (op === "added") {
      if (entity === "group") {
        return insertLine(source, node!.parent ?? null, [
          // (untitled, Mermaid would title it with its id)
          `subgraph ${node!.id}[${labelText(node!.label, true)}]`,
          "end",
        ]);
      }
      return insertLine(source, node!.parent ?? null, declaration(node!));
    }
    guardOpaque(source, id!);
    if (op === "removed") {
      if (entity === "group") {
        const sub = source.statements.find(
          (s): s is Extract<Statement, { type: "subgraph" }> =>
            s.type === "subgraph" && s.id === id
        );
        if (!sub?.endSpan) {
          throw new NotApplied(`subgraph ${id} not found in the source`);
        }
        // Unwrap it: what was in it stays, in its parent. An edge left
        // naming it would make it a node: every one must go too
        // (an invisible link names it too)
        if (
          refsOf(source, id!).some((r) =>
            r.statement.links.some((l) => l.style === "invisible")
          )
        ) {
          throw new NotApplied(`an invisible link names subgraph ${id}`);
        }
        // (an edge of `S & B --> C` can't go alone: refuse before unwrapping)
        if (
          chains(source).some((s) =>
            s.links.some(
              (_, k) =>
                (s.groups[k].length > 1 || s.groups[k + 1].length > 1) &&
                [...s.groups[k], ...s.groups[k + 1]].some((r) => r.id === id)
            )
          )
        ) {
          throw new NotApplied(
            `an edge of subgraph ${id} shares its arrow with others (&)`
          );
        }
        const named = sourceEdges(source).filter(
          (e) => e.from === id || e.to === id
        ).length;
        // (those of a node removed already went with it)
        const going = changes.filter(
          (c) =>
            c.entity === "edge" &&
            c.op === "removed" &&
            (c.edge!.from === id || c.edge!.to === id) &&
            !removedNodes.has(c.edge!.from) &&
            !removedNodes.has(c.edge!.to)
        ).length;
        if (named !== going) {
          throw new NotApplied(`edges still name subgraph ${id}`);
        }
        // A mention of it left by a removed node's edge goes too
        // (`S`, `S:::hot`, or one of `S & B`)
        const leftover = chains(source).filter(
          (s) => s.groups.length === 1 && s.groups[0].some((r) => r.id === id)
        );
        const bare = leftover.filter((s) =>
          s.groups[0].every((r) => r.id === id)
        );
        const shared = leftover
          .filter((s) => !bare.includes(s))
          .map((s) => ({
            span: s.span,
            text: s.groups[0]
              .filter((r) => r.id !== id)
              .map((r) => refText(text, r))
              .join(" & "),
          }));
        // Its `style`, `class` and `click` would make it a node: they go
        const own = source.statements.filter(
          (s) => s.type === "other" && s.ids.includes(id!)
        );
        if (own.some((s) => s.type === "other" && s.ids.length > 1)) {
          throw new NotApplied(`${id} shares a class statement with others`);
        }
        removedGroups.add(id!);
        // Last span first, so the spans before stay right
        return [
          ...[sub.endSpan, sub.span, ...own.map((s) => s.span)].map((span) => ({
            span,
            text: null as string | null,
          })),
          ...bare.map((s) => ({ span: s.span, text: null as string | null })),
          ...shared,
        ]
          .sort((a, b) => b.span.start - a.span.start)
          .reduce(
            (out, { span, text: now }) =>
              now === null
                ? removeStatement(out, span)
                : replace(out, span, now),
            text
          );
      }
      // Its edges go with it only once it's gone
      const out = removeNode(source, id!);
      removedNodes.add(id!);
      return out;
    }
    // changed
    if (entity === "group" && change.field === "label") {
      const sub = source.statements.find(
        (s): s is Extract<Statement, { type: "subgraph" }> =>
          s.type === "subgraph" && s.id === id
      );
      if (!sub) {
        throw new NotApplied(`subgraph ${id} not found in the source`);
      }
      const title = String(change.after ?? "");
      return sub.title
        ? replace(text, sub.title, labelText(title, sub.title.quoted))
        : replace(
            text,
            {
              start: sub.span.start,
              // (however many spaces after `subgraph`)
              end:
                sub.span.start +
                /^subgraph\s+\S+/.exec(text.slice(sub.span.start))![0].length,
            },
            `subgraph ${id}[${labelText(title, true)}]`
          );
    }
    if (change.field === "label" || change.field === "shape") {
      if (entity === "group") {
        // (emptied, a subgraph reads as a node: Mermaid would not draw one)
        throw new NotApplied(`subgraph ${id} would become a node`);
      }
      const refs = refsOf(source, id!);
      if (!refs.length) {
        throw new NotApplied(`${id} is not in a statement this patch reads`);
      }
      // Mermaid takes the last of them: every one says what it is now
      const shaped = refs.filter((r) => r.ref.shape).reverse();
      const now = change.field === "shape" ? String(change.after) : null;
      if (shaped.length) {
        if (change.field === "shape") {
          if (!OPEN[now!]) {
            throw new NotApplied(`no Mermaid shape for ${now}`);
          }
          if (shaped.some((r) => shapeOf(r.ref.shape!.open) === "other")) {
            throw new NotApplied(
              `${id}'s shape is one this patch doesn't rewrite`
            );
          }
        }
        let out = text;
        for (const { ref } of shaped) {
          const { shape, label } = ref;
          if (change.field === "label") {
            out = replace(
              out,
              label!,
              labelText(String(change.after ?? ""), label!.quoted)
            );
          } else {
            const [open, close] = OPEN[now!];
            const raw = out.slice(label!.start, label!.end);
            // (`[` + `/path/` + `]` would be another shape: quote it)
            const plain =
              label!.quoted ||
              /^[^\s()[\]{}<>/\\"|]([^()[\]{}"|]*[^\s()[\]{}<>/\\"|])?$/.test(
                raw.trim()
              );
            // (quoted as written: its entities read the same in quotes)
            const inQuotes = `"${raw
              .trim()
              // (`\n` is a line break, written or quoted)
              .replace(/\\(?!n)/gi, "#92;")
              .replace(/^`/, "#96;")}"`;
            out = replace(
              out,
              shape!,
              `${open}${plain ? raw : raw.trim() ? inQuotes : '" "'}${close}`
            );
          }
        }
        return out;
      }
      // A bare id: give its first mention the shape and label it has now
      const current = refsOf(source, id!)[0].ref;
      const was = before.nodes.find((n) => n.id === id);
      if (!was) {
        throw new NotApplied(
          `${id} is not a node of the scene it was drawn as`
        );
      }
      const node = { ...was };
      if (change.field === "label") {
        node.label = String(change.after ?? "");
      } else {
        node.shape = now!;
      }
      return replace(text, current.idSpan, declaration(node as GraphNode));
    }
    if (change.field === "parent") {
      if (entity === "group") {
        throw new NotApplied(`moving subgraph ${id} isn't patched`);
      }
      return moveNode(source, id!, (change.after as string | null) ?? null);
    }
    throw new NotApplied(`changes to a node's ${change.field} aren't patched`);
  }
  if (entity === "edge") {
    const edge = change.edge!;
    const prev =
      op === "removed" ? edge : op === "changed" ? change.previous! : null;
    if (prev && (removedNodes.has(prev.from) || removedNodes.has(prev.to))) {
      if (op === "removed") {
        // Gone with its node
        return text;
      }
      // Its arrow now joins what is left: a new edge
      if (removedNodes.has(edge.from) || removedNodes.has(edge.to)) {
        return text;
      }
    }
    if (
      op === "added" ||
      (prev && (removedNodes.has(prev.from) || removedNodes.has(prev.to)))
    ) {
      for (const end of [edge.from, edge.to]) {
        // (its subgraph may be in a statement this patch doesn't read)
        guardOpaque(source, end);
        if (
          !refsOf(source, end).length &&
          !source.statements.some((s) => s.type === "subgraph" && s.id === end)
        ) {
          throw new NotApplied(`${end} is not in a statement this patch reads`);
        }
      }
      if (
        ancestors(source, edge.from).includes(edge.to) ||
        ancestors(source, edge.to).includes(edge.from)
      ) {
        throw new NotApplied(
          `Mermaid draws no edge between a subgraph and what is in it (${id})`
        );
      }
      return insertLine(
        source,
        null,
        `${edge.from} ${linkText(edge.style, edge.head, edge.label)} ${edge.to}`
      );
    }
    if (!prev) {
      throw new NotApplied(`edge ${id}: nothing to change`);
    }
    guardOpaque(source, prev.from);
    guardOpaque(source, prev.to);
    if (op === "removed") {
      guardLinkStyle(source, `removing edge ${id}`);
    }
    const occurrences = sourceEdges(source).filter(
      (e) => e.from === prev.from && e.to === prev.to
    );
    const expected =
      before.edges.filter((e) => e.from === prev.from && e.to === prev.to)
        .length - (removedEdges.get(id!) ?? 0);
    if (occurrences.length !== expected || change.index === undefined) {
      throw new NotApplied(
        `the source has ${occurrences.length} edges ${id}, the scene was drawn with ${expected}`
      );
    }
    const at = occurrences[change.index];
    const link = at.statement.links[at.link];
    if (op === "changed") {
      if (
        at.statement.groups[at.link].length > 1 ||
        at.statement.groups[at.link + 1].length > 1
      ) {
        throw new NotApplied(`edge ${id} shares its arrow with others (&)`);
      }
      return replace(
        text,
        link.span,
        linkText(edge.style, edge.head, edge.label, link)
      );
    }
    const patched = removeLink(source, at.statement, at.link, removedGroups);
    removedEdges.set(id!, (removedEdges.get(id!) ?? 0) + 1);
    return patched;
  }
  throw new NotApplied(`${entity} changes aren't patched`);
};

/** Remove link I of a chain, keeping the nodes on both sides */
const removeLink = (
  source: FlowchartSource,
  statement: Extract<Statement, { type: "chain" }>,
  i: number,
  removedGroups: Set<string> = new Set()
) => {
  const { text } = source;
  if (statement.groups[i].length > 1 || statement.groups[i + 1].length > 1) {
    throw new NotApplied("the edge shares its arrow with others (&)");
  }
  const link = statement.links[i];
  const left = statement.groups[i][0];
  const right = statement.groups[i + 1][0];
  const indent = indentAt(text, statement.span.start);
  // `A[x] --> B[y]` becomes `A[x]` and `B[y]` on lines of their own; a bare
  // end mentioned elsewhere isn't needed
  // (elsewhere in the same subgraph: a mention in another would move it)
  const needed = (ref: NodeRef) =>
    !removedGroups.has(ref.id) &&
    (!!ref.shape ||
      !!ref.cls ||
      chains(source).some(
        (s) =>
          s !== statement &&
          s.parent === statement.parent &&
          s.groups.flat().some((r) => r.id === ref.id)
      ) === false);
  if (statement.links.length === 1) {
    const keep = [left, right].filter(needed).map((r) => refText(text, r));
    return keep.length
      ? replace(text, statement.span, keep.join(`\n${indent}`))
      : removeStatement(text, statement.span);
  }
  // In a longer chain: split it there, an end not needed going with it
  // (`S --> C --> D` of an unwrapped S is `C --> D`)
  if (i === 0 && !needed(left)) {
    return replace(
      text,
      { start: left.idSpan.start, end: right.idSpan.start },
      ""
    );
  }
  if (i === statement.links.length - 1 && !needed(right)) {
    return replace(
      text,
      { start: backOverSpaces(text, link.span.start), end: refEnd(right) },
      ""
    );
  }
  return replace(
    text,
    { start: backOverSpaces(text, link.span.start), end: right.idSpan.start },
    `\n${indent}`
  );
};

const removeNode = (source: FlowchartSource, id: string) => {
  let text = source.text;
  const mentions = chains(source).filter((s) =>
    s.groups.flat().some((r) => r.id === id)
  );
  if (!mentions.length) {
    throw new NotApplied(`${id} is not in a statement this patch reads`);
  }
  if (
    mentions.some((s) => s.groups.flat().filter((r) => r.id === id).length > 1)
  ) {
    throw new NotApplied(`${id} is in a chain more than once`);
  }
  if (mentions.some((s) => s.links.length)) {
    guardLinkStyle(source, `removing ${id}`);
  }
  // Last statement first, so the spans before stay right
  const statements = [...source.statements].reverse();
  for (const s of statements) {
    if (s.type === "other" && s.ids.includes(id)) {
      if (s.keyword === "class" && s.ids.length > 1) {
        throw new NotApplied(`${id} shares a class statement with others`);
      }
      text = removeStatement(text, s.span);
      continue;
    }
    if (s.type !== "chain" || !s.groups.flat().some((r) => r.id === id)) {
      continue;
    }
    const i = s.groups.findIndex((g) => g.some((r) => r.id === id));
    if (s.groups[i].length > 1) {
      throw new NotApplied(`${id} shares an arrow with others (&)`);
    }
    if (s.groups.length === 1) {
      text = removeStatement(text, s.span);
    } else if (i === 0) {
      text = replace(
        text,
        { start: s.span.start, end: s.groups[1][0].idSpan.start },
        ""
      );
    } else if (i === s.groups.length - 1) {
      const end = s.groups[i][0];
      text = replace(
        text,
        {
          start: backOverSpaces(text, s.links[i - 1].span.start),
          end: refEnd(end),
        },
        ""
      );
    } else {
      text = replace(
        text,
        {
          start: backOverSpaces(text, s.links[i - 1].span.start),
          end: s.groups[i + 1][0].idSpan.start,
        },
        `\n${indentAt(text, s.span.start)}`
      );
    }
    // Spans of statements before this one are unchanged; later ones were done first
  }
  return text;
};

/**
 * Move node ID into subgraph TO (null: out of every subgraph): its own
 * statements (`A[x]`) move; a move is refused when it's mentioned in an edge
 * inside its old subgraph, which would keep it there.
 */
const moveNode = (source: FlowchartSource, id: string, to: string | null) => {
  const refs = refsOf(source, id);
  if (!refs.length) {
    throw new NotApplied(`${id} is not in a statement this patch reads`);
  }
  const own = refs.filter(
    (r) => r.statement.groups.length === 1 && r.statement.groups[0].length === 1
  );
  const inEdges = refs.filter((r) => !own.includes(r));
  if (inEdges.some((r) => r.statement.parent !== to)) {
    throw new NotApplied(
      `${id} is mentioned in an edge inside another subgraph`
    );
  }
  // Its own declaration (a shape, or a class on a bare id) moves with it
  const mine = own.map((r) => r.ref).filter((r) => r.shape || r.cls);
  if (mine.length > 1) {
    throw new NotApplied(`${id} is declared more than once`);
  }
  // Mermaid takes the last shape: one in an edge stays where it is
  const last = refs.filter((r) => r.ref.shape).pop()?.ref;
  const decl = mine[0];
  let line = id;
  if (decl && (!decl.shape || decl === last)) {
    // (moved into a subgraph, it may land before another shape of it)
    if (
      decl.shape &&
      to !== null &&
      refs.some((r) => r.ref !== decl && r.ref.shape)
    ) {
      throw new NotApplied(`${id} is declared more than once`);
    }
    line = refText(source.text, decl);
  } else if (decl?.cls) {
    throw new NotApplied(`${id} is declared more than once`);
  }
  let text = source.text;
  for (const r of [...own].reverse()) {
    text = removeStatement(text, r.statement.span);
  }
  return insertLine(indexFlowchart(text), to, line);
};

// Structure first, then nodes, then edges (a removed node's edges go with
// it before a subgraph they name is unwrapped)
const ORDER = (c: DiagramChange) =>
  c.entity === "group" && c.op === "added"
    ? 0
    : c.entity === "node" && c.op === "removed"
    ? 1
    : c.entity === "group" && c.op === "removed"
    ? 2
    : c.entity === "edge" && c.op !== "added"
    ? 3
    : c.entity === "node" || c.entity === "group"
    ? c.field === "parent"
      ? 5
      : 4
    : 6;

export const patchMermaid = (
  definition: string,
  before: ReverseGraph,
  after: ReverseGraph,
  changes: DiagramChange[] = diffDiagrams(before, after)
): PatchResult => {
  if (!changes.length) {
    return {
      status: "unchanged",
      mermaid: definition,
      changes,
      applied: [],
      unapplied: [],
    };
  }
  if (after.kind !== "flowchart" || before.kind !== "flowchart") {
    return {
      status: "unsupported",
      mermaid: null,
      changes,
      applied: [],
      unapplied: changes.map((change) => ({
        change,
        reason: `${after.kind} diagrams aren't patched yet`,
      })),
    };
  }
  const doubt = indexFlowchart(definition).doubt;
  if (doubt) {
    return {
      status: "unsupported",
      mermaid: null,
      changes,
      applied: [],
      unapplied: changes.map((change) => ({
        change,
        reason: `the definition is not read here as Mermaid reads it (${doubt})`,
      })),
    };
  }
  let text = definition;
  const applied: DiagramChange[] = [];
  const unapplied: PatchResult["unapplied"] = [];
  const context: Context = {
    removedNodes: new Set(),
    removedGroups: new Set(),
    removedEdges: new Map(),
    changes,
  };
  // Removing edges by index: the later of two parallel edges first
  const sorted = [...changes].sort(
    (a, b) => ORDER(a) - ORDER(b) || (b.index ?? 0) - (a.index ?? 0)
  );
  for (const change of sorted) {
    try {
      text = applyChange(text, change, before, context);
      applied.push(change);
    } catch (error) {
      if (!(error instanceof NotApplied)) {
        throw error;
      }
      unapplied.push({ change, reason: error.message });
    }
  }
  return {
    status: !unapplied.length
      ? "applied"
      : applied.length
      ? "partial"
      : "unsupported",
    mermaid: applied.length ? text : null,
    changes,
    applied,
    unapplied,
  };
};

/**
 * What still differs between the scene's reading and a reading of the
 * patched Mermaid drawn again: empty when the patch says what the scene says.
 * TOSCENE draws Mermaid as the scene was drawn (`parseMermaidToExcalidraw`,
 * then `convertToExcalidrawElements`).
 */
export const verifyPatch = async (
  patched: string,
  expected: ReverseGraph,
  toScene: (definition: string) => Promise<readonly SceneElement[]>,
  read: (
    elements: readonly SceneElement[],
    definition: string
  ) => ReverseGraph | null
): Promise<DiagramChange[]> => {
  const graph = read(await toScene(patched), patched);
  return graph
    ? diffDiagrams(expected, graph, { sameScene: false })
    : [{ op: "changed", entity: "title", field: "unreadable" }];
};
