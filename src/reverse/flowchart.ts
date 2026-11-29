import {
  arrowEnd,
  bbox,
  area,
  byPosition,
  identFrom,
  indexScene,
  innermost,
  insideBox,
  isAnonymous,
  isMermaidId,
  isDashed,
  isSelfLoop,
  leftoverNotes,
  liveElements,
  mermaidTag,
  quoteLabel,
  spaces,
  textOf,
  type GraphEdge,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

const SHAPES = ["rectangle", "diamond", "ellipse"];

/**
 * A flowchart: shapes with text are nodes (rectangle, rounded rectangle,
 * diamond, ellipse), an arrow between two of them an edge (dashed `-.->`,
 * thick `==>`, no head `---`, text on it its label), a rectangle around other
 * shapes a subgraph.
 */
export const readFlowchart = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const all = live.filter(
    (e) => SHAPES.includes(e.type) && !hasRole(e, "title")
  );
  // A double circle is an ellipse with a slightly smaller one inside holding its label
  const outerOf = new Map<SceneElement, SceneElement>();
  for (const inner of all) {
    const outer = all.find(
      (o) =>
        o !== inner &&
        inner.type === "ellipse" &&
        o.type === "ellipse" &&
        area(inner) < area(o) &&
        area(inner) > 0.8 * area(o) &&
        insideBox(bbox(inner), bbox(o))
    );
    if (outer) {
      outerOf.set(inner, outer);
    }
  }
  const shapes = all.filter((e) => !outerOf.has(e));
  for (const [inner, outer] of outerOf) {
    const text = bound.get(inner.id);
    if (text && !bound.has(outer.id)) {
      bound.set(outer.id, text);
    }
  }
  const doubles = new Set(outerOf.values());
  const groups = shapes.filter(
    (s) =>
      s.type === "rectangle" &&
      shapes.some(
        (o) => o !== s && area(o) < area(s) && insideBox(bbox(o), bbox(s))
      )
  );
  for (const shape of shapes) {
    const id = mermaidTag(shape).id ?? (isOwnId(shape) ? shape.id : undefined);
    if (id) {
      taken.add(id);
    }
  }
  const labelOf = (e: SceneElement) => {
    const text = bound.get(e.id);
    if (text) {
      used.add(text.id);
    }
    return text ? textOf(text) : undefined;
  };
  const titleOf = (group: SceneElement) => {
    const title =
      byId.get(`${group.id}__title`) ??
      live.find((e) => hasRole(e, "title") && insideBox(bbox(e), bbox(group)));
    if (!title) {
      return undefined;
    }
    used.add(title.id);
    const text = title.type === "text" ? title : bound.get(title.id);
    if (text) {
      used.add(text.id);
    }
    return textOf(text);
  };
  const nodeOf = new Map<SceneElement, GraphNode>();
  for (const shape of [...shapes].sort(byPosition)) {
    const isGroup = groups.includes(shape);
    const label = isGroup ? labelOf(shape) ?? titleOf(shape) : labelOf(shape);
    const id =
      mermaidTag(shape).id ??
      (isOwnId(shape) ? shape.id : identFrom(label, taken));
    nodeOf.set(shape, {
      id,
      label: label ?? "",
      element: shape,
      members: [],
      shape: isGroup
        ? "group"
        : shape.type === "diamond"
        ? "diamond"
        : shape.type === "ellipse"
        ? doubles.has(shape)
          ? "double"
          : "circle"
        : shape.roundness
        ? "round"
        : "box",
    });
  }
  for (const [shape, node] of nodeOf) {
    const group = innermost(shape, groups);
    node.parent = group ? nodeOf.get(group)?.id ?? null : null;
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  const targets = [...nodeOf.keys()];
  for (const arrow of live) {
    if (arrow.type !== "arrow" && arrow.type !== "line") {
      continue;
    }
    const from = arrowEnd(arrow, "start", targets, byId);
    const to = arrowEnd(arrow, "end", targets, byId);
    const label = labelOf(arrow);
    if (from && to && (from !== to || isSelfLoop(arrow, from))) {
      edges.push({
        from: nodeOf.get(from)!.id,
        to: nodeOf.get(to)!.id,
        label: label || null,
        style: isDashed(arrow)
          ? "dashed"
          : (arrow.strokeWidth ?? 0) >= 4
          ? "thick"
          : "solid",
        head: !!arrow.endArrowhead,
        element: arrow,
      });
    } else {
      notes.push(
        `${arrow.type} not connected at both ends${
          label ? ` (label ${JSON.stringify(label)})` : ""
        }`
      );
    }
  }
  const nodes = [...nodeOf.values()];
  return {
    kind: "flowchart",
    header,
    nodes: nodes
      .filter((n) => n.shape !== "group")
      .sort((a, b) => a.id.localeCompare(b.id)),
    groups: nodes
      .filter((n) => n.shape === "group")
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) =>
      `${a.from} ${a.to}`.localeCompare(`${b.from} ${b.to}`)
    ),
    notes: [
      ...notes,
      ...leftoverNotes(live, used, [
        ...nodeOf.keys(),
        ...outerOf.keys(),
        ...live.filter((e) => e.type === "arrow" || e.type === "line"),
      ]),
    ],
  };
};

const hasRole = (e: SceneElement, role: string) =>
  mermaidTag(e).role === role ||
  (role === "title" && typeof e.id === "string" && e.id.endsWith("__title"));

/** Converter ids are Mermaid ids; Excalidraw's own random ids are not used as names */
const isOwnId = (e: SceneElement) =>
  isMermaidId(e.id) && e.id.length < 20 && !isAnonymous(e);

const OPEN: Record<string, [string, string]> = {
  box: ["[", "]"],
  round: ["(", ")"],
  diamond: ["{", "}"],
  circle: ["((", "))"],
  double: ["(((", ")))"],
};

export const writeFlowchart = (graph: ReverseGraph) => {
  const lines = [graph.header];
  const emit = (parent: string | null, indent: number) => {
    for (const node of graph.nodes) {
      if ((node.parent ?? null) === parent) {
        const [open, close] = OPEN[node.shape] ?? OPEN.box;
        // Mermaid refuses an empty quoted label: a node without text (an icon
        // only) keeps its shape with a blank one
        lines.push(
          `${spaces(indent)}${node.id}${open}"${
            node.label.trim() ? quoteLabel(node.label) : " "
          }"${close}`
        );
      }
    }
    for (const group of graph.groups) {
      if ((group.parent ?? null) === parent) {
        lines.push(
          // (untitled, Mermaid would title it with its id)
          `${spaces(indent)}subgraph ${group.id}["${
            group.label ? quoteLabel(group.label) : " "
          }"]`
        );
        emit(group.id, indent + 2);
        lines.push(`${spaces(indent)}end`);
      }
    }
  };
  emit(null, 2);
  for (const edge of graph.edges) {
    const arrow =
      edge.style === "dashed"
        ? edge.head
          ? "-.->"
          : "-.-"
        : edge.style === "thick"
        ? edge.head
          ? "==>"
          : "==="
        : edge.head
        ? "-->"
        : "---";
    const label = edge.label ? `|"${quoteLabel(edge.label)}"|` : "";
    lines.push(`  ${edge.from} ${arrow}${label} ${edge.to}`);
  }
  return `${lines.join("\n")}\n`;
};
