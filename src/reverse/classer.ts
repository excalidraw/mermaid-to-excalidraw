import {
  area,
  arrowEnd,
  bbox,
  hasSuffix,
  innermost,
  centerX,
  centerY,
  ends,
  brText,
  flat,
  identFrom,
  indexScene,
  insideBox,
  isAnonymous,
  isDashed,
  leftoverNotes,
  linesIn,
  readOf,
  liveElements,
  loopLabel,
  mermaidTag,
  textOf,
  type GraphEdge,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

const METHOD = "~method~";
const ANNOTATION = /^«(.*)»$/;

const looseTexts = (live: readonly SceneElement[]) =>
  live.filter((e) => e.type === "text" && !e.containerId);

/** Boxes that hold a bound name: classes and entities */
const namedBoxes = (
  live: readonly SceneElement[],
  bound: Map<string, SceneElement>
) => live.filter((e) => e.type === "rectangle" && bound.has(e.id));

const classHead = (head: string | null | undefined, side: "left" | "right") => {
  switch (head) {
    case "triangle_outline":
      return side === "left" ? "<|" : "|>";
    case "diamond":
      return "*";
    case "diamond_outline":
      return "o";
    case "arrow":
    case "triangle":
      return side === "left" ? "<" : ">";
    default:
      return "";
  }
};

/** The converter writes `m(a) Ret` as `m(a) : Ret` */
const methodText = (text: string) => text.replace(/\) : /, ") ");

/**
 * A class diagram: a class is a rectangle with its name as bound text and its
 * members as texts inside it, divider lines splitting name, attributes and
 * methods. A relation is an arrow whose heads give its kind (hollow triangle
 * inheritance, filled diamond composition, hollow diamond aggregation, arrow
 * association) and dotted the `..` form; short texts near its ends are the
 * cardinalities.
 */
export const readClass = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const dividers = live.filter(
    (e) => e.type === "line" && Math.abs(e.height ?? 0) < 1
  );
  const free = looseTexts(live);
  // A class is a rectangle with its name bound to it, or (annotated classes) a
  // rectangle split by dividers whose name is the loose text above the first one
  // Its own dividers span the box; a namespace is a rectangle around classes
  const ownDividers = (e: SceneElement) =>
    dividers.filter(
      (l) =>
        insideBox(bbox(l), bbox(e), 3) &&
        Math.abs((l.width ?? 0) - (e.width ?? 0)) < 3
    );
  const isTitle = (e: SceneElement) =>
    mermaidTag(e).role === "title" || hasSuffix(e, "__namespace_title");
  const candidates = live.filter(
    (e) =>
      e.type === "rectangle" &&
      !isTitle(e) &&
      (bound.has(e.id) || ownDividers(e).length > 0)
  );
  const namespaces = live.filter(
    (e) =>
      e.type === "rectangle" &&
      !isTitle(e) &&
      (mermaidTag(e).role === "namespace" ||
        hasSuffix(e, "__namespace") ||
        candidates.some(
          (o) => o !== e && area(o) < area(e) && insideBox(bbox(o), bbox(e))
        ))
  );
  const boxes = candidates.filter((e) => !namespaces.includes(e));
  const groups: GraphNode[] = namespaces.map((ns) => {
    const title = live.find((t) => isTitle(t) && insideBox(bbox(t), bbox(ns)));
    const text = title ? bound.get(title.id) : bound.get(ns.id);
    if (title) {
      used.add(title.id);
    }
    if (text) {
      used.add(text.id);
    }
    const name =
      flat(textOf(text)) ||
      /^(.+)__namespace$/.exec(String(ns.id))?.[1] ||
      "Namespace";
    return { id: name, shape: "group", label: name, element: ns, members: [] };
  });
  const nameTextOf = (box: SceneElement) => {
    const text = bound.get(box.id);
    if (text) {
      return text;
    }
    const first = Math.min(
      ...dividers
        .filter((l) => insideBox(bbox(l), bbox(box), 3))
        .map((l) => l.y ?? 0)
    );
    return free
      .filter(
        (t) =>
          insideBox(bbox(t), bbox(box)) &&
          centerY(t) < first &&
          !/^«.*»$/.test(textOf(t))
      )
      .sort((a, b) => (b.y ?? 0) - (a.y ?? 0))[0];
  };
  const nodeOf = new Map<SceneElement, GraphNode>();
  for (const box of boxes) {
    const id = mermaidTag(box).id ?? (isConverterId(box) ? box.id : undefined);
    if (id) {
      taken.add(id);
    }
  }
  for (const box of boxes) {
    const nameText = nameTextOf(box);
    if (nameText) {
      used.add(nameText.id);
    }
    const name = textOf(nameText);
    const id =
      mermaidTag(box).id ??
      (isConverterId(box) ? box.id : identFrom(name, taken, "C"));
    const lines = dividers
      .filter((l) => insideBox(bbox(l), bbox(box), 3))
      .map((l) => l.y as number)
      .sort((a, b) => a - b);
    const members = free
      .filter((t) => t !== nameText && insideBox(bbox(t), bbox(box)))
      .sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
    members.forEach((m) => used.add(m.id));
    const holder = innermost(box, namespaces);
    nodeOf.set(box, {
      id,
      parent: holder ? groups[namespaces.indexOf(holder)].id : null,
      shape: "class",
      label: name,
      element: box,
      members: members.map((m) => {
        const text = flat(textOf(m));
        const annotation = ANNOTATION.exec(text);
        if (annotation) {
          return `<<${annotation[1]}>>`;
        }
        return (lines[1] !== undefined && centerY(m) > lines[1]) ||
          text.includes("(")
          ? `${METHOD}${methodText(text)}`
          : text;
      }),
    });
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  const targets = [...nodeOf.keys()];
  // First each relation's ends and label (a self-relation's label is loose text by its loop)
  const relations: {
    arrow: SceneElement;
    from: SceneElement;
    to: SceneElement;
    label: string;
  }[] = [];
  for (const arrow of live) {
    if (arrow.type !== "arrow") {
      continue;
    }
    const from = arrowEnd(arrow, "start", targets, byId);
    const to = arrowEnd(arrow, "end", targets, byId);
    if (!from || !to) {
      notes.push("arrow not connected at both ends");
      continue;
    }
    const labelText =
      bound.get(arrow.id) ??
      (from === to ? loopLabel(arrow, free, used) : undefined);
    if (labelText) {
      used.add(labelText.id);
    }
    relations.push({ arrow, from, to, label: flat(textOf(labelText)) });
  }
  // Then the cardinalities: short texts by an arrow's ends, closest pair first, so
  // two relations ending at one class don't take each other's
  const cardinality = new Map<string, string>();
  const pairs: [number, string, SceneElement][] = [];
  for (const { arrow } of relations) {
    const [x0, y0, x1, y1] = ends(arrow);
    for (const t of free) {
      if (!used.has(t.id) && textOf(t).length <= 6) {
        for (const [side, px, py] of [
          ["start", x0, y0],
          ["end", x1, y1],
        ] as const) {
          const d = Math.abs(centerX(t) - px) + Math.abs(centerY(t) - py);
          if (d < 45) {
            pairs.push([d, `${arrow.id}:${side}`, t]);
          }
        }
      }
    }
  }
  for (const [, key, t] of pairs.sort((p, q) => p[0] - q[0])) {
    if (!cardinality.has(key) && !used.has(t.id)) {
      cardinality.set(key, textOf(t));
      used.add(t.id);
    }
  }
  for (const { arrow, from, to, label } of relations) {
    const startCard = cardinality.get(`${arrow.id}:start`);
    const endCard = cardinality.get(`${arrow.id}:end`);
    const f = nodeOf.get(from)!.id;
    const t = nodeOf.get(to)!.id;
    const line =
      `${f}${startCard ? ` "${startCard}"` : ""} ` +
      `${classHead(arrow.startArrowhead, "left")}${
        isDashed(arrow) ? ".." : "--"
      }${classHead(arrow.endArrowhead, "right")}` +
      `${endCard ? ` "${endCard}"` : ""} ${t}${label ? ` : ${label}` : ""}`;
    edges.push({
      from: f,
      to: t,
      label: label || null,
      style: isDashed(arrow) ? "dashed" : "solid",
      head: !!arrow.endArrowhead,
      line,
    });
  }
  return {
    kind: "class",
    header,
    nodes: [...nodeOf.values()].sort((a, b) => a.id.localeCompare(b.id)),
    groups: groups.sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.line!.localeCompare(b.line!)),
    notes: [
      ...notes,
      ...leftoverNotes(
        live,
        used,
        readOf(live, nodeOf.keys(), groups, linesIn(live, nodeOf.keys()))
      ),
    ],
  };
};

export const writeClass = (graph: ReverseGraph) => {
  const lines = [graph.header];
  const emit = (node: GraphNode, pad: string) => {
    if (flat(node.label) && flat(node.label) !== node.id) {
      lines.push(`${pad}class ${node.id}["${flat(node.label)}"]`);
    }
    if (node.members.length) {
      lines.push(`${pad}class ${node.id} {`);
      for (const member of node.members) {
        lines.push(
          `${pad}  ${
            member.startsWith(METHOD) ? member.slice(METHOD.length) : member
          }`
        );
      }
      lines.push(`${pad}}`);
    } else {
      lines.push(`${pad}class ${node.id}`);
    }
  };
  for (const node of graph.nodes) {
    if (!node.parent) {
      emit(node, "  ");
    }
  }
  for (const ns of graph.groups) {
    lines.push(`  namespace ${ns.id} {`);
    for (const node of graph.nodes) {
      if (node.parent === ns.id) {
        emit(node, "    ");
      }
    }
    lines.push("  }");
  }
  for (const edge of graph.edges) {
    lines.push(`  ${edge.line}`);
  }
  return `${lines.join("\n")}\n`;
};

const erHead = (head: string | null | undefined, side: "left" | "right") => {
  const h = head ?? "";
  if (h.includes("exactly_one") || h === "crowfoot_one") {
    return "||";
  }
  if (h.includes("zero_or_one")) {
    return side === "left" ? "|o" : "o|";
  }
  if (h.includes("zero_or_many")) {
    return side === "left" ? "}o" : "o{";
  }
  if (h.includes("one_or_many") || h === "crowfoot_many") {
    return side === "left" ? "}|" : "|{";
  }
  return "||";
};

const KEYS = /^(PK|FK|UK)(\s*,\s*(PK|FK|UK))*$/;

/**
 * An ER diagram: an entity is a rectangle (`entity-NAME-n`) with its name as
 * bound text and a row of texts per attribute (type, name, keys, comment). A
 * relationship is an arrow with cardinality heads; dashed is non-identifying.
 */
export const readER = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const free = looseTexts(live);
  const nodeOf = new Map<SceneElement, GraphNode>();
  for (const box of namedBoxes(live, bound)) {
    const nameText = bound.get(box.id)!;
    used.add(nameText.id);
    const name = brText(textOf(nameText));
    // The converter names an entity box entity-<name>-<n>; an alias keeps its name there
    const fromId = isAnonymous(box)
      ? undefined
      : /^entity-(.+)-\d+$/.exec(String(box.id))?.[1];
    let id = mermaidTag(box).id ?? fromId ?? name;
    if (!id || taken.has(id)) {
      id = identFrom(name, taken, "E");
    }
    taken.add(id);
    const rows: SceneElement[][] = [];
    for (const cell of free
      .filter((t) => insideBox(bbox(t), bbox(box)))
      .sort((a, b) => centerY(a) - centerY(b))) {
      used.add(cell.id);
      // A row is the texts beside each other; a wrapped comment is taller than the rest
      const [, top, , bottom] = bbox(cell);
      const row = rows.find((r) => {
        const [, rTop, , rBottom] = bbox(r[0]);
        return Math.min(bottom, rBottom) - Math.max(top, rTop) > 4;
      });
      if (row) {
        row.push(cell);
      } else {
        rows.push([cell]);
      }
    }
    const members = rows.map((row) => {
      const parts = row
        .sort((a, b) => centerX(a) - centerX(b))
        .map((c) => brText(textOf(c)));
      const rest = parts.slice(2);
      const keys = rest.filter((p) => KEYS.test(p));
      const comment = rest.filter((p) => !KEYS.test(p));
      return [
        ...parts.slice(0, 2),
        ...(keys.length ? [keys.join(",")] : []),
        ...(comment.length ? [`"${comment.join(" ")}"`] : []),
      ].join(" ");
    });
    nodeOf.set(box, {
      id,
      shape: "entity",
      label: name,
      element: box,
      members,
    });
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  const targets = [...nodeOf.keys()];
  for (const arrow of live) {
    if (arrow.type !== "arrow") {
      continue;
    }
    const from = arrowEnd(arrow, "start", targets, byId);
    const to = arrowEnd(arrow, "end", targets, byId);
    if (!from || !to) {
      notes.push("relationship arrow not connected at both ends");
      continue;
    }
    const labelText =
      bound.get(arrow.id) ??
      (from === to ? loopLabel(arrow, free, used) : undefined);
    if (labelText) {
      used.add(labelText.id);
    }
    const label = brText(textOf(labelText));
    const f = nodeOf.get(from)!.id;
    const t = nodeOf.get(to)!.id;
    const line = `${erRef(f)} ${erHead(arrow.startArrowhead, "left")}${
      isDashed(arrow) ? ".." : "--"
    }${erHead(arrow.endArrowhead, "right")} ${erRef(t)} : ${
      /^[A-Za-z0-9_-]+$/.test(label) ? label : `"${label}"`
    }`;
    edges.push({
      from: f,
      to: t,
      label: label || null,
      style: isDashed(arrow) ? "dashed" : "solid",
      head: true,
      line,
    });
  }
  return {
    kind: "er",
    header,
    nodes: [...nodeOf.values()].sort((a, b) => a.id.localeCompare(b.id)),
    groups: [],
    edges: edges.sort((a, b) => a.line!.localeCompare(b.line!)),
    notes: [
      ...notes,
      ...leftoverNotes(
        live,
        used,
        readOf(live, nodeOf.keys(), linesIn(live, nodeOf.keys()))
      ),
    ],
  };
};

/** An entity name as Mermaid takes it: bare, or quoted when it has spaces or symbols */
const erRef = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name) ? name : `"${name}"`;

export const writeER = (graph: ReverseGraph) => {
  const lines = [graph.header];
  for (const edge of graph.edges) {
    lines.push(`  ${edge.line}`);
  }
  for (const node of graph.nodes) {
    const alias =
      brText(node.label) && brText(node.label) !== node.id
        ? `["${brText(node.label)}"]`
        : "";
    const related = graph.edges.some(
      (e) => e.from === node.id || e.to === node.id
    );
    if (node.members.length) {
      lines.push(`  ${erRef(node.id)}${alias} {`);
      for (const member of node.members) {
        lines.push(`    ${member}`);
      }
      lines.push("  }");
    } else if (alias || !related) {
      lines.push(`  ${erRef(node.id)}${alias}`);
    }
  }
  return `${lines.join("\n")}\n`;
};

const isConverterId = (e: SceneElement) =>
  typeof e.id === "string" &&
  /^[A-Za-z][A-Za-z0-9_]*$/.test(e.id) &&
  e.id.length < 20 &&
  !isAnonymous(e);
