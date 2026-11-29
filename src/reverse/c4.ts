import {
  area,
  arrowEnd,
  bbox,
  centerY,
  identFrom,
  indexScene,
  innermost,
  insideBox,
  isSelfLoop,
  leftoverNotes,
  readOf,
  liveElements,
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

/** Pele's kind -> the macro declaring it: `system_db` -> `SystemDb`, `external_container` -> `Container_Ext` */
const macroOf = (kind: string) => {
  const external = kind.startsWith("external_");
  const base = kind
    .replace(/^external_/, "")
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
  return `${base || "System"}${external ? "_Ext" : ""}`;
};

const BOUNDARIES: Record<string, string> = {
  ENTERPRISE: "Enterprise_Boundary",
  SYSTEM: "System_Boundary",
  CONTAINER: "Container_Boundary",
};

const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;

/** A label's lines: «stereotype», name, [technology], description */
const parseLabel = (text: string) => {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const body = /^«.*»$/.test(lines[0] ?? "") ? lines.slice(1) : lines;
  const [name = "", ...rest] = body;
  const techn = rest.find((l) => /^\[.*\]$/.test(l));
  return {
    name,
    techn: techn ? techn.slice(1, -1) : undefined,
    descr: rest.filter((l) => l !== techn).join(" ") || undefined,
  };
};

/**
 * A C4 diagram: labelled boxes are people, systems, containers and components
 * (their kind from their tag, external ones dashed), dashed boxes around them
 * boundaries, arrows between them relationships (name and [technology] their
 * label; heads at both ends BiRel).
 */
export const readC4 = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const texts = live.filter((e) => e.type === "text" && !e.containerId);
  const rects = live.filter((e) => e.type === "rectangle");
  const shapes = rects.filter(
    (e) => tag(e).kind !== "boundary" && bound.has(e.id)
  );
  const boundaries = rects.filter(
    (e) =>
      tag(e).kind === "boundary" ||
      (!shapes.includes(e) &&
        shapes.some((s) => area(s) < area(e) && insideBox(bbox(s), bbox(e))))
  );
  for (const e of [...shapes, ...boundaries]) {
    if (typeof tag(e).id === "string") {
      taken.add(tag(e).id);
    }
  }
  for (const head of live) {
    if (head.type === "ellipse" && tag(head).role === "head") {
      used.add(head.id);
    }
  }
  const groups: GraphNode[] = boundaries.map((b) => {
    const title =
      texts.find(
        (t) =>
          tag(t).role === "title" &&
          tag(t).box !== undefined &&
          tag(t).box === tag(b).id
      ) ??
      texts.find(
        (t) =>
          !used.has(t.id) &&
          insideBox(bbox(t), bbox(b)) &&
          centerY(t) - bbox(b)[1] < 50
      );
    if (title) {
      used.add(title.id);
    }
    const lines = textOf(title)
      .split("\n")
      .map((l) => l.trim());
    const typeLine = lines.find((l) => /^\[.*\]$/.test(l));
    const label = lines.filter((l) => l && l !== typeLine).join(" ");
    const id =
      typeof tag(b).id === "string" ? tag(b).id : identFrom(label, taken, "b");
    return {
      id,
      shape: "boundary",
      label,
      element: b,
      members: [],
      boundaryType: typeLine ? typeLine.slice(1, -1) : tag(b).type ?? "SYSTEM",
    };
  });
  const nodes: GraphNode[] = shapes.map((s) => {
    const text = bound.get(s.id)!;
    used.add(text.id);
    const { name, techn, descr } = parseLabel(textOf(text));
    const id =
      typeof tag(s).id === "string" ? tag(s).id : identFrom(name, taken, "s");
    return {
      id,
      shape:
        tag(s).kind ??
        (s.strokeStyle === "dashed" ? "external_system" : "system"),
      label: name,
      element: s,
      members: [],
      technology: techn ?? "",
      description: descr ?? "",
    };
  });
  for (const node of [...nodes, ...groups]) {
    const holder = innermost(
      node.element!,
      boundaries.filter((b) => b !== node.element)
    );
    node.parent = holder ? groups[boundaries.indexOf(holder)].id : null;
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  for (const arrow of live) {
    if (arrow.type !== "arrow") {
      continue;
    }
    const from = arrowEnd(arrow, "start", shapes, byId);
    const to = arrowEnd(arrow, "end", shapes, byId);
    const labelText = bound.get(arrow.id);
    if (labelText) {
      used.add(labelText.id);
    }
    if (!from || !to || (from === to && !isSelfLoop(arrow, from))) {
      notes.push("relationship not joining two elements");
      continue;
    }
    const f = nodes[shapes.indexOf(from)].id;
    const t = nodes[shapes.indexOf(to)].id;
    const lines = textOf(labelText)
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const techn = lines.find((l) => /^\[.*\]$/.test(l));
    const label = lines.filter((l) => l !== techn).join(" ");
    const both = !!arrow.startArrowhead && !!arrow.endArrowhead;
    const type = both
      ? "birel"
      : tag(arrow).type && tag(arrow).type !== "birel"
      ? tag(arrow).type
      : "rel";
    const macro =
      type === "birel"
        ? "BiRel"
        : type
            .replace(/^rel/, "Rel")
            .replace(/_(\w)/, (_: string, c: string) => `_${c.toUpperCase()}`);
    const args = [f, t, quote(label)];
    if (techn || tag(arrow).descr) {
      args.push(quote(techn ? techn.slice(1, -1) : ""));
    }
    if (tag(arrow).descr) {
      args.push(quote(tag(arrow).descr));
    }
    edges.push({
      from: f,
      to: t,
      label,
      style: "solid",
      head: true,
      line: `${macro}(${args.join(", ")})`,
    });
  }
  // (a boundary's title, read above, is not the diagram's)
  const title = texts.find(
    (t) => tag(t).role === "title" && !tag(t).box && !used.has(t.id)
  );
  if (title) {
    used.add(title.id);
  }
  return {
    kind: "c4",
    header,
    nodes,
    groups,
    edges,
    notes: [
      ...notes,
      ...leftoverNotes(live, used, readOf(live, nodes, groups)),
    ],
    title: title ? textOf(title).trim() : undefined,
  };
};

export const writeC4 = (graph: ReverseGraph) => {
  const lines = [graph.header];
  if (graph.title) {
    lines.push(`  title ${graph.title}`);
  }
  const emit = (parent: string | null, pad: string) => {
    for (const n of graph.nodes.filter((x) => (x.parent ?? null) === parent)) {
      const techn = n.technology ?? "";
      const descr = n.description ?? "";
      const container = /container|component/.test(n.shape);
      const args = [n.id, quote(n.label)];
      if (container) {
        args.push(quote(techn));
      }
      if (descr || (!container && techn)) {
        args.push(quote(descr));
      }
      lines.push(`${pad}${macroOf(n.shape)}(${args.join(", ")})`);
    }
    for (const b of graph.groups.filter((x) => (x.parent ?? null) === parent)) {
      const type = b.boundaryType ?? "SYSTEM";
      const macro = BOUNDARIES[type];
      lines.push(
        `${pad}${
          macro
            ? `${macro}(${b.id}, ${quote(b.label)})`
            : `Boundary(${b.id}, ${quote(b.label)}, ${quote(type)})`
        } {`
      );
      emit(b.id, `${pad}  `);
      lines.push(`${pad}}`);
    }
  };
  emit(null, "  ");
  for (const e of graph.edges) {
    lines.push(`  ${e.line}`);
  }
  return `${lines.join("\n")}\n`;
};
