import {
  area,
  arrowEnd,
  bbox,
  byPosition,
  hasSuffix,
  identFrom,
  indexScene,
  innermost,
  insideBox,
  isDashed,
  isFilled,
  elementName,
  leftoverNotes,
  readOf,
  liveElements,
  loopLabel,
  mermaidTag,
  spaces,
  textOf,
  flat,
  type GraphEdge,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

/**
 * A state diagram, as the state converter draws it: a state is a rectangle
 * named by its id, a composite a rectangle with a `<id>__title` box and a
 * `<id>__divider` line, `[*]` start a small filled ellipse, `[*]` end an
 * ellipse holding another (`<id>__inner`), a note a rectangle tied to its
 * state by a dashed arrow. Pasted shapes are read by the same rules.
 */
export const readState = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const role = (e: SceneElement) => mermaidTag(e).role;
  const isTitle = (e: SceneElement) =>
    role(e) === "title" || hasSuffix(e, "__title");
  const isInner = (e: SceneElement) =>
    role(e) === "inner" || hasSuffix(e, "__inner");
  const dashedTies = (e: SceneElement) => {
    let dashed = false;
    let solid = false;
    for (const a of live) {
      if (
        a.type === "arrow" &&
        (a.startBinding?.elementId === e.id || a.endBinding?.elementId === e.id)
      ) {
        if (isDashed(a)) {
          dashed = true;
        } else {
          solid = true;
        }
      }
    }
    return dashed && !solid;
  };
  const isNote = (e: SceneElement) =>
    role(e) === "note" ||
    (typeof e.id === "string" && e.id.includes("----note-")) ||
    dashedTies(e);
  const shapes = live.filter((e) =>
    ["rectangle", "diamond", "ellipse"].includes(e.type)
  );
  const ellipses = shapes.filter((e) => e.type === "ellipse");
  const inners = ellipses.filter(
    (e) =>
      isInner(e) ||
      ellipses.some(
        (o) => o !== e && area(e) < area(o) && insideBox(bbox(e), bbox(o))
      )
  );
  const boxes = shapes.filter((e) => !isTitle(e) && !inners.includes(e));
  const groups = boxes.filter(
    (s) =>
      s.type === "rectangle" &&
      !isNote(s) &&
      boxes.some(
        (o) => o !== s && area(o) < area(s) && insideBox(bbox(o), bbox(s))
      )
  );
  const labelOf = (e: SceneElement) => {
    const text = bound.get(e.id);
    if (text) {
      used.add(text.id);
    }
    return text ? textOf(text) : undefined;
  };
  for (const box of boxes) {
    const id = mermaidTag(box).id ?? elementName(box);
    if (id) {
      taken.add(id);
    }
  }
  const nodeOf = new Map<SceneElement, GraphNode>();
  for (const box of [...boxes].sort(byPosition)) {
    const ellipse = box.type === "ellipse";
    const unlabelled = !bound.get(box.id);
    const shape = groups.includes(box)
      ? "group"
      : isNote(box)
      ? "note"
      : box.type === "diamond" && unlabelled
      ? "choice"
      : box.type === "rectangle" &&
        unlabelled &&
        isFilled(box) &&
        Math.min(box.width ?? 0, box.height ?? 0) <= 12
      ? "bar"
      : ellipse && inners.some((i) => insideBox(bbox(i), bbox(box)))
      ? "end"
      : ellipse && !bound.get(box.id) && isFilled(box)
      ? "start"
      : "state";
    const title =
      byId.get(`${box.id}__title`) ??
      shapes.find((o) => isTitle(o) && insideBox(bbox(o), bbox(box)));
    if (title) {
      used.add(title.id);
    }
    const label = labelOf(box) ?? (title ? labelOf(title) : undefined);
    const id =
      shape === "start" || shape === "end" || shape === "note"
        ? box.id
        : mermaidTag(box).id ??
          elementName(box) ??
          identFrom(label, taken, "s");
    nodeOf.set(box, {
      id,
      shape,
      label: label ?? "",
      element: box,
      members: [],
    });
  }
  // A dashed line inside a composite (not an arrow) splits it into concurrent regions
  const separators = live.filter((e) => e.type === "line" && isDashed(e));
  for (const [box, node] of nodeOf) {
    const group = innermost(box, groups);
    node.parent = group ? nodeOf.get(group)?.id ?? null : null;
    if (group) {
      const cuts = separators.filter((l) => insideBox(bbox(l), bbox(group), 3));
      cuts.forEach((l) => used.add(l.id));
      const vertical = cuts
        .filter((l) => Math.abs(l.width ?? 0) < 1)
        .map((l) => l.x ?? 0);
      const horizontal = cuts
        .filter((l) => Math.abs(l.height ?? 0) < 1)
        .map((l) => l.y ?? 0);
      const x = (bbox(box)[0] + bbox(box)[2]) / 2;
      const y = (bbox(box)[1] + bbox(box)[3]) / 2;
      node.region =
        vertical.filter((v) => v < x).length +
        horizontal.filter((h) => h < y).length;
    }
  }
  // Pseudo-states are named by where they are, so two readings of one diagram agree
  const seen = new Map<string, number>();
  for (const node of [...nodeOf.values()].sort((a, b) =>
    byPosition(a.element!, b.element!)
  )) {
    if (
      node.shape === "start" ||
      node.shape === "end" ||
      node.shape === "note"
    ) {
      const base = `${node.parent ?? "root"}${
        node.region ? `_r${node.region}` : ""
      }_${node.shape}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      node.id = n > 1 ? `${base}${n}` : base;
    }
  }
  for (const node of nodeOf.values()) {
    if (node.shape === "bar") {
      node.shape = "fork";
    }
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  const targets = [...nodeOf.keys()].filter((b) => !groups.includes(b) || true);
  for (const arrow of live) {
    if (
      (arrow.type !== "arrow" && arrow.type !== "line") ||
      hasSuffix(arrow, "__divider") ||
      role(arrow) === "divider" ||
      separators.includes(arrow)
    ) {
      continue;
    }
    const from = arrowEnd(arrow, "start", targets, byId);
    const to = arrowEnd(arrow, "end", targets, byId);
    const fromNode = from && nodeOf.get(from);
    const toNode = to && nodeOf.get(to);
    // A transition to itself carries its label as loose text by its loop
    let label = labelOf(arrow);
    if (!label && fromNode && fromNode === toNode) {
      const text = loopLabel(
        arrow,
        live.filter((e) => e.type === "text" && !e.containerId),
        used
      );
      if (text) {
        used.add(text.id);
        label = textOf(text);
      }
    }
    if (
      fromNode &&
      toNode &&
      (fromNode !== toNode || fromNode.shape === "state")
    ) {
      const note =
        toNode.shape === "note"
          ? toNode
          : fromNode.shape === "note"
          ? fromNode
          : undefined;
      if (note) {
        const target = note === toNode ? fromNode : toNode;
        edges.push({
          from: target.id,
          to: note.id,
          style: "note",
          head: false,
          label:
            (note.element!.x ?? 0) < (target.element!.x ?? 0)
              ? "left"
              : "right",
        });
      } else {
        edges.push({
          from: fromNode.id,
          to: toNode.id,
          label: label || null,
          style: "solid",
          head: true,
        });
      }
    } else {
      notes.push(
        `${arrow.type} not connected at both ends${
          label ? ` (label ${JSON.stringify(label)})` : ""
        }`
      );
    }
  }
  const nodes = [...nodeOf.values()];
  // A bar with more ways out than in is a fork, else a join
  for (const node of nodes) {
    if (node.shape === "fork") {
      const out = edges.filter((e) => e.from === node.id).length;
      const into = edges.filter((e) => e.to === node.id).length;
      node.shape = out > into ? "fork" : "join";
    }
  }
  for (const node of nodes) {
    if (node.shape === "note" && !edges.some((e) => e.to === node.id)) {
      notes.push(`note not attached to a state: ${JSON.stringify(node.label)}`);
    }
  }
  const display = (id: string) => {
    const node = nodes.find((n) => n.id === id);
    return node && (node.shape === "start" || node.shape === "end")
      ? "[*]"
      : id;
  };
  return {
    kind: "state",
    header,
    nodes: nodes
      .filter((n) => n.shape !== "group")
      .sort((a, b) => a.id.localeCompare(b.id)),
    groups: nodes
      .filter((n) => n.shape === "group")
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) =>
      `${display(a.from)} ${display(a.to)}`.localeCompare(
        `${display(b.from)} ${display(b.to)}`
      )
    ),
    notes: [
      ...notes,
      ...leftoverNotes(
        live,
        used,
        readOf(
          live,
          nodeOf.keys(),
          inners,
          live.filter((e) => e.type === "line" && !separators.includes(e))
        )
      ),
    ],
  };
};

export const writeState = (graph: ReverseGraph) => {
  const all = new Map([...graph.nodes, ...graph.groups].map((n) => [n.id, n]));
  const parentOf = (id: string) => all.get(id)?.parent ?? null;
  const pseudo = (id: string) => {
    const node = all.get(id);
    return !!node && (node.shape === "start" || node.shape === "end");
  };
  const ref = (id: string) => (pseudo(id) ? "[*]" : id);
  const edgeParent = (edge: GraphEdge) =>
    pseudo(edge.from)
      ? parentOf(edge.from)
      : pseudo(edge.to)
      ? parentOf(edge.to)
      : parentOf(edge.from) === parentOf(edge.to)
      ? parentOf(edge.from)
      : null;
  const lines = [graph.header];
  const regionOf = (id: string) => all.get(id)?.region ?? 0;
  const edgeRegion = (edge: GraphEdge) =>
    pseudo(edge.from)
      ? regionOf(edge.from)
      : regionOf(edge.to) || regionOf(edge.from);
  const emit = (parent: string | null, indent: number) => {
    const pad = spaces(indent);
    const regions = parent
      ? Math.max(
          0,
          ...[...all.values()]
            .filter((n) => n.parent === parent)
            .map((n) => n.region ?? 0)
        )
      : 0;
    for (let region = 0; region <= regions; region++) {
      if (region > 0) {
        lines.push(`${pad}--`);
      }
      emitRegion(parent, pad, indent, region, regions > 0);
    }
  };
  const emitRegion = (
    parent: string | null,
    pad: string,
    indent: number,
    region: number,
    split: boolean
  ) => {
    const inRegion = (n: { region?: number }) =>
      !split || (n.region ?? 0) === region;
    for (const node of graph.nodes) {
      if ((node.parent ?? null) === parent && inRegion(node)) {
        if (
          node.shape === "choice" ||
          node.shape === "fork" ||
          node.shape === "join"
        ) {
          lines.push(`${pad}state ${node.id} <<${node.shape}>>`);
        } else if (
          node.shape === "state" &&
          flat(node.label) &&
          flat(node.label) !== node.id
        ) {
          lines.push(`${pad}state "${flat(node.label)}" as ${node.id}`);
        } else if (
          node.shape === "state" &&
          // (an edge outside its composite would not put it there)
          !graph.edges.some(
            (e) =>
              (e.from === node.id || e.to === node.id) &&
              edgeParent(e) === parent
          )
        ) {
          lines.push(`${pad}${node.id}`);
        }
      }
    }
    for (const group of graph.groups) {
      if ((group.parent ?? null) === parent && inRegion(group)) {
        if (flat(group.label) !== group.id) {
          lines.push(`${pad}state "${flat(group.label)}" as ${group.id}`);
        }
        lines.push(`${pad}state ${group.id} {`);
        emit(group.id, indent + 2);
        lines.push(`${pad}}`);
      }
    }
    for (const edge of graph.edges) {
      if (
        edge.style !== "note" &&
        edgeParent(edge) === parent &&
        (!split || edgeRegion(edge) === region)
      ) {
        const label = flat(edge.label);
        lines.push(
          `${pad}${ref(edge.from)} --> ${ref(edge.to)}${
            label ? ` : ${label}` : ""
          }`
        );
      }
    }
    for (const edge of graph.edges) {
      if (
        edge.style === "note" &&
        parentOf(edge.from) === parent &&
        (!split || regionOf(edge.from) === region)
      ) {
        const text = all.get(edge.to)?.label ?? "";
        if (text.includes("\n")) {
          lines.push(`${pad}note ${edge.label} of ${edge.from}`);
          for (const line of text.split("\n")) {
            lines.push(`${pad}  ${line}`);
          }
          lines.push(`${pad}end note`);
        } else {
          lines.push(`${pad}note ${edge.label} of ${edge.from} : ${text}`);
        }
      }
    }
  };
  emit(null, 2);
  return `${lines.join("\n")}\n`;
};
