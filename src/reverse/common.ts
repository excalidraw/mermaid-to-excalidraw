/**
 * Shared reading of an Excalidraw scene for `excalidrawToMermaid`.
 *
 * The readers take the elements this package's converters produce, and
 * elements a user adds by copying, pasting or drawing them. They trust
 * `customData.mermaid` tags first (see `../metadata.ts`), then the ids the
 * converters give elements, then geometry, because Excalidraw gives pasted
 * elements fresh ids. `normalizeScene` runs first: a tag copied with an
 * element keeps no names, and of two elements tagged with the same name and
 * role only the first keeps it.
 */
import { readMermaidMetadata } from "../metadata.js";

// Scene elements are read loosely: only the fields named here are used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SceneElement = Record<string, any>;

export type ReverseKind =
  | "flowchart"
  | "state"
  | "class"
  | "er"
  | "sequence"
  | "quadrant"
  | "timeline"
  | "mindmap"
  | "requirement"
  | "architecture"
  | "kanban"
  | "c4";

/** Where something read from a scene stands in the definition it was made from */
export interface SourceRef {
  /** The 0-based lines of the definition that declare or mention it */
  lines: number[];
}

export interface GraphNode {
  id: string;
  shape: string;
  label: string;
  element?: SceneElement;
  /** The id of the group (subgraph, composite state) holding it */
  parent?: string | null;
  /** Concurrent region within its parent (state diagrams), from 0 */
  region?: number;
  /** The lines of its body: class members, entity columns, requirement fields */
  members: string[];
  /** A timeline period's events */
  events?: string[];
  /** The icon of a mindmap node or an architecture service or group */
  icon?: string;
  /** A quadrant point's position, each from 0 to 1, and its style */
  point?: [number, number];
  pointStyle?: string;
  /** The fill of a sequence diagram's participant box */
  fill?: string;
  /** A C4 element's technology and description; a C4 boundary's type */
  technology?: string;
  description?: string;
  boundaryType?: string;
  /** A kanban card's metadata, `key: value` each */
  metadata?: string[];
  /** Where it stands in the definition, when one was given */
  source?: SourceRef;
}

/** One event of a sequence diagram, in order */
export type SequenceEvent =
  | { type: "message"; from: string; to: string; arrow: string; text: string }
  | {
      type: "note";
      placement: "over" | "left of" | "right of";
      actors: string[];
      text: string;
    }
  /** `alt`, `loop`, `opt`, `par`, `critical`, `break`, `rect` and what follows it */
  | { type: "block"; keyword: string; condition: string }
  /** `else`, `and`, `option` */
  | { type: "branch"; keyword: string; condition: string }
  | { type: "end" }
  | { type: "activate" | "deactivate"; actor: string }
  | {
      type: "create";
      actor: string;
      as: "participant" | "actor";
      label: string;
    }
  | { type: "destroy"; actor: string };

export interface GraphEdge {
  from: string;
  to: string;
  label?: string | null;
  style: "solid" | "dashed" | "thick" | "note";
  head: boolean;
  /**
   * The Mermaid statement the writer prints for it, for types whose edges
   * carry more than the fields here (class and ER relations, requirement and
   * C4 relationships, architecture edges, sequence events)
   */
  line?: string;
  /** A sequence diagram's event, typed */
  event?: SequenceEvent;
  /** The arrow it was read from */
  element?: SceneElement;
  /** Where it stands in the definition, when one was given */
  source?: SourceRef;
}

export interface ReverseGraph {
  kind: ReverseKind;
  header: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  groups: GraphNode[];
  /** What Mermaid can't hold: freehand, loose text, dangling arrows */
  notes: string[];
  /** The diagram's title, where it has one apart from its groups (timeline) */
  title?: string;
}

export type Box = [number, number, number, number];

const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

export const liveElements = (elements: readonly SceneElement[]) =>
  elements.filter((element) => element && !element.isDeleted);

export const bbox = (element: SceneElement): Box => {
  const x = num(element.x);
  const y = num(element.y);
  const w = num(element.width);
  const h = num(element.height);
  return [
    Math.min(x, x + w),
    Math.min(y, y + h),
    Math.max(x, x + w),
    Math.max(y, y + h),
  ];
};

export const area = (element: SceneElement) => {
  const [a, b, c, d] = bbox(element);
  return (c - a) * (d - b);
};

export const insideBox = (inner: Box, outer: Box, slack = 2) =>
  inner[0] >= outer[0] - slack &&
  inner[1] >= outer[1] - slack &&
  inner[2] <= outer[2] + slack &&
  inner[3] <= outer[3] + slack;

export const pointInBox = (x: number, y: number, box: Box, slack = 8) =>
  x >= box[0] - slack &&
  x <= box[2] + slack &&
  y >= box[1] - slack &&
  y <= box[3] + slack;

export const centerX = (element: SceneElement) => {
  const [a, , c] = bbox(element);
  return (a + c) / 2;
};

export const centerY = (element: SceneElement) => {
  const [, b, , d] = bbox(element);
  return (b + d) / 2;
};

/** Absolute [x0, y0, x1, y1] of an arrow's or line's first and last points */
export const ends = (
  element: SceneElement
): [number, number, number, number] => {
  const points: [number, number][] = Array.isArray(element.points)
    ? element.points
    : [];
  const first = points[0] ?? [0, 0];
  const last = points[points.length - 1] ?? [0, 0];
  const x = num(element.x);
  const y = num(element.y);
  return [
    x + num(first[0]),
    y + num(first[1]),
    x + num(last[0]),
    y + num(last[1]),
  ];
};

export interface SceneIndex {
  byId: Map<string, SceneElement>;
  /** Container id -> its bound text element */
  bound: Map<string, SceneElement>;
  /** Ids of text elements bound to a container */
  boundText: Set<string>;
}

export const indexScene = (elements: readonly SceneElement[]): SceneIndex => {
  const byId = new Map<string, SceneElement>();
  const bound = new Map<string, SceneElement>();
  const boundText = new Set<string>();
  for (const element of elements) {
    byId.set(element.id, element);
  }
  for (const element of elements) {
    if (
      element.type === "text" &&
      element.containerId &&
      byId.has(element.containerId)
    ) {
      bound.set(element.containerId, element);
      boundText.add(element.id);
    }
  }
  return { byId, bound, boundText };
};

export const textOf = (text?: SceneElement) =>
  text ? String(text.originalText ?? text.text ?? "").trim() : "";

/** On one line: Excalidraw wraps long labels */
export const flat = (text?: string | null) =>
  (text ?? "").trim().replace(/\s*\n\s*/g, " ");

export const isMermaidId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*$/.test(value);

/** An element's own id as a Mermaid name: a converter's, not Excalidraw's random one nor a library piece's */
export const elementName = (element: SceneElement) =>
  isMermaidId(element.id) && element.id.length < 20 && !isAnonymous(element)
    ? element.id
    : undefined;

/** A tag written for a library (`ids: false`): the element's id names nothing */
export const isAnonymous = (element: SceneElement) =>
  readMermaidMetadata(element).anonymous === true;

/** The Mermaid name and the role of a helper shape, from an element's tag */
export const mermaidTag = (
  element: SceneElement
): { id?: string; role?: string } => {
  const tag = readMermaidMetadata(element);
  return {
    id: isMermaidId(tag.id) ? tag.id : undefined,
    role: typeof tag.role === "string" ? tag.role : undefined,
  };
};

/**
 * The scene as the readers take it: each tag as `readMermaidMetadata` reads
 * it, in `customData.mermaid` (a copied tag without its names), and a name
 * and role tagged on two elements kept by the first only, so a copy never
 * gives Mermaid two nodes of one name.
 */
export const normalizeScene = (
  elements: readonly SceneElement[]
): SceneElement[] => {
  const seen = new Set<string>();
  return elements.map((element) => {
    if (!element || !element.customData) {
      return element;
    }
    const tag: Record<string, unknown> = readMermaidMetadata(element);
    delete tag.copied;
    if (!Object.keys(tag).length) {
      return element;
    }
    if (typeof tag.id === "string" && !element.isDeleted) {
      const key = `${String(tag.role ?? "")}\u0000${tag.id}`;
      if (seen.has(key)) {
        delete tag.id;
        delete tag.box;
      }
      seen.add(key);
    }
    return {
      ...element,
      customData: { ...element.customData, mermaid: tag },
    };
  });
};

export const hasSuffix = (element: SceneElement, suffix: string) =>
  typeof element.id === "string" &&
  element.id.length > suffix.length &&
  element.id.endsWith(suffix);

/** Fill that isn't white or transparent */
export const isFilled = (element: SceneElement) => {
  const background = String(
    element.backgroundColor ?? "transparent"
  ).toLowerCase();
  return !["transparent", "#ffffff", "#fff", "white"].includes(background);
};

export const isDashed = (element: SceneElement) =>
  element.strokeStyle === "dashed" || element.strokeStyle === "dotted";

// Words Mermaid reads as keywords, never an id (compared lowercased)
const RESERVED = new Set(
  [
    "end",
    "subgraph",
    "graph",
    "flowchart",
    "style",
    "class",
    "classDef",
    "linkStyle",
    "click",
    "call",
    "href",
    "direction",
    "accTitle",
    "accDescr",
    "default",
    "state",
    "note",
    "interpolate",
  ].map((w) => w.toLowerCase())
);

/** A Mermaid id made from LABEL, unique in TAKEN (and added to it) */
export const identFrom = (
  label: string | undefined,
  taken: Set<string>,
  prefix = "n"
) => {
  const base = (label ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  // (a made name starts with a letter: some diagram types need it; and
  // is no keyword: `end[end]` doesn't parse)
  let id =
    /^[A-Za-z][A-Za-z0-9_]*$/.test(base) &&
    !RESERVED.has(base.toLowerCase()) &&
    !taken.has(base)
      ? base
      : "";
  for (let i = 1; !id; i++) {
    if (!taken.has(`${prefix}${i}`)) {
      id = `${prefix}${i}`;
    }
  }
  taken.add(id);
  return id;
};

/** One line, its line breaks as Mermaid's <br/> (originalText holds only the author's breaks) */
export const brText = (text?: string | null) =>
  (text ?? "").trim().replace(/\s*\n\s*/g, "<br/>");

/** A label as Mermaid writes it inside quotes */
export const quoteLabel = (text?: string | null) =>
  (text ?? "")
    .trim()
    // (`#35;` is how Mermaid reads `#` before what reads as an entity)
    .replace(/#(?=\w+;)/g, "#35;")
    // (and `&amp;` as an HTML entity)
    .replace(/&(?=#?\w+;)/g, "#38;")
    .replace(/\\/g, "#92;")
    .replace(/"/g, "#quot;")
    .replace(/\n/g, "<br/>")
    // (`"`...` opens a Markdown string)
    .replace(/^`/, "#96;");

/** The innermost GROUP holding ELEMENT, or undefined */
export const innermost = (
  element: SceneElement,
  groups: readonly SceneElement[]
) => {
  let best: SceneElement | undefined;
  for (const group of groups) {
    if (
      group !== element &&
      area(element) < area(group) &&
      insideBox(bbox(element), bbox(group))
    ) {
      if (!best || area(group) < area(best)) {
        best = group;
      }
    }
  }
  return best;
};

/** Distance from a point to an element's box (0 inside it) */
export const distanceToBox = (x: number, y: number, element: SceneElement) => {
  const [a, b, c, d] = bbox(element);
  return Math.hypot(Math.max(a - x, 0, x - c), Math.max(b - y, 0, y - d));
};

/** The smallest box of BOXES at a point */
export const boxAt = (boxes: readonly SceneElement[], x: number, y: number) => {
  let hit: SceneElement | undefined;
  for (const box of boxes) {
    if (pointInBox(x, y, bbox(box)) && (!hit || area(box) < area(hit))) {
      hit = box;
    }
  }
  return hit;
};

/** The box an arrow end is bound to, or the one it ends on */
export const arrowEnd = (
  arrow: SceneElement,
  side: "start" | "end",
  boxes: readonly SceneElement[],
  byId: Map<string, SceneElement>
) => {
  const binding = arrow[side === "start" ? "startBinding" : "endBinding"];
  const bound = binding?.elementId ? byId.get(binding.elementId) : undefined;
  if (bound && boxes.includes(bound)) {
    return bound;
  }
  const [x0, y0, x1, y1] = ends(arrow);
  return side === "start" ? boxAt(boxes, x0, y0) : boxAt(boxes, x1, y1);
};

/** An arrow bound at both ends to SHAPE: a loop from it to itself, not a stray arrow drawn on it */
export const isSelfLoop = (arrow: SceneElement, shape: SceneElement) =>
  arrow.startBinding?.elementId === shape.id &&
  arrow.endBinding?.elementId === shape.id;

/**
 * The loose text labelling a self-loop (Pele writes it beside the loop, not on
 * it): of the texts in or by the arrow's box, the one farthest from its ends,
 * so cardinalities next to the ends are left for them.
 */
export const loopLabel = (
  arrow: SceneElement,
  texts: readonly SceneElement[],
  used: Set<string>
) => {
  const [a, b, c, d] = bbox(arrow);
  const [x0, y0, x1, y1] = ends(arrow);
  let best: SceneElement | undefined;
  let far = -1;
  for (const text of texts) {
    // Its box near the loop's (a long label runs off to the side)
    const [ta, tb, tc, td] = bbox(text);
    if (
      used.has(text.id) ||
      tc < a - 80 ||
      ta > c + 80 ||
      td < b - 80 ||
      tb > d + 80
    ) {
      continue;
    }
    const distance = Math.min(
      Math.hypot(centerX(text) - x0, centerY(text) - y0),
      Math.hypot(centerX(text) - x1, centerY(text) - y1)
    );
    if (distance > far) {
      far = distance;
      best = text;
    }
  }
  return best;
};

/**
 * What a reader read, for `leftoverNotes`: the shapes of its nodes and
 * groups, and every arrow (an arrow it couldn't join has a note of its own).
 */
export const readOf = (
  live: readonly SceneElement[],
  ...read: Iterable<GraphNode | SceneElement | undefined>[]
) => {
  const elements: SceneElement[] = live.filter((e) => e.type === "arrow");
  for (const items of read) {
    for (const item of items) {
      const element = item && "members" in item ? item.element : item;
      if (element) {
        elements.push(element);
      }
    }
  }
  return elements;
};

/** The lines inside BOXES: their dividers and row rules */
export const linesIn = (
  live: readonly SceneElement[],
  boxes: Iterable<SceneElement>
) => {
  const list = [...boxes];
  return live.filter(
    (e) => e.type === "line" && list.some((b) => insideBox(bbox(e), bbox(b), 3))
  );
};

/**
 * Every element that wasn't read, as a note: an empty list says the whole
 * scene went into the Mermaid. READ holds what a reader took: its nodes'
 * shapes, its edges' arrows, their texts, the decoration it recognized.
 */
export const leftoverNotes = (
  elements: readonly SceneElement[],
  used: Set<string>,
  read: Iterable<SceneElement | undefined> = []
) => {
  const taken = new Set(used);
  for (const element of read) {
    if (element) {
      taken.add(element.id);
    }
  }
  const notes: string[] = [];
  for (const element of elements) {
    if (taken.has(element.id)) {
      continue;
    }
    if (element.type === "text") {
      // Text bound to something read was read with it
      if (!element.containerId || !taken.has(element.containerId)) {
        notes.push(`loose text: ${JSON.stringify(String(element.text ?? ""))}`);
      }
    } else {
      notes.push(
        `${element.type} not read, at (${Math.round(
          num(element.x)
        )},${Math.round(num(element.y))})`
      );
    }
  }
  return notes;
};

export const byPosition = (a: SceneElement, b: SceneElement) =>
  num(a.y) - num(b.y) || num(a.x) - num(b.x);

export const spaces = (count: number) => " ".repeat(Math.max(0, count));
