import type { MindMap, MindMapNode, MindMapShape } from "../interfaces.js";
import { hasClass } from "./elements.js";
import { getOffset, getShapeBounds } from "./svg.js";

export interface PeleMindMapOptions {
  fontSize: number;
}

/** A node of Pele's parsed mindmap model (the fields read here) */
interface ModelNode {
  nodeId: string;
  descr: string;
  type: number;
  icon?: string;
  children: ModelNode[];
}

// Pele's node shape classes, as Mermaid writes them
const SHAPES: Record<string, MindMapShape> = {
  circle: "circle",
  rect: "square",
  rounded: "rounded",
  branch: "default",
  text: "default",
  bang: "bang",
  cloud: "cloud",
  hex: "hexagon",
};

const SERIES = /var\(\s*--pele-series-(\d+)\s*,\s*([^)]+)\)/;

/**
 * Reads a mindmap from the SVG Pele rendered it to: each node where Pele put
 * it, with its shape and its branch's color, and the tree from the model (the
 * SVG has the nodes' positions, the model who is whose child).
 */
export const parsePeleMindMap = (
  model: { nodes: ModelNode[] },
  root: Element,
  options: PeleMindMapOptions
): MindMap => {
  // Nodes by data-id, in document order (ids may repeat)
  const groups = new Map<string, Element[]>();
  root.querySelectorAll(".pele-node").forEach((group) => {
    const id = group.getAttribute("data-id") ?? "";
    groups.set(id, [...(groups.get(id) ?? []), group]);
  });
  const nodes: MindMapNode[] = [];
  const visit = (
    node: ModelNode,
    parent: string | undefined,
    depth: number
  ) => {
    const group = groups.get(node.nodeId)?.shift();
    const index = nodes.length;
    const id = `mindmap-${index}`;
    if (group) {
      const bounds = getShapeBounds(group, root);
      const offset = getOffset(group, root);
      const shapeClass = Array.from(group.classList)
        .find((c) => c.startsWith("pele-shape-"))
        ?.slice("pele-shape-".length);
      const plain = shapeClass === "text" || hasClass(group, "pele-shape-text");
      const fill =
        group
          .querySelector("rect, circle, polygon, path")
          ?.getAttribute("fill") ?? "";
      const color = SERIES.exec(fill)?.[2]?.trim();
      const width =
        bounds?.width ||
        options.fontSize * Math.max(2, node.descr.length) * 0.6;
      const height = bounds?.height || options.fontSize * 1.5;
      nodes.push({
        id,
        mermaidId: node.nodeId,
        label: node.descr,
        shape: SHAPES[shapeClass ?? ""] ?? "default",
        plain,
        icon: node.icon,
        color,
        depth,
        parent,
        x: bounds ? bounds.x : offset.x - width / 2,
        y: bounds ? bounds.y : offset.y - height / 2,
        width,
        height,
      });
    }
    node.children.forEach((child) =>
      visit(child, group ? id : parent, depth + 1)
    );
  };
  if (model.nodes[0]) {
    visit(model.nodes[0], undefined, 0);
  }
  // Plain (text) nodes have no fill to read their branch's color from: theirs is
  // their parent's
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const node of nodes) {
    if (!node.color && node.parent && node.depth > 1) {
      node.color = byId.get(node.parent)?.color;
    }
  }
  return { type: "mindmap", nodes };
};
