import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/element/transform";

import { DEFAULT_TEXT_COLOR, NODE_BACKGROUND_COLOR } from "../../constants.js";
import type { MindMap, MindMapNode } from "../../interfaces.js";
import { GraphConverter } from "../GraphConverter.js";
import { measureLabelLineWidthAtFontSize } from "../helpers.js";

const EXCALIDRAW_BOUND_TEXT_PADDING = 5;
const EXCALIDRAW_LINE_HEIGHT = 1.25;
// How much wider and taller than its label an ellipse or a diamond must be for
// Excalidraw to fit the label inside it unwrapped
const SHAPE_ROOM = { rectangle: 1, ellipse: Math.SQRT2, diamond: 2 };

/**
 * The node's box, grown about its center to hold its label in Excalifont at
 * `fontSize` without wrapping: Mermaid sizes its boxes for its own, narrower
 * font, and Excalidraw would wrap a word that doesn't fit mid-word.
 */
const fitLabel = (node: MindMapNode, fontSize: number): MindMapNode => {
  const lines = node.label.split("\n");
  const room = SHAPE_ROOM[shapeType(node)];
  const width =
    (Math.max(
      ...lines.map((line) => measureLabelLineWidthAtFontSize(line, fontSize))
    ) +
      EXCALIDRAW_BOUND_TEXT_PADDING * 2 +
      // leeway for Excalidraw to fit it without wrapping
      2) *
    room;
  const height =
    (lines.length * fontSize * EXCALIDRAW_LINE_HEIGHT +
      EXCALIDRAW_BOUND_TEXT_PADDING * 2) *
    room;
  const grownWidth = Math.max(node.width, width);
  const grownHeight = Math.max(node.height, height);
  return {
    ...node,
    x: node.x - (grownWidth - node.width) / 2,
    y: node.y - (grownHeight - node.height) / 2,
    width: grownWidth,
    height: grownHeight,
  };
};

// Plain (text-only) nodes still get a box, without outline or fill, so the
// branches bind to them and they can be moved and restyled like the others
const TRANSPARENT = "transparent";

const shapeType = (node: MindMapNode) =>
  node.shape === "circle" || node.shape === "bang" || node.shape === "cloud"
    ? "ellipse"
    : node.shape === "hexagon"
    ? "diamond"
    : "rectangle";

/**
 * A mindmap: a box per node, labelled, and an arrow without heads from each
 * node to each of its children. `customData.mermaid` keeps the node's Mermaid
 * id and shape, which Excalidraw's shapes can't all show (cloud, bang).
 */
export const mindMapToExcalidrawSkeletonConvertor = new GraphConverter({
  converter: (chart: MindMap, config) => {
    const elements: ExcalidrawElementSkeleton[] = [];
    const nodes = chart.nodes.map((n) => fitLabel(n, config.fontSize));
    const byId = new Map(nodes.map((n) => [n.id, n]));
    // Branches first: under the (opaque) nodes they join
    for (const node of nodes) {
      const parent = node.parent && byId.get(node.parent);
      if (!parent) {
        continue;
      }
      // From the parent's side facing the child to the child's near side, as Pele
      // draws them (not through a plain node's text)
      const right = node.x + node.width / 2 >= parent.x + parent.width / 2;
      const gap = 6;
      const from = {
        x: right ? parent.x + parent.width + gap : parent.x - gap,
        y: parent.y + parent.height / 2,
      };
      const to = {
        x: right ? node.x - gap : node.x + node.width + gap,
        y: node.y + node.height / 2,
      };
      elements.push({
        type: "arrow",
        id: `${node.id}-branch`,
        x: from.x,
        y: from.y,
        points: [
          [0, 0],
          [to.x - from.x, to.y - from.y],
        ],
        startArrowhead: null,
        endArrowhead: null,
        strokeColor: node.color ?? DEFAULT_TEXT_COLOR,
        strokeWidth: 2,
        start: { id: parent.id },
        end: { id: node.id },
        customData: { mermaid: { role: "branch" } },
      } as unknown as ExcalidrawElementSkeleton);
    }
    for (const node of nodes) {
      elements.push({
        type: shapeType(node),
        id: node.id,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        strokeColor: node.plain
          ? TRANSPARENT
          : node.color ?? DEFAULT_TEXT_COLOR,
        backgroundColor: node.plain ? TRANSPARENT : NODE_BACKGROUND_COLOR,
        roundness:
          node.shape === "rounded" || node.shape === "default"
            ? { type: 3 }
            : null,
        // (the label takes its box's outline color otherwise: none, for plain nodes)
        label: {
          text: node.label,
          fontSize: config.fontSize,
          strokeColor: node.color ?? DEFAULT_TEXT_COLOR,
        },
        customData: {
          mermaid: {
            id: node.mermaidId,
            shape: node.shape,
            ...(node.plain ? { plain: true } : {}),
            ...(node.icon ? { icon: node.icon } : {}),
          },
        },
      } as ExcalidrawElementSkeleton);
    }
    return { elements };
  },
});
