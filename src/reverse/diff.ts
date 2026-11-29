import {
  flat,
  type GraphEdge,
  type GraphNode,
  type ReverseGraph,
  type SequenceEvent,
} from "./common.js";

/**
 * One change between two readings of a scene, typed: what an agent gets to
 * act on, and what a source patch applies.
 *
 * - nodes, groups, participants, points: `added`, `removed`, or `changed` in
 *   one `field` (`label`, `shape`, `parent`, `icon`, `events`, ...), with
 *   `id` its Mermaid name; `member` changes add or remove one body line
 * - edges: `added`, `removed`, `changed` (`field` `label` or `style`), `id`
 *   `from -> to`; parallel edges are told apart by their labels and styles,
 *   then by their order
 * - sequence events: `added`, `removed`, `changed` (a message's text), or
 *   the events `reordered`
 */
export interface DiagramChange {
  op: "added" | "removed" | "changed" | "reordered";
  entity:
    | "title"
    | "node"
    | "group"
    | "member"
    | "edge"
    | "participant"
    | "event"
    | "point"
    | "axis";
  /** The node's, group's, participant's or point's Mermaid name; an edge's `from -> to` */
  id?: string;
  /** What changed, for `changed` */
  field?: string;
  before?: unknown;
  after?: unknown;
  /** The node, group, participant or point added or removed */
  node?: GraphNode;
  /** The edge added or removed, or after the change; its position among its parallel edges */
  edge?: GraphEdge;
  index?: number;
  /** The edge before a change */
  previous?: GraphEdge;
  /** The sequence event added or removed */
  event?: SequenceEvent;
  /** The Mermaid statement of an edge or event, where the writer prints one */
  line?: string;
}

/** The typed fields of a node compared besides label, shape and parent */
const FIELDS = [
  "icon",
  "events",
  "point",
  "pointStyle",
  "fill",
  "technology",
  "description",
  "boundaryType",
  "metadata",
  "region",
] as const;

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const entityOf = (kind: string, node: GraphNode): DiagramChange["entity"] =>
  kind === "sequence" && node.shape === "box"
    ? "group"
    : kind === "sequence"
    ? "participant"
    : kind === "quadrant"
    ? "point"
    : node.shape === "group"
    ? "group"
    : "node";

const diffNodes = (
  kind: string,
  old: readonly GraphNode[],
  now: readonly GraphNode[],
  changes: DiagramChange[]
) => {
  const after = new Map(now.map((n) => [n.id, n]));
  const before = new Map(old.map((n) => [n.id, n]));
  for (const n of old) {
    const m = after.get(n.id);
    const entity = entityOf(kind, n);
    if (!m) {
      changes.push({ op: "removed", entity, id: n.id, node: n });
      continue;
    }
    const field = (name: string, a: unknown, b: unknown) => {
      if (!same(a, b)) {
        changes.push({
          op: "changed",
          entity,
          id: n.id,
          field: name,
          before: a,
          after: b,
        });
      }
    };
    field("label", flat(n.label), flat(m.label));
    if (kind !== "sequence" || n.shape !== m.shape) {
      field("shape", n.shape, m.shape);
    }
    field("parent", n.parent ?? null, m.parent ?? null);
    for (const name of FIELDS) {
      field(name, n[name], m[name]);
    }
    for (const x of n.members.filter((x) => !m.members.includes(x))) {
      changes.push({ op: "removed", entity: "member", id: n.id, before: x });
    }
    for (const x of m.members.filter((x) => !n.members.includes(x))) {
      changes.push({ op: "added", entity: "member", id: n.id, after: x });
    }
  }
  for (const m of now) {
    if (!before.has(m.id)) {
      changes.push({
        op: "added",
        entity: entityOf(kind, m),
        id: m.id,
        node: m,
      });
    }
  }
};

const edgeKey = (e: GraphEdge) => `${e.from} -> ${e.to}`;
const edgeSignature = (e: GraphEdge) =>
  JSON.stringify([flat(e.label), e.style, e.head, e.line ?? ""]);

/**
 * Edges matched as a multiset: per pair of ends, identical edges first, then
 * the rest in order (a change to one), then what's left added or removed.
 */
const diffEdges = (
  old: readonly GraphEdge[],
  now: readonly GraphEdge[],
  changes: DiagramChange[],
  byElement: boolean
) => {
  const byKey = (edges: readonly GraphEdge[]) => {
    const map = new Map<string, GraphEdge[]>();
    for (const e of edges) {
      map.set(edgeKey(e), [...(map.get(edgeKey(e)) ?? []), e]);
    }
    return map;
  };
  const before = byKey(old);
  const after = byKey(now);
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const gone = [...(before.get(key) ?? [])];
    const come = [...(after.get(key) ?? [])];
    const all = before.get(key) ?? [];
    // The same arrow in both readings is the same edge, whatever changed
    for (const e of byElement ? [...gone] : []) {
      const i = come.findIndex(
        (f) => !!e.element?.id && f.element?.id === e.element.id
      );
      if (i >= 0) {
        const [f] = come.splice(i, 1);
        gone.splice(gone.indexOf(e), 1);
        if (edgeSignature(f) !== edgeSignature(e)) {
          const field = flat(e.label) !== flat(f.label) ? "label" : "style";
          changes.push({
            op: "changed",
            entity: "edge",
            id: key,
            field,
            before: field === "label" ? flat(e.label) : e.line ?? null,
            after: field === "label" ? flat(f.label) : f.line ?? null,
            previous: e,
            edge: f,
            index: all.indexOf(e),
            line: f.line,
          });
        }
      }
    }
    for (const e of [...gone]) {
      const i = come.findIndex((f) => edgeSignature(f) === edgeSignature(e));
      if (i >= 0) {
        come.splice(i, 1);
        gone.splice(gone.indexOf(e), 1);
      }
    }
    while (gone.length && come.length) {
      const e = gone.shift()!;
      const f = come.shift()!;
      const field = flat(e.label) !== flat(f.label) ? "label" : "style";
      changes.push({
        op: "changed",
        entity: "edge",
        id: key,
        field,
        before: field === "label" ? flat(e.label) : e.line ?? null,
        after: field === "label" ? flat(f.label) : f.line ?? null,
        previous: e,
        edge: f,
        index: all.indexOf(e),
        line: f.line,
      });
    }
    for (const e of gone) {
      changes.push({
        op: "removed",
        entity: "edge",
        id: key,
        edge: e,
        index: all.indexOf(e),
        line: e.line,
      });
    }
    for (const f of come) {
      changes.push({
        op: "added",
        entity: "edge",
        id: key,
        edge: f,
        line: f.line,
      });
    }
  }
};

const eventLine = (e: GraphEdge) => (e.line ?? "").trim();

const diffEvents = (
  old: readonly GraphEdge[],
  now: readonly GraphEdge[],
  changes: DiagramChange[]
) => {
  const gone = [...old];
  const added: GraphEdge[] = [];
  for (const f of now) {
    const i = gone.findIndex((e) => eventLine(e) === eventLine(f));
    if (i >= 0) {
      gone.splice(i, 1);
    } else {
      added.push(f);
    }
  }
  // A message whose text changed: the same ends and arrow
  for (const f of [...added]) {
    const fe = f.event;
    if (fe?.type !== "message") {
      continue;
    }
    const i = gone.findIndex(
      (e) =>
        e.event?.type === "message" &&
        e.event.from === fe.from &&
        e.event.to === fe.to &&
        e.event.arrow === fe.arrow
    );
    if (i >= 0) {
      const [e] = gone.splice(i, 1);
      added.splice(added.indexOf(f), 1);
      changes.push({
        op: "changed",
        entity: "event",
        id: `${fe.from} -> ${fe.to}`,
        field: "text",
        before: e.event!.type === "message" ? e.event!.text : "",
        after: fe.text,
        previous: e,
        edge: f,
        line: eventLine(f),
      });
    }
  }
  changes.push(
    ...gone.map(
      (e): DiagramChange => ({
        op: "removed",
        entity: "event",
        event: e.event,
        edge: e,
        line: eventLine(e),
      })
    ),
    ...added.map(
      (f): DiagramChange => ({
        op: "added",
        entity: "event",
        event: f.event,
        edge: f,
        line: eventLine(f),
      })
    )
  );
  if (
    !changes.some((c) => c.entity === "event") &&
    old.map(eventLine).join("\n") !== now.map(eventLine).join("\n")
  ) {
    changes.push({ op: "reordered", entity: "event" });
  }
};

export interface DiffOptions {
  /**
   * Readings of one scene (default): an edge read from the same arrow in
   * both is the same edge. Off for readings of two scenes, whose element
   * ids say nothing about each other.
   */
  sameScene?: boolean;
}

/** What changed between two readings of a scene, typed */
export const diffDiagrams = (
  before: ReverseGraph,
  after: ReverseGraph,
  options: DiffOptions = {}
): DiagramChange[] => {
  const changes: DiagramChange[] = [];
  if ((before.title ?? "") !== (after.title ?? "")) {
    changes.push({
      op: "changed",
      entity: "title",
      field: "title",
      before: before.title ?? "",
      after: after.title ?? "",
    });
  }
  if (after.kind === "quadrant") {
    diffNodes(after.kind, before.nodes, after.nodes, changes);
    // Axis and quadrant labels
    for (const m of after.groups) {
      const o = before.groups.find((g) => g.id === m.id);
      if (!o || o.label !== m.label) {
        changes.push({
          op: "changed",
          entity: "axis",
          id: m.id,
          field: "label",
          before: o?.label ?? null,
          after: m.label,
        });
      }
    }
    return changes;
  }
  if (after.kind === "sequence") {
    diffNodes(after.kind, before.nodes, after.nodes, changes);
    diffNodes(after.kind, before.groups, after.groups, changes);
    diffEvents(before.edges, after.edges, changes);
    return changes;
  }
  diffNodes(
    after.kind,
    [...before.nodes, ...before.groups],
    [...after.nodes, ...after.groups],
    changes
  );
  diffEdges(before.edges, after.edges, changes, options.sameScene ?? true);
  return changes;
};

const q = (value: unknown) => JSON.stringify(value ?? null);
const nodeLabel = (n?: GraphNode) => q(flat(n?.label));

/** One change in words: `renamed A: "x" -> "y"`, `removed edge A -> B` */
export const formatChange = (c: DiagramChange): string => {
  const name = c.entity === "point" && c.node ? nodeLabel(c.node) : c.id;
  switch (c.entity) {
    case "title":
      return `title: ${q(c.before)} -> ${q(c.after)}`;
    case "axis":
      return `${c.id}: ${q(c.before)} -> ${q(c.after)}`;
    case "member":
      return c.op === "added"
        ? `${c.id}: added member ${q(c.after)}`
        : `${c.id}: removed member ${q(c.before)}`;
    case "edge":
      if (c.op === "changed") {
        return c.field === "label"
          ? `relabelled edge ${c.id}: ${q(c.before)} -> ${q(c.after)}`
          : `changed edge ${c.id}${
              c.before && c.after ? `: ${c.before} -> ${c.after}` : ""
            }`;
      }
      return c.op === "added"
        ? `added edge ${c.id}${
            c.edge?.label ? ` ${q(flat(c.edge.label))}` : ""
          }`
        : `removed edge ${c.id}`;
    case "event":
      if (c.op === "reordered") {
        return "reordered events";
      }
      if (c.op === "changed") {
        return `relabelled message ${c.id}: ${q(c.before)} -> ${q(c.after)}`;
      }
      return `${c.op}: ${c.line}`;
    default: {
      if (c.op === "added" || c.op === "removed") {
        if (c.entity === "point") {
          return c.op === "added"
            ? `added point ${nodeLabel(c.node)} at [${c.node?.point?.join(
                ", "
              )}]`
            : `removed point ${nodeLabel(c.node)}`;
        }
        return c.entity === "participant"
          ? `${c.op} participant ${c.id}${
              c.op === "added" ? ` ${nodeLabel(c.node)}` : ""
            }`
          : `${c.op} ${c.entity} ${c.id} ${nodeLabel(c.node)}`;
      }
      const who = c.entity === "participant" ? `participant ${c.id}` : name;
      switch (c.field) {
        case "label":
          return `renamed ${who}: ${q(c.before)} -> ${q(c.after)}`;
        case "shape":
          return `reshaped ${who}: ${c.before} -> ${c.after}`;
        case "parent":
          return `moved ${who}: ${c.before ?? "-"} -> ${c.after ?? "-"}`;
        case "point":
          return `moved ${who}: [${(c.before as number[]).join(", ")}] -> [${(
            c.after as number[]
          ).join(", ")}]`;
        case "pointStyle":
          return `restyled ${who}: ${c.after || "default"}`;
        default:
          return `${who}: ${c.field} ${q(c.before)} -> ${q(c.after)}`;
      }
    }
  }
};

/**
 * What changed between two readings of a scene, in words: nodes, groups and
 * edges added, removed, renamed or restyled, members added and removed.
 * Sequence diagrams compare their ordered events, quadrant charts their
 * points' positions. `diffDiagrams` has the same, typed.
 */
export const diffGraphs = (
  before: ReverseGraph,
  after: ReverseGraph
): string[] => {
  const lines = diffDiagrams(before, after).map(formatChange);
  return after.kind === "sequence" || after.kind === "quadrant"
    ? lines
    : lines.sort();
};
