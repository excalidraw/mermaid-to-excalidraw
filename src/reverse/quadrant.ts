import {
  area,
  bbox,
  centerX,
  centerY,
  flat,
  indexScene,
  isFilled,
  leftoverNotes,
  readOf,
  liveElements,
  textOf,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

const DEFAULT_POINT_COLOR = "#1971c2";

/**
 * How far TEXT is from where Pele puts a point's name: centred under it, or
 * beside it (left or right, vertically centred) when it would run off the plot
 * or into a neighbour, or above it. A neighbour's long name may run over a
 * point, so plain distance would hand it the wrong name.
 */
const placementError = (dot: SceneElement, text: SceneElement) => {
  const [l, t, r, b] = bbox(text);
  const [dl, dt, dr, db] = bbox(dot);
  const px = (dl + dr) / 2;
  const py = (dt + db) / 2;
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  return Math.min(
    Math.abs(cx - px) + Math.abs(t - db),
    Math.abs(cx - px) + Math.abs(b - dt),
    Math.abs(l - dr) + Math.abs(cy - py),
    Math.abs(r - dl) + Math.abs(cy - py)
  );
};
const DEFAULT_POINT_DIAMETER = 10;
const clamp01 = (v: number) =>
  Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;

/**
 * A quadrant chart: four filled rectangles (quadrant-1 top right, 2 top left,
 * 3 bottom left, 4 bottom right) holding their labels; a point is a small
 * filled ellipse named by the nearest loose text below it, and its value is
 * where its centre sits in the plot, so dragging it changes the value. Texts
 * under the plot are the x-axis, left of it the y-axis, above it the title.
 */
export const readQuadrant = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { bound } = indexScene(live);
  const used = new Set<string>();
  const quads = live.filter((e) => e.type === "rectangle" && area(e) > 2000);
  const free = live.filter((e) => e.type === "text" && !e.containerId);
  const dots = live.filter(
    (e) => e.type === "ellipse" && (e.width ?? 0) < 60 && isFilled(e)
  );
  if (!quads.length) {
    return {
      kind: "quadrant",
      header,
      nodes: [],
      edges: [],
      groups: [],
      notes: ["no quadrant rectangles"],
    };
  }
  const left = Math.min(...quads.map((q) => bbox(q)[0]));
  const top = Math.min(...quads.map((q) => bbox(q)[1]));
  const right = Math.max(...quads.map((q) => bbox(q)[2]));
  const bottom = Math.max(...quads.map((q) => bbox(q)[3]));
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;
  const meta: GraphNode[] = [];
  for (const q of quads) {
    const text = bound.get(q.id);
    if (text) {
      used.add(text.id);
      const n =
        centerX(q) > midX && centerY(q) < midY
          ? 1
          : centerY(q) < midY
          ? 2
          : centerX(q) < midX
          ? 3
          : 4;
      meta.push({
        id: `quadrant-${n}`,
        shape: "meta",
        label: flat(textOf(text)),
        members: [],
      });
    }
  }
  const points: GraphNode[] = [];
  // Names go to points closest pair first, so a crowded point can't take its
  // neighbour's name and leave it nameless
  const pairs: [number, SceneElement, SceneElement][] = [];
  for (const dot of dots) {
    for (const t of free) {
      if (!used.has(t.id)) {
        // Pele puts a name under its point, or beside it near the plot's edge
        const d = placementError(dot, t);
        if (d < 30) {
          pairs.push([d, dot, t]);
        }
      }
    }
  }
  const nameOf = new Map<SceneElement, SceneElement>();
  for (const [, dot, t] of pairs.sort((a, b) => a[0] - b[0])) {
    if (!nameOf.has(dot) && !used.has(t.id)) {
      nameOf.set(dot, t);
      used.add(t.id);
    }
  }
  for (const dot of [...dots].sort((a, b) => centerY(a) - centerY(b))) {
    const px = centerX(dot);
    const py = centerY(dot);
    const best = nameOf.get(dot);
    const name = best ? flat(textOf(best)) : `Point ${points.length + 1}`;
    const x = String(clamp01((px - left) / (right - left)));
    const y = String(clamp01((bottom - py) / (bottom - top)));
    const width = dot.width ?? DEFAULT_POINT_DIAMETER;
    const color = String(dot.backgroundColor ?? DEFAULT_POINT_COLOR);
    const style = [
      Math.abs(width - DEFAULT_POINT_DIAMETER) > 1
        ? `radius: ${Math.round(width / 2)}`
        : "",
      color.toLowerCase() !== DEFAULT_POINT_COLOR ? `color: ${color}` : "",
    ]
      .filter(Boolean)
      .join(", ");
    points.push({
      id: name,
      shape: "point",
      label: name,
      element: dot,
      members: [],
      point: [Number(x), Number(y)],
      pointStyle: style,
    });
  }
  for (const t of free) {
    if (used.has(t.id)) {
      continue;
    }
    const x = centerX(t);
    const y = centerY(t);
    const text = flat(textOf(t));
    // The title is centred above the plot; axis labels sit at the quarters of their
    // side (x-axis under or, with xAxisPosition: top, over the plot; y-axis left or right)
    const centred = Math.abs(x - midX) < (right - left) / 10;
    const id =
      y < top && centred
        ? "title"
        : y < top || y > bottom
        ? x < midX
          ? "x-low"
          : "x-high"
        : x < left || x > right
        ? y > midY
          ? "y-low"
          : "y-high"
        : null;
    if (id) {
      used.add(t.id);
      meta.push({ id, shape: "meta", label: text, members: [] });
    }
  }
  return {
    kind: "quadrant",
    header,
    nodes: points.sort((a, b) => a.id.localeCompare(b.id)),
    edges: [],
    groups: meta,
    notes: leftoverNotes(live, used, readOf(live, points, meta, quads)),
  };
};

export const writeQuadrant = (graph: ReverseGraph) => {
  const meta = (id: string) => graph.groups.find((g) => g.id === id)?.label;
  const lines = [graph.header];
  if (meta("title")) {
    lines.push(`  title ${meta("title")}`);
  }
  for (const axis of ["x", "y"]) {
    const low = meta(`${axis}-low`);
    const high = meta(`${axis}-high`);
    if (low || high) {
      lines.push(`  ${axis}-axis ${low ?? ""}${high ? ` --> ${high}` : ""}`);
    }
  }
  for (const n of [1, 2, 3, 4]) {
    if (meta(`quadrant-${n}`)) {
      lines.push(`  quadrant-${n} ${meta(`quadrant-${n}`)}`);
    }
  }
  for (const p of graph.nodes) {
    lines.push(
      `  ${p.label.replace(/:/g, "")}: [${p.point![0]}, ${p.point![1]}]${
        p.pointStyle ? ` ${p.pointStyle}` : ""
      }`
    );
  }
  return `${lines.join("\n")}\n`;
};
