import {
  bbox,
  brText,
  centerX,
  centerY,
  indexScene,
  leftoverNotes,
  readOf,
  liveElements,
  spaces,
  textOf,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

/**
 * A timeline: an axis arrow, periods (boxes with an arrow to their first event,
 * or to their dot on the axis when they have none), events (boxes the period's
 * arrows lead to, chained below it or fanned out beside it), section headers
 * (boxes spanning their periods: above them left to right, before them top to
 * bottom) and the title (loose text). Periods before the first section belong
 * to none.
 */
export const readTimeline = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const arrows = live.filter((e) => e.type === "arrow");
  const axis = arrows.find((a) => !a.startBinding && !a.endBinding);
  const vertical = axis
    ? Math.abs(axis.height ?? 0) > Math.abs(axis.width ?? 0)
    : /\bTD\b/.test(header);
  if (axis) {
    used.add(axis.id);
  }
  const boxes = live.filter((e) => e.type === "rectangle" && bound.has(e.id));
  const from = (box: SceneElement) =>
    arrows
      .filter((a) => a.startBinding?.elementId === box.id)
      .map((a) => byId.get(a.endBinding?.elementId));
  const into = new Set(
    arrows.map((a) => a.endBinding?.elementId).filter(Boolean)
  );
  // A period has arrows out and none in; its events are everything its arrows reach
  const periods = boxes.filter((b) => from(b).length > 0 && !into.has(b.id));
  const eventOf = new Set<SceneElement>();
  const eventsOf = new Map<SceneElement, SceneElement[]>();
  for (const p of periods) {
    const events: SceneElement[] = [];
    const queue = from(p);
    while (queue.length) {
      const next = queue.shift();
      if (
        next &&
        next.type === "rectangle" &&
        bound.has(next.id) &&
        !events.includes(next)
      ) {
        events.push(next);
        queue.push(...from(next));
      }
    }
    events.sort((a, b) =>
      vertical
        ? centerY(a) - centerY(b) || centerX(a) - centerX(b)
        : centerY(a) - centerY(b)
    );
    events.forEach((e) => eventOf.add(e));
    eventsOf.set(p, events);
  }
  for (const a of arrows) {
    used.add(a.id);
  }
  for (const e of live) {
    if (e.type === "ellipse") {
      used.add(e.id);
    }
  }
  const sections = boxes.filter((b) => !periods.includes(b) && !eventOf.has(b));
  const along = (e: SceneElement) => (vertical ? centerY(e) : centerX(e));
  const text = (e: SceneElement) => {
    const t = bound.get(e.id)!;
    used.add(t.id);
    return brText(textOf(t));
  };
  const sortedSections = [...sections].sort((a, b) =>
    vertical ? (a.y ?? 0) - (b.y ?? 0) : (a.x ?? 0) - (b.x ?? 0)
  );
  const groups: GraphNode[] = sortedSections.map((s, i) => ({
    id: `section${i + 1}`,
    shape: "group",
    label: text(s),
    element: s,
    members: [],
  }));
  const sectionOf = (p: SceneElement) => {
    if (vertical) {
      // The last header above the period
      let found: GraphNode | undefined;
      for (const g of groups) {
        if ((g.element!.y ?? 0) < centerY(p)) {
          found = g;
        }
      }
      return found;
    }
    return groups.find((g) => {
      const [a, , c] = bbox(g.element!);
      return a - 2 <= centerX(p) && centerX(p) <= c + 2;
    });
  };
  const taken = new Map<string, number>();
  const nodes: GraphNode[] = [...periods]
    .sort((a, b) => along(a) - along(b))
    .map((p) => {
      const label = text(p);
      const n = (taken.get(label) ?? 0) + 1;
      taken.set(label, n);
      return {
        id: n > 1 ? `${label}#${n}` : label,
        shape: "period",
        label,
        element: p,
        parent: sectionOf(p)?.id ?? null,
        members: [],
        events: eventsOf.get(p)!.map((e) => text(e)),
      };
    });
  const title = live.find(
    (e) => e.type === "text" && !e.containerId && !used.has(e.id)
  );
  if (title) {
    used.add(title.id);
  }
  return {
    kind: "timeline",
    header,
    nodes,
    edges: [],
    groups,
    notes: leftoverNotes(live, used, readOf(live, nodes, groups, eventOf)),
    title: title ? brText(textOf(title)) : undefined,
  };
};

export const writeTimeline = (graph: ReverseGraph) => {
  const lines = [graph.header];
  if (graph.title) {
    lines.push(`  title ${graph.title}`);
  }
  const period = (p: GraphNode, pad: string) =>
    lines.push(
      `${pad}${p.label}${(p.events ?? []).map((e) => ` : ${e}`).join("")}`
    );
  for (const p of graph.nodes) {
    if (!p.parent) {
      period(p, spaces(2));
    }
  }
  for (const s of graph.groups) {
    lines.push(`  section ${s.label}`);
    for (const p of graph.nodes) {
      if (p.parent === s.id) {
        period(p, spaces(4));
      }
    }
  }
  return `${lines.join("\n")}\n`;
};
