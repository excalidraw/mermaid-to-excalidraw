import type {
  Requirement,
  RequirementBox,
  RequirementText,
} from "../interfaces.js";
import { hasClass, readEdge, routeToArrow, toText } from "./elements.js";
import { getOffset, getShapeBounds, parsePath } from "./svg.js";

export interface PeleRequirementOptions {
  fontSize: number;
  /** Measures text as Excalidraw draws it (with Excalifont), when there's a canvas */
  measureText?: (text: string, fontSize: number) => number | null;
}

// Pele's stereotypes, as the keywords a definition declares them with
export const REQUIREMENT_KINDS: Record<string, string> = {
  Requirement: "requirement",
  "Functional Requirement": "functionalRequirement",
  "Interface Requirement": "interfaceRequirement",
  "Performance Requirement": "performanceRequirement",
  "Physical Requirement": "physicalRequirement",
  "Design Constraint": "designConstraint",
  Element: "element",
};

const unguillemet = (text: string) => text.replace(/^\s*«\s*|\s*»\s*$/g, "");

/**
 * Reads a requirement diagram from the SVG Pele rendered it to: each
 * requirement or element as a box with its stereotype, name, divider and
 * field rows where Pele put them, and each relationship as a dashed arrow along
 * Pele's route with its «type» label.
 */
export const parsePeleRequirement = (
  root: Element,
  options: PeleRequirementOptions
): Requirement => {
  const boxes: RequirementBox[] = [];
  const texts: RequirementText[] = [];
  const read = (
    element: Element | null,
    role: RequirementText["role"],
    box: string,
    key?: string
  ) => {
    const text = element && toText(element, root, options.fontSize);
    if (text && text.text.trim()) {
      texts.push({ ...text, role, box, key });
    }
  };
  root.querySelectorAll(".pele-node").forEach((group) => {
    const id = group.getAttribute("data-id") ?? "";
    const bounds = getShapeBounds(group.querySelector("rect") ?? group, root);
    if (!bounds) {
      return;
    }
    const stereotype = group.querySelector(".pele-stereotype");
    const kind =
      REQUIREMENT_KINDS[unguillemet(stereotype?.textContent ?? "")] ??
      (hasClass(group, "pele-element") ? "element" : "requirement");
    const divider = group.querySelector(".pele-divider");
    const dividerY = divider
      ? getOffset(divider, root).y +
        (parsePath(divider.getAttribute("d") || "")[0]?.points[0]?.y ?? 0)
      : undefined;
    boxes.push({ id, kind, ...bounds, dividerY });
    read(stereotype, "stereotype", id);
    read(group.querySelector(".pele-label"), "name", id);
    const fields = Array.from(group.querySelectorAll(".pele-field"));
    const values = Array.from(group.querySelectorAll(".pele-value"));
    fields.forEach((field, i) => {
      const key = field.textContent?.trim() ?? "";
      read(field, "field", id, key);
      read(values[i] ?? null, "value", id, key);
    });
  });
  const edges = Array.from(
    root.querySelectorAll(".pele-relationship-arrow, .pele-edge")
  ).flatMap((group) => {
    const edge = readEdge(group, root);
    const [src, dst] = (group.getAttribute("data-id") ?? "")
      .replace(/-\d+$/, "")
      .split(/-(?=[^-]*$)/);
    if (!edge || edge.route.length < 2) {
      return [];
    }
    const labelGroup = Array.from(
      root.querySelectorAll(".pele-edge-label")
    ).find((l) => l.getAttribute("data-id") === group.getAttribute("data-id"));
    const label = labelGroup?.querySelector("text")?.textContent?.trim() ?? "";
    return [
      {
        route: edge.route,
        label,
        src: boxes.find((b) => b.id === src) ? src : undefined,
        dst: boxes.find((b) => b.id === dst) ? dst : undefined,
      },
    ];
  });
  const shifts = fitToExcalifont(boxes, texts, options);
  const arrows = edges.map(({ route, label, src, dst }) => {
    // Each point moves with the box at its end, the more the nearer it is
    const from = (src && shifts.get(src)) || 0;
    const to = (dst && shifts.get(dst)) || 0;
    const moved = route.map((point, i) => ({
      x: point.x + from + ((to - from) * i) / (route.length - 1),
      y: point.y,
    }));
    return {
      ...routeToArrow(moved, {
        strokeStyle: "dashed",
        endArrowhead: "arrow",
        label: { text: label, fontSize: options.fontSize * 0.8 },
      }),
      relation: unguillemet(label),
      src,
      dst,
    };
  });
  return { type: "requirement", boxes, texts, arrows };
};

// The least gap kept between two boxes side by side
const BOX_GAP = 20;
// Between a field's name and its value
const FIELD_GAP = 8;
// Between a box's widest row and its right side
const ROW_PADDING = 14;

/**
 * Excalidraw's hand-drawn font runs wider than the one Pele measured with.
 * Moves each box's values clear of its field names, widens the box to hold
 * its widest row, centers its stereotype and name again, and pushes the boxes
 * of a row apart (keeping the row's center) where they now overlap. Texts take
 * their own width. Returns how far each box moved right.
 */
const fitToExcalifont = (
  boxes: RequirementBox[],
  texts: RequirementText[],
  options: PeleRequirementOptions
) => {
  const shifts = new Map<string, number>();
  const measure = (text: RequirementText) =>
    options.measureText?.(
      text.text.split("\n").sort((a, b) => b.length - a.length)[0] ?? "",
      text.fontSize
    ) ?? null;
  // A box's stereotype and name sit centered in it
  const centered = (text: RequirementText) =>
    text.role === "stereotype" || text.role === "name";
  const own = (box: RequirementBox) => texts.filter((t) => t.box === box.id);
  for (const box of boxes) {
    const mine = own(box);
    const values = mine.filter((t) => t.role === "value");
    const keysEnd = Math.max(
      -Infinity,
      ...mine
        .filter((t) => t.role === "field")
        .map((t) => t.x + (measure(t) ?? 0) + FIELD_GAP)
    );
    const valuesStart = Math.min(Infinity, ...values.map((t) => t.x));
    if (keysEnd > valuesStart) {
      values.forEach((t) => (t.x += keysEnd - valuesStart));
    }
    let right = box.x + box.width;
    for (const text of mine) {
      const width = measure(text);
      if (width) {
        right = Math.max(
          right,
          centered(text)
            ? box.x + width + ROW_PADDING * 2
            : text.x + width + ROW_PADDING
        );
      }
    }
    box.width = right - box.x;
    for (const text of mine) {
      const width = measure(text);
      if (centered(text) && width) {
        // (a centered text's x is its center)
        text.x =
          text.textAlign === "center"
            ? box.x + box.width / 2
            : box.x + (box.width - width) / 2;
      }
      text.width = undefined;
    }
  }
  // Rows: boxes whose heights overlap, left to right
  const placed = new Set<RequirementBox>();
  for (const box of [...boxes].sort((a, b) => a.y - b.y)) {
    if (placed.has(box)) {
      continue;
    }
    const row = boxes
      .filter(
        (b) =>
          !placed.has(b) && b.y < box.y + box.height && box.y < b.y + b.height
      )
      .sort((a, b) => a.x - b.x);
    row.forEach((b) => placed.add(b));
    const before = row.map((b) => b.x);
    const center = (first: RequirementBox, last: RequirementBox) =>
      (first.x + last.x + last.width) / 2;
    const was = center(row[0], row[row.length - 1]);
    for (let i = 1; i < row.length; i++) {
      const prev = row[i - 1];
      row[i].x = Math.max(row[i].x, prev.x + prev.width + BOX_GAP);
    }
    const back = was - center(row[0], row[row.length - 1]);
    row.forEach((b, i) => {
      const dx = b.x + back - before[i];
      b.x = before[i];
      if (dx) {
        shifts.set(b.id, dx);
        b.x += dx;
        own(b).forEach((t) => (t.x += dx));
      }
    });
  }
  return shifts;
};
