import {
  area,
  bbox,
  centerX,
  centerY,
  ends,
  flat,
  identFrom,
  indexScene,
  innermost,
  insideBox,
  leftoverNotes,
  readOf,
  liveElements,
  arrowEnd,
  textOf,
  type GraphEdge,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

const tag = (e: SceneElement) => {
  const t = e.customData?.mermaid;
  return t && typeof t === "object" ? t : {};
};

/** The side of BOX an arrow end at (x, y) touches: L, R, T or B */
const sideOf = (box: SceneElement, x: number, y: number) => {
  const [a, b, c, d] = bbox(box);
  const distances: [string, number][] = [
    ["L", Math.abs(x - a)],
    ["R", Math.abs(x - c)],
    ["T", Math.abs(y - b)],
    ["B", Math.abs(y - d)],
  ];
  return distances.sort((p, q) => p[1] - q[1])[0][0];
};

const ID = /^[A-Za-z_][\w-]*$/;

/**
 * An architecture diagram: a box holding others is a group, a box (with its
 * title as the text under it, or in it) a service, a small dot a junction;
 * arrows join them at the side they touch, heads where they point in. Icons
 * come from tags (the images in the boxes are their pictures).
 */
export const readArchitecture = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const texts = live.filter((e) => e.type === "text" && !e.containerId);
  const shapes = live.filter((e) => ["rectangle", "ellipse"].includes(e.type));
  const kindOf = (e: SceneElement) =>
    tag(e).kind ??
    (e.type === "ellipse" && (e.width ?? 0) < 30
      ? "junction"
      : shapes.some(
          (o) => o !== e && area(o) < area(e) && insideBox(bbox(o), bbox(e))
        )
      ? "group"
      : "service");
  const boxes = shapes.filter(
    (e) => tag(e).kind || e.type === "rectangle" || (e.width ?? 0) < 30
  );
  const groups = boxes.filter((b) => kindOf(b) === "group");
  const titleOf = (box: SceneElement) => {
    const t =
      bound.get(box.id) ??
      texts.find(
        (x) =>
          tag(x).box !== undefined &&
          tag(x).box === tag(box).id &&
          tag(x).role === "title"
      ) ??
      // an added service: the text just under it; an added group: the text inside at its top
      texts.find(
        (x) =>
          !used.has(x.id) &&
          (kindOf(box) === "group"
            ? insideBox(bbox(x), bbox(box)) && centerY(x) - bbox(box)[1] < 40
            : Math.abs(centerX(x) - centerX(box)) < 40 &&
              bbox(x)[1] - bbox(box)[3] >= -4 &&
              bbox(x)[1] - bbox(box)[3] < 30)
      );
    if (t) {
      used.add(t.id);
    }
    return t ? flat(textOf(t)) : undefined;
  };
  for (const box of boxes) {
    if (typeof tag(box).id === "string") {
      taken.add(tag(box).id);
    }
  }
  const nodeOf = new Map<SceneElement, GraphNode>();
  for (const box of [...boxes].sort((a, b) => area(b) - area(a))) {
    const title = kindOf(box) === "junction" ? undefined : titleOf(box);
    const id =
      typeof tag(box).id === "string"
        ? tag(box).id
        : identFrom(title, taken, kindOf(box) === "junction" ? "j" : "s");
    nodeOf.set(box, {
      id,
      shape: kindOf(box),
      label: title ?? "",
      element: box,
      members: [],
      icon: tag(box).icon ?? (kindOf(box) === "group" ? "cloud" : "server"),
    });
  }
  for (const [box, node] of nodeOf) {
    const holder = innermost(box, groups);
    node.parent = holder ? nodeOf.get(holder)?.id ?? null : null;
  }
  for (const e of live) {
    if (e.type === "image") {
      used.add(e.id);
    }
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  const targets = [...nodeOf.keys()].filter((b) => kindOf(b) !== "group");
  for (const arrow of live) {
    if (arrow.type !== "arrow" && arrow.type !== "line") {
      continue;
    }
    used.add(arrow.id);
    const from = arrowEnd(arrow, "start", targets, byId);
    const to = arrowEnd(arrow, "end", targets, byId);
    if (!from || !to || from === to) {
      notes.push("edge not joining two services or junctions");
      continue;
    }
    const [x0, y0, x1, y1] = ends(arrow);
    const f = nodeOf.get(from)!;
    const t = nodeOf.get(to)!;
    const label = bound.get(arrow.id);
    if (label) {
      used.add(label.id);
    }
    // The sides it was drawn with while it still joins the same boxes; else where it touches
    const fromSide =
      tag(arrow).fromSide && arrow.startBinding?.elementId === from.id
        ? tag(arrow).fromSide
        : sideOf(from, x0, y0);
    const toSide =
      tag(arrow).toSide && arrow.endBinding?.elementId === to.id
        ? tag(arrow).toSide
        : sideOf(to, x1, y1);
    const line =
      `${f.id}${tag(arrow).fromGroup ? "{group}" : ""}:${fromSide} ` +
      `${arrow.startArrowhead ? "<" : ""}--${arrow.endArrowhead ? ">" : ""} ` +
      `${toSide}:${t.id}${tag(arrow).toGroup ? "{group}" : ""}`;
    edges.push({
      from: f.id,
      to: t.id,
      label: label ? flat(textOf(label)) : null,
      style: "solid",
      head: !!arrow.endArrowhead,
      line,
    });
  }
  const nodes = [...nodeOf.values()];
  return {
    kind: "architecture",
    header,
    nodes: nodes
      .filter((n) => n.shape !== "group")
      .sort((a, b) => a.id.localeCompare(b.id)),
    groups: nodes.filter((n) => n.shape === "group"),
    edges: edges.sort((a, b) => a.line!.localeCompare(b.line!)),
    notes: [
      ...notes,
      ...leftoverNotes(live, used, readOf(live, nodeOf.keys())),
    ],
  };
};

const title = (label: string) => (label ? `[${label}]` : "");
const name = (id: string) => (ID.test(id) ? id : id.replace(/[^\w-]/g, "_"));

export const writeArchitecture = (graph: ReverseGraph) => {
  const lines = [graph.header];
  const inside = (n: GraphNode) => (n.parent ? ` in ${name(n.parent)}` : "");
  // Groups before what they hold
  const emitted = new Set<string>();
  const emitGroup = (g: GraphNode) => {
    if (emitted.has(g.id)) {
      return;
    }
    const parent = graph.groups.find((p) => p.id === g.parent);
    if (parent) {
      emitGroup(parent);
    }
    emitted.add(g.id);
    lines.push(`  group ${name(g.id)}(${g.icon})${title(g.label)}${inside(g)}`);
  };
  graph.groups.forEach(emitGroup);
  for (const n of graph.nodes) {
    lines.push(
      n.shape === "junction"
        ? `  junction ${name(n.id)}${inside(n)}`
        : `  service ${name(n.id)}(${n.icon})${title(n.label)}${inside(n)}`
    );
  }
  for (const e of graph.edges) {
    lines.push(`  ${e.line}`);
  }
  return `${lines.join("\n")}\n`;
};
