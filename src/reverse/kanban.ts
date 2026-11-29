import {
  area,
  bbox,
  centerX,
  centerY,
  flat,
  identFrom,
  indexScene,
  innermost,
  insideBox,
  leftoverNotes,
  readOf,
  liveElements,
  textOf,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

const tag = (e: SceneElement) => {
  const t = e.customData?.mermaid;
  return t && typeof t === "object" ? t : {};
};

// A card's outline color -> its priority (recoloring a card reprioritizes it)
const PRIORITIES: Record<string, string> = {
  "#c92a2a": "Very High",
  "#e03131": "High",
  "#1971c2": "Low",
  "#74c0fc": "Very Low",
};

const q = (value: string) => `'${value.replace(/'/g, "’")}'`;

/**
 * A kanban board: big boxes are columns (titled by the text at their top), the
 * boxes with text inside them are cards, in the column they're in, top to
 * bottom. Moving a card moves it to that column. Its ticket and assignee come
 * from its tag, its priority from its outline color.
 */
export const readKanban = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const rects = live.filter((e) => e.type === "rectangle");
  const cards = rects.filter(
    (e) =>
      tag(e).kind === "card" || (bound.has(e.id) && tag(e).kind !== "column")
  );
  const columns = rects.filter(
    (e) =>
      tag(e).kind === "column" ||
      (!cards.includes(e) &&
        cards.some((c) => area(c) < area(e) && insideBox(bbox(c), bbox(e))))
  );
  const texts = live.filter((e) => e.type === "text" && !e.containerId);
  [...columns, ...cards].forEach((e) => {
    if (typeof tag(e).id === "string") {
      taken.add(tag(e).id);
    }
  });
  const groupOf = new Map<SceneElement, GraphNode>();
  const groups: GraphNode[] = [...columns]
    .sort((a, b) => centerX(a) - centerX(b))
    .map((column) => {
      const title =
        texts.find(
          (t) =>
            tag(t).role === "title" &&
            tag(t).box !== undefined &&
            tag(t).box === tag(column).id
        ) ??
        texts.find(
          (t) =>
            !used.has(t.id) &&
            insideBox(bbox(t), bbox(column)) &&
            centerY(t) - bbox(column)[1] < 40
        );
      if (title) {
        used.add(title.id);
      }
      const label = flat(textOf(title));
      const id =
        typeof tag(column).id === "string"
          ? tag(column).id
          : identFrom(label, taken, "column");
      const group: GraphNode = {
        id,
        shape: "column",
        label,
        element: column,
        members: [],
      };
      groupOf.set(column, group);
      return group;
    });
  const nodes: GraphNode[] = [...cards]
    .sort((a, b) => centerY(a) - centerY(b))
    .map((card) => {
      const text = bound.get(card.id);
      if (text) {
        used.add(text.id);
      }
      for (const meta of texts) {
        if (tag(meta).role === "meta" && tag(meta).box === tag(card).id) {
          used.add(meta.id);
        }
      }
      const label = flat(textOf(text));
      const id =
        typeof tag(card).id === "string"
          ? tag(card).id
          : identFrom(label, taken, "card");
      const column = innermost(card, columns);
      const priority = PRIORITIES[String(card.strokeColor ?? "").toLowerCase()];
      const meta = [
        tag(card).ticket ? `ticket: ${tag(card).ticket}` : "",
        priority ? `priority: ${q(priority)}` : "",
        tag(card).assigned ? `assigned: ${q(tag(card).assigned)}` : "",
      ].filter(Boolean);
      return {
        id,
        shape: "card",
        label,
        element: card,
        parent: column ? groupOf.get(column)?.id ?? null : null,
        members: [],
        metadata: meta,
      };
    });
  const notes = nodes
    .filter((n) => !n.parent)
    .map((n) => `card ${JSON.stringify(n.label)} is in no column`);
  return {
    kind: "kanban",
    header,
    nodes,
    edges: [],
    groups: groups.sort((a, b) => centerX(a.element!) - centerX(b.element!)),
    notes: [
      ...notes,
      ...leftoverNotes(live, used, readOf(live, nodes, groups)),
    ],
  };
};

export const writeKanban = (graph: ReverseGraph) => {
  const lines = [graph.header];
  for (const column of graph.groups) {
    lines.push(`  ${column.id}[${column.label}]`);
    for (const card of graph.nodes.filter((n) => n.parent === column.id)) {
      lines.push(
        `    ${card.id}[${card.label}]${
          card.metadata?.length ? `@{ ${card.metadata.join(", ")} }` : ""
        }`
      );
    }
  }
  return `${lines.join("\n")}\n`;
};
