import {
  arrowEnd,
  brText,
  byPosition,
  identFrom,
  indexScene,
  leftoverNotes,
  readOf,
  liveElements,
  spaces,
  textOf,
  type GraphEdge,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

const BRACKETS: Record<string, [string, string]> = {
  square: ["[", "]"],
  rounded: ["(", ")"],
  circle: ["((", "))"],
  bang: ["))", "(("],
  cloud: [")", "("],
  hexagon: ["{{", "}}"],
};

const tagOf = (e: SceneElement) => {
  const tag = e.customData?.mermaid;
  return tag && typeof tag === "object" ? tag : {};
};

/** A node's Mermaid shape: from its tag, or, for a node a user added, from its box */
const shapeOf = (e: SceneElement) => {
  const tag = tagOf(e);
  if (typeof tag.shape === "string") {
    return tag.shape as string;
  }
  return e.type === "ellipse"
    ? "circle"
    : e.type === "diamond"
    ? "hexagon"
    : e.roundness
    ? "default"
    : "square";
};

/**
 * A mindmap: boxes with text are nodes, an arrow joins a node (its start) to a
 * child (its end). The root is the node no arrow leads to; children are in the
 * order they were drawn in (the converter's), or by position for added ones.
 */
export const readMindMap = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const boxes = live.filter(
    (e) =>
      ["rectangle", "ellipse", "diamond"].includes(e.type) && bound.has(e.id)
  );
  // Siblings in the order they were written: from the tag, else the converter's id
  const order = (e: SceneElement) => {
    const tagged = tagOf(e).order;
    if (typeof tagged === "number") {
      return tagged;
    }
    const n = /^mindmap-(\d+)$/.exec(String(e.id));
    return n ? Number(n[1]) : Infinity;
  };
  const nodeOf = new Map<SceneElement, GraphNode>();
  for (const box of [...boxes].sort(
    (a, b) => order(a) - order(b) || byPosition(a, b)
  )) {
    const text = bound.get(box.id)!;
    used.add(text.id);
    const label = brText(textOf(text));
    const tagId = tagOf(box).id;
    const id =
      typeof tagId === "string" && tagId && !taken.has(tagId)
        ? tagId
        : identFrom(label, taken);
    taken.add(id);
    nodeOf.set(box, {
      id,
      shape: tagOf(box).plain ? "default" : shapeOf(box),
      label,
      element: box,
      members: [],
      ...(typeof tagOf(box).icon === "string" ? { icon: tagOf(box).icon } : {}),
    });
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  const targets = [...nodeOf.keys()];
  for (const arrow of live) {
    if (arrow.type !== "arrow" && arrow.type !== "line") {
      continue;
    }
    used.add(arrow.id);
    const from = arrowEnd(arrow, "start", targets, byId);
    const to = arrowEnd(arrow, "end", targets, byId);
    const child = to && nodeOf.get(to);
    if (from && to && from !== to && child && !child.parent) {
      child.parent = nodeOf.get(from)!.id;
      edges.push({
        from: nodeOf.get(from)!.id,
        to: child.id,
        style: "solid",
        head: false,
      });
    } else {
      notes.push("branch not joining two nodes");
    }
  }
  const nodes = [...nodeOf.values()];
  const roots = nodes.filter((n) => !n.parent);
  for (const extra of roots.slice(1)) {
    notes.push(
      `a second root: ${JSON.stringify(extra.label)} is not joined to the map`
    );
  }
  return {
    kind: "mindmap",
    header,
    nodes,
    edges,
    groups: [],
    notes: [...notes, ...leftoverNotes(live, used, readOf(live, nodes))],
  };
};

const nodeText = (node: GraphNode) => {
  const brackets = BRACKETS[node.shape];
  if (!brackets) {
    // A default node is its text; an id of its own can't be written for it
    return node.label;
  }
  const [open, close] = brackets;
  const label = /[()[\]{}]/.test(node.label) ? `"${node.label}"` : node.label;
  return `${node.id === node.label ? "" : node.id}${open}${label}${close}`;
};

export const writeMindMap = (graph: ReverseGraph) => {
  const lines = [graph.header];
  const children = (id: string | null) =>
    graph.nodes.filter((n) => (n.parent ?? null) === id);
  const emit = (node: GraphNode, depth: number) => {
    lines.push(`${spaces(2 * depth)}${nodeText(node)}`);
    if (node.icon) {
      lines.push(`${spaces(2 * depth + 2)}::icon(${node.icon})`);
    }
    children(node.id).forEach((child) => emit(child, depth + 1));
  };
  const root = children(null)[0];
  if (root) {
    emit(root, 1);
  }
  return `${lines.join("\n")}\n`;
};
